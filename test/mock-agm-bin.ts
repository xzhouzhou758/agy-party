// 自动化测试专用的单实例多租户共享 Mock AGM 服务（完整模拟 X-AGM-Allowed-Accounts 强隔离白名单、OAuth 异步换码、配置合并与流式保活场景）
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export function defaultMockQuota(tier = 'g1-pro-tier') {
  const reset5h = new Date(Date.now() + 3 * 3600e3).toISOString();
  const reset7d = new Date(Date.now() + 5 * 86400e3).toISOString();
  return {
    models: [
      { name: 'gemini-3-pro-high', percentage: 85, reset_time: reset5h, weekly_percentage: 90, weekly_reset_time: reset7d },
      { name: 'gemini-3-flash', percentage: 95, reset_time: reset5h, weekly_percentage: 98, weekly_reset_time: reset7d },
      { name: 'claude-sonnet-4-6', percentage: 80, reset_time: reset5h, weekly_percentage: 88, weekly_reset_time: reset7d },
      { name: 'gemini-4-argon', percentage: 75, reset_time: reset5h, weekly_percentage: 82, weekly_reset_time: reset7d },
    ],
    last_updated: Math.floor(Date.now() / 1000),
    is_forbidden: false,
    subscription_tier: tier,
    credits: [{ credit_type: 'GOOGLE_ONE_AI', credit_amount: '1500' }],
  };
}

/** 从测试用 refresh_token 推导模拟邮箱（例如 1//rt_alice_one_1234567890 -> alice_one@example.com） */
function deriveEmailFromRt(rt: string, fallbackEmail?: string): string {
  if (fallbackEmail && fallbackEmail.includes('@')) return fallbackEmail.trim().toLowerCase();
  const clean = rt.replace(/^1\/\//, '');
  const m = /^rt_([a-z0-9._-]+?)_[0-9]{4,}$/i.exec(clean);
  if (m) return `${m[1].toLowerCase()}@example.com`;
  return `${clean.slice(0, 16).toLowerCase()}@example.com`;
}

function readReqBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown, extraHeaders: Record<string, string> = {}) {
  const raw = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(raw)),
    ...extraHeaders,
  });
  res.end(raw);
}

export type MockAGMBehavior = {
  healthDelayMs?: number;
  hangQuotaIds?: string[];
  quotaForbiddenIds?: string[];
  defaultScenario?: Record<string, any>;
  accountScenarios?: Record<string, Record<string, any>>;
};

export type MockAGMHandle = {
  server: http.Server;
  port: number;
  baseUrl: string;
  apiKey: string;
  state: {
    accounts: Map<string, any>;
    guiConfig: any;
    behavior: MockAGMBehavior;
    activeInferences: number;
    abortedInferences: number;
    totalRequests: number;
    seenSessionIds: string[];
    seenAllowHeaders: string[];
  };
  seedAccount: (acc: Record<string, any>) => any;
  patchAccount: (accId: string, patch: Record<string, any>) => any;
  close: () => Promise<void>;
};

export async function startMockAGM(opts: { apiKey?: string; port?: number } = {}): Promise<MockAGMHandle> {
  const apiKey = opts.apiKey ?? 'mock-agm-master-key';
  const state = {
    accounts: new Map<string, any>(),
    guiConfig: {
      proxy: {
        port: opts.port || 8890,
        api_key: apiKey,
        auth_mode: 'all_except_health',
        allow_lan_access: false,
        proxy_pool: {
          enabled: false,
          auto_failover: false,
          strategy: 'priority',
          health_check_interval: 300,
          proxies: [] as any[],
          account_bindings: {} as Record<string, string>,
        },
      },
    } as any,
    behavior: {} as MockAGMBehavior,
    activeInferences: 0,
    abortedInferences: 0,
    totalRequests: 0,
    seenSessionIds: [] as string[],
    seenAllowHeaders: [] as string[],
  };

  let oauthSeq = 0;
  let lastOAuthState = '';
  let lastOAuthClientKey = 'antigravity_enterprise';
  let lastOAuthUrl = '';
  let oauthMode: 'prepare' | 'url' = 'prepare';
  let pendingCompleteAccount: any = null;

  const seedAccount = (raw: Record<string, any>) => {
    const email = String(raw.email || 'seeded@example.com').trim().toLowerCase();
    const id = String(raw.id || `acc_${email.replace(/[^a-z0-9]/g, '_')}`);
    const acc = {
      id,
      email,
      name: '',
      custom_label: '',
      refresh_token: `1//seeded_rt_${id}_1234567890`,
      disabled: false,
      proxy_disabled: false,
      quota: defaultMockQuota(),
      ...raw,
    };
    state.accounts.set(id, acc);
    return acc;
  };

  const patchAccount = (accId: string, patch: Record<string, any>) => {
    const cur = state.accounts.get(accId);
    if (!cur) throw new Error(`Mock account not found: ${accId}`);
    const next = { ...cur, ...patch };
    state.accounts.set(accId, next);
    return next;
  };

  const server = http.createServer(async (req, res) => {
    state.totalRequests++;
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const P = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    // 免鉴权健康检查端点
    if (P === '/health') {
      if ((state.behavior.healthDelayMs || 0) > 0) {
        await new Promise((r) => setTimeout(r, Number(state.behavior.healthDelayMs)));
      }
      return sendJson(res, 200, { status: 'ok', pid: process.pid });
    }

    // 校验总 AGM 管理员鉴权密钥
    const expectedKey = String(state.guiConfig?.proxy?.api_key || apiKey);
    const authH = String(req.headers.authorization || '').replace(/^bearer\s+/i, '').trim();
    const apiKeyH = String(req.headers['x-api-key'] || req.headers['x-goog-api-key'] || '').trim();
    if (expectedKey && authH !== expectedKey && apiKeyH !== expectedKey) {
      return sendJson(res, 401, { error: { message: 'Unauthorized master AGM api key' } });
    }

    // 测试专用观测与注入端点
    if (P === '/test/stats' && method === 'GET') {
      return sendJson(res, 200, {
        pid: process.pid,
        activeInferences: state.activeInferences,
        abortedInferences: state.abortedInferences,
        totalRequests: state.totalRequests,
        seenSessionIds: state.seenSessionIds,
        seenAllowHeaders: state.seenAllowHeaders,
        accountCount: state.accounts.size,
        accounts: [...state.accounts.values()],
        proxyPool: state.guiConfig?.proxy?.proxy_pool ?? null,
      });
    }
    if (P === '/test/seed-account' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      return sendJson(res, 200, seedAccount(body));
    }
    if (P === '/test/patch-account' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      return sendJson(res, 200, patchAccount(String(body.id), body.patch || {}));
    }
    if (P === '/test/behavior' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      state.behavior = { ...state.behavior, ...body };
      return sendJson(res, 200, state.behavior);
    }

    // 配置热读取与热更新
    if (P === '/api/config' && method === 'GET') {
      return sendJson(res, 200, state.guiConfig);
    }
    if (P === '/api/config' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      state.guiConfig = body?.config && typeof body.config === 'object' ? body.config : body;
      return sendJson(res, 200, { ok: true });
    }

    // OAuth 授权流模拟（1:1 复刻真实 AGM prepare -> submit-code 空响应 -> complete 异步通道行为）
    if (P === '/api/accounts/oauth/cancel' && method === 'POST') {
      lastOAuthState = '';
      lastOAuthUrl = '';
      pendingCompleteAccount = null;
      return sendJson(res, 200, { ok: true });
    }
    if (P === '/api/accounts/oauth/prepare' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      const reqKey = String(body.oauth_client_key || body.client_key || body.clientKey || '').trim().toLowerCase();
      // 复刻真实 AGM prepare_oauth_flow_manually：未传 client_key 时会复用残留的旧流状态（含 antigravity_gcp）
      if (lastOAuthState && lastOAuthUrl && (!reqKey || reqKey === lastOAuthClientKey)) {
        return sendJson(res, 200, { url: lastOAuthUrl });
      }
      lastOAuthClientKey = reqKey || 'antigravity_enterprise';
      lastOAuthState = `mock_state_${process.pid}_${++oauthSeq}`;
      oauthMode = 'prepare';
      pendingCompleteAccount = null;
      const clientId = lastOAuthClientKey === 'antigravity_gcp'
        ? '884354919052-36trc1jjb3tguiac32ov6cod268c5blh.apps.googleusercontent.com'
        : '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
      const scopes = [
        'openid',
        'https://www.googleapis.com/auth/cloud-platform',
        'https://www.googleapis.com/auth/userinfo.email',
        'https://www.googleapis.com/auth/userinfo.profile',
        'https://www.googleapis.com/auth/cclog',
        'https://www.googleapis.com/auth/experimentsandconfigs',
        'https://www.googleapis.com/auth/aicode',
      ].join(' ');
      const authUrl = `http://localhost:19876/oauth-callback?client_id=${encodeURIComponent(clientId)}&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(lastOAuthState)}`;
      lastOAuthUrl = authUrl;
      return sendJson(res, 200, { url: authUrl });
    }
    if (P === '/api/auth/url' && method === 'GET') {
      const reqKey = String(u.searchParams.get('oauth_client_key') || u.searchParams.get('client_key') || '').trim().toLowerCase();
      if (lastOAuthState && lastOAuthUrl && (!reqKey || reqKey === lastOAuthClientKey)) {
        return sendJson(res, 200, { url: lastOAuthUrl });
      }
      lastOAuthClientKey = reqKey || 'antigravity_enterprise';
      lastOAuthState = `mock_state_${process.pid}_${++oauthSeq}`;
      oauthMode = 'url';
      pendingCompleteAccount = null;
      const clientId = lastOAuthClientKey === 'antigravity_gcp'
        ? '884354919052-36trc1jjb3tguiac32ov6cod268c5blh.apps.googleusercontent.com'
        : '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
      const scopes = [
        'openid',
        'https://www.googleapis.com/auth/cloud-platform',
        'https://www.googleapis.com/auth/userinfo.email',
        'https://www.googleapis.com/auth/userinfo.profile',
        'https://www.googleapis.com/auth/cclog',
        'https://www.googleapis.com/auth/experimentsandconfigs',
        'https://www.googleapis.com/auth/aicode',
      ].join(' ');
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(lastOAuthState)}`;
      lastOAuthUrl = authUrl;
      return sendJson(res, 200, { url: authUrl });
    }
    if (P === '/api/accounts/oauth/submit-code' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      const code = String(body.code || '').trim();
      const stateParam = String(body.state || '').trim();
      if (!code || (lastOAuthState && stateParam !== lastOAuthState)) {
        return sendJson(res, 400, { error: 'invalid oauth state or code' });
      }
      if (code.includes('bad_code')) {
        return sendJson(res, 400, { error: 'invalid_grant' });
      }
      const email = code.includes('@') ? code.toLowerCase() : `${code.replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'oauth_user'}@example.com`;
      const existing = [...state.accounts.values()].find((a) => String(a.email).toLowerCase() === email);
      const id = existing ? existing.id : `acc_${email.replace(/[^a-z0-9]/g, '_')}`;
      const isGcp = lastOAuthClientKey === 'antigravity_gcp';
      const acc = {
        id,
        email,
        name: existing?.name || '',
        custom_label: existing?.custom_label || '',
        refresh_token: `1//oauth_rt_${code}_1234567890123456`,
        disabled: false,
        proxy_disabled: false,
        last_refresh: new Date().toISOString(),
        token: {
          oauth_client_key: lastOAuthClientKey,
          is_gcp_tos: isGcp,
          project_id: isGcp ? `gcp-proj-${id.slice(0, 12)}` : undefined,
        },
        quota: existing?.quota || defaultMockQuota(isGcp ? 'ENTERPRISE' : 'g1-pro-tier'),
      };
      lastOAuthState = '';
      lastOAuthUrl = '';
      if (oauthMode === 'prepare') {
        pendingCompleteAccount = acc;
        // 真实 AGM server.rs 的 submit-code 仅推入 channel 并返回空 200 OK
        res.writeHead(200);
        return res.end();
      }
      state.accounts.set(id, acc);
      return sendJson(res, 200, { ok: true });
    }
    if (P === '/api/accounts/oauth/complete' && method === 'POST') {
      if (!pendingCompleteAccount) {
        return sendJson(res, 400, { error: 'no pending oauth session' });
      }
      const acc = pendingCompleteAccount;
      pendingCompleteAccount = null;
      state.accounts.set(acc.id, acc);
      return sendJson(res, 200, acc);
    }

    // 账号列表与增删改查
    if (P === '/api/accounts' && method === 'GET') {
      const list = [...state.accounts.values()];
      return sendJson(res, 200, { accounts: list, current_account_id: list[0]?.id || null });
    }

    if (P === '/api/accounts' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      const rt = String(body.refreshToken || body.refresh_token || '').trim();
      if (!rt || /invalid/i.test(rt)) {
        return sendJson(res, 400, { error: 'invalid_grant: Bad refresh token' });
      }
      const email = deriveEmailFromRt(rt, body.email);
      const existing = [...state.accounts.values()].find((a) => String(a.email).toLowerCase() === email);
      const id = existing ? existing.id : `acc_${email.replace(/[^a-z0-9]/g, '_')}`;
      const acc = {
        id,
        email,
        name: existing?.name || '',
        custom_label: existing?.custom_label || '',
        refresh_token: rt,
        disabled: false,
        proxy_disabled: false,
        last_refresh: new Date().toISOString(),
        quota: existing?.quota || defaultMockQuota(rt.includes('free') ? 'free-tier' : rt.includes('ultra') ? 'g1-ultra-tier' : 'g1-pro-tier'),
      };
      state.accounts.set(id, acc);
      return sendJson(res, 200, acc);
    }

    if (P === '/api/accounts/refresh' && method === 'POST') {
      for (const a of state.accounts.values()) {
        a.quota = a.quota || defaultMockQuota();
        a.quota.last_updated = Math.floor(Date.now() / 1000);
      }
      return sendJson(res, 200, { refreshed: state.accounts.size });
    }

    if (P === '/api/accounts/export' && method === 'POST') {
      const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
      const want = new Set((Array.isArray(body.accountIds) ? body.accountIds : []).map(String));
      const list = [...state.accounts.values()]
        .filter((a) => want.has(String(a.id)))
        .map((a) => ({ email: a.email, refresh_token: a.refresh_token || '1//exported_rt_12345678901234567890' }));
      return sendJson(res, 200, { accounts: list });
    }

    const accActionMatch = /^\/api\/accounts\/([^/]+)(?:\/(toggle-proxy|label|quota|project-id|auto-fetch-project-id))?$/.exec(P);
    if (accActionMatch) {
      const accId = decodeURIComponent(accActionMatch[1]);
      const sub = accActionMatch[2] || '';
      const acc = state.accounts.get(accId);
      if (!acc) return sendJson(res, 404, { error: 'Account not found' });

      if (!sub && method === 'DELETE') {
        state.accounts.delete(accId);
        res.writeHead(204);
        return res.end();
      }
      if (sub === 'project-id' && method === 'POST') {
        const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
        const pid = body.project_id ?? body.projectId ?? null;
        acc.token = { ...(acc.token || {}), project_id: pid ? String(pid).trim() : undefined };
        res.writeHead(200);
        return res.end();
      }
      if (sub === 'auto-fetch-project-id' && method === 'POST') {
        const pid = `auto-proj-${accId.slice(0, 10)}`;
        acc.token = { ...(acc.token || {}), project_id: pid };
        return sendJson(res, 200, pid);
      }
      if (sub === 'toggle-proxy' && method === 'POST') {
        const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
        const enable = Boolean(body.enable);
        acc.proxy_disabled = !enable;
        acc.manual_proxy_disabled = !enable;
        acc.disabled = !enable;
        acc.proxy_disabled_reason = enable ? null : (body.reason || null);
        if (enable) {
          acc.banned = false;
          acc.validation_blocked = false;
          acc.status = 'active';
          acc.status_message = '';
        }
        return sendJson(res, 200, acc);
      }
      if (sub === 'label' && method === 'POST') {
        const body = JSON.parse((await readReqBody(req)).toString('utf8') || '{}');
        acc.custom_label = String(body.label || '');
        return sendJson(res, 200, acc);
      }
      if (sub === 'quota' && method === 'GET') {
        const hangIds: string[] = Array.isArray(state.behavior.hangQuotaIds) ? state.behavior.hangQuotaIds : [];
        if (hangIds.includes(accId)) {
          await new Promise((r) => setTimeout(r, 10000));
          if (res.destroyed) return;
        }
        if (Array.isArray(state.behavior.quotaForbiddenIds) && state.behavior.quotaForbiddenIds.includes(accId)) {
          acc.quota = { ...(acc.quota || defaultMockQuota()), is_forbidden: true, forbidden_reason: 'Verify your account' };
          return sendJson(res, 200, acc.quota);
        }
        acc.quota = acc.quota || defaultMockQuota();
        acc.quota.last_updated = Math.floor(Date.now() / 1000);
        return sendJson(res, 200, acc.quota);
      }
    }

    // 模型列表接口
    if ((P === '/v1/models' || P === '/v1beta/models') && method === 'GET') {
      return sendJson(res, 200, {
        object: 'list',
        data: [
          { id: 'gemini-3-flash', object: 'model', owned_by: 'google' },
          { id: 'gemini-3-pro-high', object: 'model', owned_by: 'google' },
          { id: 'claude-sonnet-4-6', object: 'model', owned_by: 'anthropic' },
          { id: 'gemini-4-argon', object: 'model', owned_by: 'google' },
        ],
      });
    }

    // 推理生成端点模拟（OpenAI / Claude / Gemini）+ 严格执行 X-AGM-Allowed-Accounts 选号白名单过滤
    if (method === 'POST' && (P.startsWith('/v1/') || P.startsWith('/v1beta/'))) {
      const rawBuf = await readReqBody(req);
      let reqJson: any = {};
      try { reqJson = JSON.parse(rawBuf.toString('utf8') || '{}'); } catch {}

      const sid = req.headers['x-session-id'];
      if (typeof sid === 'string' && sid) state.seenSessionIds.push(sid);

      const hasAllowHeader = req.headers['x-agm-allowed-accounts'] !== undefined;
      const allowRaw = Array.isArray(req.headers['x-agm-allowed-accounts'])
        ? req.headers['x-agm-allowed-accounts'].join(',')
        : String(req.headers['x-agm-allowed-accounts'] || '');
      if (hasAllowHeader) state.seenAllowHeaders.push(allowRaw);

      const enabledAccs = [...state.accounts.values()].filter((a) => !a.disabled && !a.proxy_disabled);
      let candidateAccs = enabledAccs;
      if (hasAllowHeader) {
        const allowSet = new Set(
          allowRaw
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        );
        // 严格白名单过滤：只允许选中 id 或 email 在 allowSet 中的账号，绝不回退池中其他用户的启用账号！
        candidateAccs = enabledAccs.filter(
          (a) => allowSet.has(String(a.id).toLowerCase()) || allowSet.has(String(a.email).toLowerCase()),
        );
      }

      if (!candidateAccs.length) {
        return sendJson(res, 503, {
          error: {
            code: 503,
            message: hasAllowHeader
              ? 'No available account in X-AGM-Allowed-Accounts allowlist'
              : 'No available account in AGM pool',
            status: 'UNAVAILABLE',
          },
        });
      }

      const chosen = candidateAccs[0];
      const isStream = Boolean(reqJson?.stream || /:streamGenerateContent/i.test(P));
      const model = String(reqJson?.model || (/\/models\/([^/:]+)/.exec(P)?.[1] ?? 'gemini-3-flash'));

      // 解析通过 x-mock-scenario 请求头或 behavior 注入的测试场景指令
      let scenario: any = { ...(state.behavior.defaultScenario || {}) };
      if (typeof state.behavior.accountScenarios?.[chosen.id] === 'object') {
        scenario = { ...scenario, ...state.behavior.accountScenarios[chosen.id] };
      }
      const hdrScenario = req.headers['x-mock-scenario'];
      if (typeof hdrScenario === 'string' && hdrScenario) {
        try { scenario = { ...scenario, ...JSON.parse(hdrScenario) }; } catch {}
      }

      state.activeInferences++;
      let cleaned = false;
      let clientDisconnected = false;
      const releaseActive = (aborted: boolean) => {
        if (cleaned) return;
        cleaned = true;
        state.activeInferences = Math.max(0, state.activeInferences - 1);
        if (aborted) state.abortedInferences++;
      };

      res.on('close', () => {
        if (!res.writableFinished) {
          clientDisconnected = true;
          releaseActive(true);
        } else {
          releaseActive(false);
        }
      });

      // 模拟无限挂起（验证客户端断连立即 abort 上游请求）
      if (scenario.hangForever) {
        await new Promise<void>((resolve) => {
          res.once('close', () => resolve());
        });
        return;
      }

      // 模拟首包响应头延迟（验证 15s 延迟预心跳与慢首字）
      if (Number(scenario.delayHeadMs) > 0) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Number(scenario.delayHeadMs));
          res.once('close', () => { clearTimeout(t); resolve(); });
        });
        if (clientDisconnected) return;
      }

      // 支持 spoofAccountEmail 故障注入：故意回传越界邮箱，用于测试网关二次防串号熔断器 breaker
      const reportedEmail = typeof scenario.spoofAccountEmail === 'string' && scenario.spoofAccountEmail
        ? scenario.spoofAccountEmail
        : chosen.email;

      const commonHeaders: Record<string, string> = {
        'x-account-email': reportedEmail,
        'x-mapped-model': model,
        'x-upstream-model': model,
      };

      // 模拟指定非 200 错误响应
      if (Number(scenario.forceStatus) >= 400) {
        const stCode = Number(scenario.forceStatus);
        const errPayload = scenario.forceBody !== undefined
          ? scenario.forceBody
          : {
              error: {
                code: stCode,
                message: scenario.forceMessage || `Mock upstream error ${stCode}`,
                status: stCode === 429 ? 'RESOURCE_EXHAUSTED' : 'PERMISSION_DENIED',
              },
            };
        const rawErr = typeof errPayload === 'string' ? errPayload : JSON.stringify(errPayload);
        res.writeHead(stCode, {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(rawErr)),
          ...commonHeaders,
        });
        res.end(rawErr);
        releaseActive(false);
        return;
      }

      // 流式响应输出（支持模拟中途静默 chunkGapMs 验证 15s 空闲补心跳）
      if (isStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          ...commonHeaders,
        });

        if (P.startsWith('/v1beta/')) {
          const c1 = JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hello ' }] } }] });
          res.write(`data: ${c1}\n\n`);
          if (Number(scenario.chunkGapMs) > 0) {
            await new Promise((r) => setTimeout(r, Number(scenario.chunkGapMs)));
            if (clientDisconnected) return;
          }
          const c2 = JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: `from ${reportedEmail}` }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, thoughtsTokenCount: 4, totalTokenCount: 24 },
          });
          res.write(`data: ${c2}\n\n`);
          res.end();
        } else if (P === '/v1/messages') {
          res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1', model, usage: { input_tokens: 15 } } })}\n\n`);
          if (Number(scenario.chunkGapMs) > 0) {
            await new Promise((r) => setTimeout(r, Number(scenario.chunkGapMs)));
            if (clientDisconnected) return;
          }
          res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `Claude reply via ${reportedEmail}` } })}\n\n`);
          res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 9 } })}\n\n`);
          res.write(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
          res.end();
        } else {
          const d1 = JSON.stringify({ id: 'chat_1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { content: 'Hi ' } }] });
          res.write(`data: ${d1}\n\n`);
          if (Number(scenario.chunkGapMs) > 0) {
            await new Promise((r) => setTimeout(r, Number(scenario.chunkGapMs)));
            if (clientDisconnected) return;
          }
          const d2 = JSON.stringify({
            id: 'chat_1',
            object: 'chat.completion.chunk',
            model,
            choices: [{ index: 0, delta: { content: `from ${reportedEmail}` }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
          });
          res.write(`data: ${d2}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        }
        releaseActive(false);
        return;
      }

      // 非流式 JSON 响应输出
      if (P.startsWith('/v1beta/')) {
        sendJson(res, 200, {
          candidates: [{ content: { role: 'model', parts: [{ text: `OK from ${reportedEmail}` }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5, totalTokenCount: 16 },
        }, commonHeaders);
      } else if (P === '/v1/messages') {
        sendJson(res, 200, {
          id: 'msg_sync',
          type: 'message',
          role: 'assistant',
          model,
          content: [{ type: 'text', text: `OK from ${reportedEmail}` }],
          usage: { input_tokens: 11, output_tokens: 5 },
        }, commonHeaders);
      } else {
        sendJson(res, 200, {
          id: 'chat_sync',
          object: 'chat.completion',
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: `OK from ${reportedEmail}` }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
        }, commonHeaders);
      }
      releaseActive(false);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  state.guiConfig.proxy.port = port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const close = async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { server, port, baseUrl, apiKey, state, seedAccount, patchAccount, close };
}

// 支持作为独立进程直接启动
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 18890);
  const apiKey = process.env.AGM_API_KEY || 'mock-agm-master-key';
  const handle = await startMockAGM({ port, apiKey });
  process.stdout.write(`Mock master AGM listening on ${handle.baseUrl}\n`);
  process.on('SIGTERM', () => {
    handle.close().finally(() => process.exit(0));
  });
}
