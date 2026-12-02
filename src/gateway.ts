// 统一推理网关：门户 API Key -> 共享总 AGM 容器（X-AGM-Allowed-Accounts 强隔离 + x-account-email 二次熔断 + 15s 延迟预心跳保活） / AI Studio 2 转发
import { estimateInput, wan } from './inputsize.ts';
import https from 'node:https';
import http, { type IncomingMessage, type ServerResponse, type IncomingHttpHeaders } from 'node:http';
import { StringDecoder } from 'node:string_decoder';
import { config } from './config.ts';
import { isVipAccount, isVipAgmAccount, isVipVertexUser } from './exit.ts';
import { one, run, now, getSetting, setSetting } from './db.ts';
import { sha256, readBody, HttpError } from './util.ts';
import { sessionKey, userMode, newSalt } from './routing.ts';
import { explainPrivateUnavailable, sendGatewayError, sseErrorFrame, type Why } from './reason.ts';
import { usageSniffer, type Tok } from './upstream.ts';
import * as agm from './agm.ts';
import * as vertex from './vertex.ts';
import * as extpool from './extpool.ts';
import { wakeFor } from './autosleep.ts';
import { noteAction, clearAction } from './accaction.ts';
import { sfKind, sfRelay, sfModelIds } from './sf.ts';
import {
  aistudio2On, allowFor as aistudio2AllowFor, notifyAuthSuspect, NOT_ELIGIBLE_2, ALL_DISABLED_2,
  normalizeStrategy as normalizeAIS2Strategy,
  ensureModelCatalog as ensureAIS2ModelCatalog, ingestModelCatalog as ingestAIS2ModelCatalog,
  requiredTierForModel as ais2RequiredTier, tierSatisfies as ais2TierSatisfies,
  isEntitlementError as isAIS2EntitlementError, isTierBlocked as isAIS2TierBlocked,
  markTierBlocked as markAIS2TierBlocked, syncTiersFromBackend as syncAIS2Tiers,
  type AllowedAcc, type AIS2ModelRequirement, type AIS2Strategy,
} from './aistudio2.ts';

const emptyTok = (): Tok => ({ in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0 });

// ============================================================================
// 全局安全熔断器（Breaker）：一旦检测到响应头 x-account-email 越界立即锁死网关并告警
// ============================================================================
export type Breaker = { tripped: boolean; at?: number; reason?: string };

let breaker: Breaker = (() => {
  try {
    return JSON.parse(getSetting('breaker') || '{"tripped":false}');
  } catch {
    return { tripped: false };
  }
})();

export function breakerState(): Breaker {
  return breaker;
}

export function tripBreaker(kind: string, detail: Record<string, unknown>) {
  const d = JSON.stringify(detail);
  console.error(`[SECURITY-ALARM] ${kind} ${d}`);
  run('INSERT INTO alarms(ts, kind, detail) VALUES(?,?,?)', now(), kind, d);
  if (!breaker.tripped) {
    breaker = { tripped: true, at: now(), reason: kind };
    setSetting('breaker', JSON.stringify(breaker));
  }
}

export function resetBreaker() {
  breaker = { tripped: false };
  setSetting('breaker', JSON.stringify(breaker));
}

// 逐跳头与客户端原始鉴权头剥离名单
const HOP = new Set([
  'host', 'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'accept-encoding', 'cookie',
  'authorization', 'x-api-key', 'x-goog-api-key', 'x-real-ip', 'forwarded',
]);

/** 复制客户端请求头，强制剥离逐跳头、客户端鉴权头、代理转发头以及所有 x-agm-* / x-agy-* 内部控制头 */
export function forwardHeaders(h: IncomingHttpHeaders): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const allowLower = config.allowHeader.toLowerCase();
  for (const [k, v] of Object.entries(h)) {
    const lk = k.toLowerCase();
    if (
      v === undefined ||
      HOP.has(lk) ||
      lk.startsWith('x-agm') ||
      lk.startsWith('x-agy') ||
      lk.startsWith('x-forwarded-') ||
      lk === allowLower
    ) {
      continue;
    }
    out[lk] = v;
  }
  return out;
}

/** 提取客户端传入的门户 API Key（兼容 Bearer / x-api-key / x-goog-api-key / ?key=） */
function clientKey(req: IncomingMessage, url: URL): string {
  const a = req.headers.authorization;
  if (a && /^bearer\s+/i.test(a)) return a.replace(/^bearer\s+/i, '').trim();
  const x = req.headers['x-api-key'] || req.headers['x-goog-api-key'];
  if (typeof x === 'string' && x) return x.trim();
  return (url.searchParams.get('key') || '').trim();
}

/** 从请求路径与 JSON 请求体中提取模型名称、是否流式与解析后的对象 */
function modelFrom(path: string, body: Buffer, ct: string | undefined): { model: string; stream: boolean; json: any } {
  let model = '', stream = false, json: any = null;
  const m = /\/models\/([^/:]+)(?::(\w+))?/.exec(path);
  if (m) {
    model = decodeURIComponent(m[1]);
    if (m[2] && /stream/i.test(m[2])) stream = true;
  }
  if (body.length && (!ct || ct.includes('json'))) {
    try {
      const j = JSON.parse(body.toString('utf8'));
      json = j;
      if (typeof j?.model === 'string') model = j.model;
      if (j?.stream === true) stream = true;
    } catch {}
  }
  return { model: model.slice(0, 120), stream, json };
}

type Ctx = {
  userId: number;
  keyId: number;
  pool: 'private' | 'shared' | 'aistudio2' | 'vertex' | 'external';
  model: string;
  upstreamModel?: string | null;
  effort?: string | null;
  path: string;
  stream: boolean;
  start: number;
  ttfb?: number | null;
  inEst?: number | null;
};

type Extra = { authId: string | null; ownerId: number | null; tok: Tok };

/** 将单次推理请求的用量、耗时与状态写入 portal.db usage 表 */
function record(c: Ctx, f: { status: number; result: string; authId?: string | null; requestId?: string | null; reason?: string | null; x?: Extra }) {
  const authId = f.x ? f.x.authId : f.authId || null;
  const owner = f.x ? f.x.ownerId : authId ? one('SELECT owner_id FROM accounts WHERE auth_id = ?', authId)?.owner_id ?? null : null;
  const t = f.x?.tok;
  const has = !!t && (t.in > 0 || t.out > 0 || t.think > 0 || t.cache > 0);
  run(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, owner_id, model, requested_model, upstream_model, reasoning_effort, path, status, result, reason, latency_ms, stream, request_id, ttfb_ms,
     in_tok, out_tok, reasoning_tok, cache_tok, cache_write_tok, total_tok, in_est)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    c.start,
    c.userId,
    c.keyId,
    c.pool,
    authId,
    owner,
    c.upstreamModel || c.model,
    c.model || null,
    c.upstreamModel || null,
    c.effort || null,
    c.path.slice(0, 120),
    f.status,
    f.result,
    f.reason ? f.reason.slice(0, 200) : null,
    now() - c.start,
    c.stream ? 1 : 0,
    f.requestId || null,
    c.ttfb ?? null,
    has ? t!.in : null,
    has ? t!.out : null,
    has ? t!.think : null,
    has ? t!.cache : null,
    has ? t!.cacheWrite : null,
    has ? (t!.total || t!.in + t!.out) : null,
    c.inEst ?? null,
  );
}

/** 检查用户个人设置的单次输入估算上限 */
function userInputCap(ctx: Ctx): Why | null {
  const cap = Number(one('SELECT input_limit FROM users WHERE id = ?', ctx.userId)?.input_limit || 0);
  const est = ctx.inEst || 0;
  if (cap > 0 && est > cap) {
    return {
      status: 400,
      result: 'input_limit',
      message: `输入过限：这次输入约 ${wan(est)} Token，超过了你设置的上限 ${wan(cap)}。请检查上下文是不是爆了；确实需要的话到「个人中心」调高或关闭上限`,
    };
  }
  return null;
}

/** 获取用户的选号轮换策略与会话盐值（首次调用时自动生成盐值） */
export function userRotation(userId: number): { mode: string; salt: string } {
  const u = one('SELECT rotation_mode, session_salt FROM users WHERE id = ?', userId);
  let salt = u?.session_salt as string | null;
  if (!salt) {
    salt = newSalt();
    run('UPDATE users SET session_salt = ? WHERE id = ?', salt, userId);
  }
  return { mode: userMode(u?.rotation_mode), salt };
}

/** 从上游 JSON 或纯文本错误体中提取可读摘要 */
export function errMessage(text: string): string {
  try {
    const j = JSON.parse(text);
    const e = (Array.isArray(j) ? j[0] : j)?.error;
    const m = typeof e === 'string' ? e : e?.message;
    if (m) return String(m).replace(/\s+/g, ' ').slice(0, 200);
  } catch {}
  return text.replace(/\s+/g, ' ').slice(0, 200);
}

/** 判断客户端 User-Agent 是否为拒绝 SSE 注释心跳帧的 agy CLI */
export function isAgyCliUserAgent(uaRaw: string | string[] | undefined): boolean {
  const ua = (Array.isArray(uaRaw) ? uaRaw[0] : uaRaw || '').trim();
  if (!ua) return false;
  return /^(?:agy|antigravity-cli)(?:\/|\s|$)/i.test(ua) || /\bagy-cli\b/i.test(ua);
}

/** 根据 HTTP 状态码映射网关错误码标签 */
function errorCodeOfStatus(status: number): string {
  if (status === 400) return 'invalid_request';
  if (status === 401) return 'authentication_error';
  if (status === 403) return 'permission_denied';
  if (status === 404) return 'model_not_found';
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'service_unavailable';
  if (status === 504) return 'upstream_timeout';
  return status >= 500 ? 'upstream_error' : 'request_failed';
}

const RESP_DROP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'x-cpa-trace-id', 'x-account-email',
]);

/** 推理网关主入口：鉴权、分池路由与异常兜底 */
export async function handleGateway(req: IncomingMessage, res: ServerResponse, url: URL) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    return res.end();
  }
  const P = url.pathname;
  const fail = (status: number, code: string, message: string, retryAfter?: number) =>
    sendGatewayError(res, P, status, code, message, retryAfter);

  const raw = clientKey(req, url);
  if (!raw) return fail(401, 'invalid_api_key', '缺少 API Key');

  const key = one(
    `SELECT k.*, u.active AS user_active
     FROM api_keys k
     JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
    sha256(raw),
  );
  if (!key || !key.user_active) return fail(401, 'invalid_api_key', 'API Key 无效或已撤销');

  const pool = key.pool as 'private' | 'shared' | 'aistudio2' | 'vertex' | 'external';
  // 彻底下线旧大锅饭共享池，对历史 shared Key 返回清晰 403 提示
  if (pool === 'shared') {
    return fail(403, 'pool_retired', '大锅饭共享池已取消，请使用小锅饭、AI Studio、Vertex AI 或「嫖一点」Key');
  }
  if (pool !== 'private' && pool !== 'aistudio2' && pool !== 'vertex' && pool !== 'external') {
    return fail(403, 'pool_retired', '该类型 Key 已停用，请使用小锅饭、AI Studio、Vertex AI 或「嫖一点」Key');
  }

  let body: Buffer;
  try {
    body = method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readBody(req, config.maxBodyBytes);
  } catch (e) {
    return fail(
      e instanceof HttpError ? e.status : 400,
      'invalid_request',
      e instanceof HttpError && e.status === 413 ? '请求体太大' : '无法读取请求体',
    );
  }

  const { model, stream, json } = modelFrom(P, body, req.headers['content-type']);
  const ctx: Ctx = {
    userId: Number(key.user_id),
    keyId: Number(key.id),
    pool,
    model,
    path: P,
    stream,
    start: now(),
    inEst: method === 'POST' && json ? estimateInput(json) : null,
  };
  const isGen = method === 'POST';
  run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', now(), key.id);

  const refuse = (w: Why, code: string) => {
    if (isGen) record(ctx, { status: w.status, result: w.result, reason: w.message });
    fail(w.status, code, w.message, w.retryAfter);
  };

  if (pool === 'aistudio2') {
    return goAIStudio2(req, res, method, url, body, json, ctx, refuse);
  }
  if (pool === 'vertex') {
    return goVertex(req, res, method, url, body, json, ctx, refuse);
  }
  if (pool === 'external') {
    return goExternal(req, res, method, url, body, json, ctx, refuse, fail);
  }
  return goPrivate(req, res, method, url, body, json, ctx, refuse, fail);
}

// ============================================================================
// 外站 API 共享池（「嫖一点」）：转发至管理员配置的外站上游，支持模型白名单、流式透传与多上游故障转移
// ============================================================================
async function goExternal(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  body: Buffer,
  json: any,
  ctx: Ctx,
  refuse: (w: Why, code: string) => void,
  fail: (status: number, code: string, message: string, retryAfter?: number) => void,
) {
  const P = url.pathname;
  const isGen = method === 'POST';
  const isModelList = method === 'GET' && /^\/(?:v1|v1beta)\/models\/?$/.test(P);
  const singleModelMatch = method === 'GET' ? /^\/(v1|v1beta)\/models\/([^/:]+)$/.exec(P) : null;

  if (isModelList || singleModelMatch) {
    if (!extpool.externalPoolOn()) {
      return fail(503, 'pool_unavailable', '「嫖一点」号池暂未开放，请等待管理员启用外站 API');
    }
    const ids = await extpool.fetchMergedExternalModels();
    const isBeta = P.startsWith('/v1beta/');
    if (singleModelMatch) {
      const want = decodeURIComponent(singleModelMatch[2]);
      const hit = ids.find((m) => m.toLowerCase() === want.toLowerCase());
      if (!hit) return fail(404, 'model_not_found', `「嫖一点」号池暂未开放模型 ${want}`);
      const payload = isBeta
        ? { name: 'models/' + hit, displayName: hit }
        : { id: hit, object: 'model', created: 0, owned_by: 'external' };
      const raw = Buffer.from(JSON.stringify(payload), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(raw.length), 'Cache-Control': 'no-store' });
      res.end(raw);
      return;
    }
    const payload = isBeta
      ? { models: ids.map((id) => ({ name: 'models/' + id, displayName: id })) }
      : { object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 0, owned_by: 'external' })) };
    const raw = Buffer.from(JSON.stringify(payload), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(raw.length), 'Cache-Control': 'no-store' });
    res.end(raw);
    return;
  }

  if (isGen && json) {
    const w = userInputCap(ctx);
    if (w) return refuse(w, 'input_limit_exceeded');
  }

  const { totalEnabled, candidates } = extpool.pickExternalCandidates(ctx.model);
  if (!totalEnabled) {
    return refuse({ status: 503, result: 'no_account', message: '「嫖一点」号池暂未开放，请等待管理员启用外站 API' }, 'pool_unavailable');
  }
  if (!candidates.length) {
    return refuse({ status: 403, result: 'no_model', message: `「嫖一点」号池暂未开放模型 ${ctx.model || '该模型'}` }, 'model_not_allowed');
  }

  const sp = new URLSearchParams(url.search);
  sp.delete('key');
  const qs = sp.toString() ? '?' + sp.toString() : '';

  let clientClosed = Boolean(res.destroyed || req.socket?.destroyed);
  let finished = false;
  let activeUp: http.ClientRequest | null = null;
  let activeUr: IncomingMessage | null = null;
  const emptyTok = (): Tok => ({ in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0 });

  const finishOnce = (status: number, result: string, up: extpool.ExternalRuntimeUpstream | null, tok: Tok, reason?: string | null) => {
    if (finished) return;
    finished = true;
    if (isGen) {
      record(ctx, {
        status,
        result,
        reason,
        x: { authId: up ? `ext:${up.id}` : null, ownerId: up?.ownerId ?? null, tok },
      });
    }
  };

  res.once('close', () => {
    if (!res.writableFinished && !finished) {
      clientClosed = true;
      activeUr?.destroy();
      activeUp?.destroy();
      finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    }
  });

  if (clientClosed) {
    finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    return;
  }

  const isAnthropic = P.includes('/messages');
  const isGemini = P.includes('/v1beta/');

  const attempt = (idx: number) => {
    if (finished || clientClosed) return;
    const upCfg = candidates[idx];
    const hasNext = idx + 1 < candidates.length;
    const tgt = extpool.buildExternalTarget(upCfg.baseUrl, P, qs);
    const headers = forwardHeaders(req.headers);
    headers['authorization'] = 'Bearer ' + upCfg.apiKey;
    if (isAnthropic) headers['x-api-key'] = upCfg.apiKey;
    if (isGemini) headers['x-goog-api-key'] = upCfg.apiKey;
    if (body.length) headers['content-length'] = String(body.length);

    const up = (tgt.tls ? https : http).request({
      host: tgt.host,
      port: tgt.port,
      method,
      path: tgt.path,
      headers,
    });
    activeUp = up;

    up.setTimeout(config.upstreamTimeoutMs, () => {
      up.destroy(new Error('upstream_timeout'));
    });

    up.on('error', (err) => {
      if (finished || clientClosed) return;
      if (hasNext && !res.headersSent) {
        attempt(idx + 1);
        return;
      }
      const isTimeout = /upstream_timeout|timeout/i.test(err.message);
      const status = isTimeout ? 504 : 502;
      const msg = isTimeout ? '外站上游响应超时' : '外站上游暂时不可达';
      if (!res.headersSent) fail(status, isTimeout ? 'upstream_timeout' : 'upstream_error', msg);
      else res.destroy();
      finishOnce(status, 'upstream', upCfg, emptyTok(), msg);
    });

    up.on('response', (ur) => {
      activeUr = ur;
      const status = ur.statusCode || 502;
      const tHead = now() - ctx.start;
      const sn = usageSniffer();

      // 若存在备用外站上游，遇 429 / 5xx 且尚未发响应头时自动故障转移到下一上游
      if (hasNext && !res.headersSent && (status === 429 || status >= 500)) {
        ur.resume();
        attempt(idx + 1);
        return;
      }

      const outHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk)) outHeaders[k] = v;
      }
      if (ctx.stream && status < 400 && !outHeaders['x-accel-buffering']) {
        outHeaders['x-accel-buffering'] = 'no';
      }

      if (status >= 400) {
        const errChunks: Buffer[] = [];
        let errSize = 0;
        if (!res.headersSent) res.writeHead(status, outHeaders);
        ur.on('data', (c: Buffer) => {
          if (errSize < 65536) { errChunks.push(c); errSize += c.length; }
          if (!res.writableEnded) res.write(c);
        });
        ur.on('end', () => {
          if (finished || clientClosed) return;
          ctx.ttfb ??= tHead;
          if (!res.writableEnded) res.end();
          const errText = Buffer.concat(errChunks).toString('utf8');
          finishOnce(
            status,
            status === 429 ? 'quota' : status < 500 ? 'client' : 'upstream',
            upCfg,
            emptyTok(),
            errMessage(errText) || `外站上游返回 ${status}`,
          );
        });
        ur.on('error', () => {
          if (finished || clientClosed) return;
          res.destroy();
          finishOnce(502, 'upstream', upCfg, emptyTok(), '外站上游流中断');
        });
        return;
      }

      if (!res.headersSent) res.writeHead(status, outHeaders);
      ur.on('data', (c: Buffer) => {
        if (finished || clientClosed) return;
        if (ctx.ttfb == null) ctx.ttfb = now() - ctx.start;
        sn.feed(c);
        if (!res.writableEnded) res.write(c);
      });
      ur.on('end', () => {
        if (finished || clientClosed) return;
        ctx.ttfb ??= tHead;
        if (!res.writableEnded) res.end();
        finishOnce(status, 'ok', upCfg, sn.done());
      });
      ur.on('error', () => {
        if (finished || clientClosed) return;
        res.destroy();
        finishOnce(502, 'upstream', upCfg, sn.done(), '外站上游流中断');
      });
    });

    up.end(body);
  };

  attempt(0);
}

// ============================================================================
// 小锅饭（private）池：单实例 AGM 白名单强隔离 + 二次邮箱熔断 + 15s 延迟预心跳与空闲保活
// ============================================================================

/** 预处理小锅饭请求体：修正非 Flash 模型 minimal 思考档位，并为流式 OpenAI 请求开启 include_usage */
function preparePrivateBody(P: string, body: Buffer, ct: string | undefined, parsedJson: any): { body: Buffer; effort?: string } {
  if (!body.length || (ct && !ct.includes('json'))) return { body };
  let j: any = parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) ? structuredClone(parsedJson) : null;
  if (!j) {
    try { j = JSON.parse(body.toString('utf8')); } catch { return { body }; }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { body };

  let changed = false;
  if (P === '/v1/chat/completions') {
    if (thinkingFix(j)) changed = true;
    if (j.stream === true && (!j.stream_options || typeof j.stream_options !== 'object' || Array.isArray(j.stream_options) || j.stream_options.include_usage !== true)) {
      j.stream_options = {
        ...(j.stream_options && typeof j.stream_options === 'object' && !Array.isArray(j.stream_options) ? j.stream_options : {}),
        include_usage: true,
      };
      changed = true;
    }
  }
  const explicitEff = typeof j.reasoning_effort === 'string' ? j.reasoning_effort
    : typeof j.reasoning?.effort === 'string' ? j.reasoning.effort
    : typeof j.output_config?.effort === 'string' ? j.output_config.effort
    : typeof j.extra_body?.google?.thinking_config?.thinking_level === 'string' ? j.extra_body.google.thinking_config.thinking_level
    : typeof j.generationConfig?.thinkingConfig?.thinkingLevel === 'string' ? j.generationConfig.thinkingConfig.thinkingLevel
    : undefined;

  return {
    body: changed ? Buffer.from(JSON.stringify(j)) : body,
    effort: explicitEff ? explicitEff.toLowerCase().slice(0, 20) : undefined,
  };
}

/** 将硅基流动开放的 Embedding / Rerank 模型追加至模型列表中 */
function appendSfModelsToList(rawText: string, extraIds: string[]): string | null {
  if (!extraIds.length) return null;
  try {
    const j = JSON.parse(rawText);
    if (!j || typeof j !== 'object' || !Array.isArray(j.data)) return null;
    const have = new Set(j.data.map((m: any) => String(m?.id || '')));
    for (const id of extraIds) {
      if (!have.has(id)) j.data.push({ id, object: 'model', created: 0, owned_by: 'siliconflow' });
    }
    if ('first_id' in j) j.first_id = j.data?.[0]?.id ?? null;
    if ('last_id' in j) j.last_id = j.data?.length ? j.data[j.data.length - 1].id : null;
    return JSON.stringify(j);
  } catch {
    return null;
  }
}

async function goPrivate(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  body: Buffer,
  json: any,
  ctx: Ctx,
  refuse: (w: Why, code: string) => void,
  fail: (status: number, code: string, message: string, retryAfter?: number) => void,
) {
  const P = url.pathname;
  const isGen = method === 'POST' && !/^\/v1\/messages\/count_tokens$/i.test(P) && !/:countTokens$/i.test(P);
  const isModelList = method === 'GET' && (P === '/v1/models' || P === '/v1/models/');

  // 若安全熔断器已被触发，立即阻断所有小锅饭请求等待管理员核查复位
  if (breaker.tripped) {
    if (isGen) record(ctx, { status: 503, result: 'blocked', reason: '网关已触发安全熔断' });
    return fail(503, 'gateway_locked', '安全检查触发保护熔断，网关已暂停服务，请联系管理员');
  }

  // 若命中硅基流动 Embedding / Rerank 且管理员已配置开放，直接走 SiliconFlow 转发
  const skKind = sfKind(P);
  if (skKind && sfModelIds().length > 0) {
    return sfRelay(res, method, skKind, ctx.keyId, body, fail);
  }

  // 生成请求先检查用户自定义输入上限
  if (isGen && json) {
    const w = userInputCap(ctx);
    if (w) return refuse(w, 'input_limit_exceeded');
  }

  let clientClosed = Boolean(res.destroyed || req.socket?.destroyed);
  let finished = false;
  let activeUp: http.ClientRequest | null = null;
  let activeUr: IncomingMessage | null = null;
  let preTimer: NodeJS.Timeout | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  let vipPreCharged = false;
  let gotUpstreamData = false;

  const clearTimers = () => {
    if (preTimer) { clearInterval(preTimer); preTimer = null; }
    if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
  };

  const refundVip = () => {
    if (!vipPreCharged) return;
    vipPreCharged = false;
    run('UPDATE users SET vip_quota = COALESCE(vip_quota, 0) + 1 WHERE id = ?', ctx.userId);
  };

  const finishOnce = (status: number, result: string, authId: string | null, tok: Tok, reason?: string | null) => {
    if (finished) return;
    finished = true;
    clearTimers();
    if (isGen) {
      record(ctx, {
        status,
        result,
        reason,
        x: { authId, ownerId: ctx.userId, tok },
      });
    }
  };

  const emptyTok = (): Tok => ({ in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0 });

  res.once('close', () => {
    if (!res.writableFinished && !finished) {
      clientClosed = true;
      clearTimers();
      if (!gotUpstreamData) refundVip();
      activeUr?.destroy();
      activeUp?.destroy();
      finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    } else {
      clearTimers();
    }
  });

  if (clientClosed) {
    finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    return;
  }

  // 自动毫秒级唤醒该用户名下因闲置休眠而暂停的个人凭证（调用单实例 AGM /toggle-proxy）
  if (one("SELECT 1 FROM accounts WHERE owner_id = ? AND backend = 'agm' AND sleep_at IS NOT NULL", ctx.userId)) {
    await wakeFor(ctx.userId).catch(() => 0);
  }
  if (clientClosed) {
    finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    return;
  }

  // 读取该用户名下归属确认（owner_id === ctx.userId）的可用 AGM 凭证
  let creds: agm.Creds;
  try {
    creds = await agm.listUserAccounts(ctx.userId, { wake: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '读取个人凭证列表失败';
    finishOnce(502, 'upstream', null, emptyTok(), msg);
    if (!res.headersSent) fail(502, 'agm_unreachable', msg);
    return;
  }

  if (clientClosed) {
    finishOnce(499, 'client', null, emptyTok(), '客户端断开');
    return;
  }

  const enabledCreds = creds.list.filter((c) => !c.disabled);
  if (!enabledCreds.length) {
    const w = explainPrivateUnavailable(ctx.userId, ctx.model, creds);
    clearTimers();
    finished = true;
    refuse(w, w.result === 'quota' ? 'insufficient_quota' : 'no_available_account');
    return;
  }

  // 构造该用户专属的选号白名单集合（同时包含小写 account_id 与 email）
  const allowedIds = new Set<string>();
  const allowedEmails = new Set<string>();
  for (const c of enabledCreds) {
    if (c.id) allowedIds.add(c.id.trim().toLowerCase());
    if (c.email) allowedEmails.add(c.email.trim().toLowerCase());
  }
  const allowHeaderVal = [...allowedIds, ...allowedEmails].join(',');
  if (!allowHeaderVal) {
    finished = true;
    return refuse({ status: 503, result: 'no_account', message: '没有可用的个人凭证' }, 'no_available_account');
  }

  // VIP 出口节点扣次检查：
  // 1) 若所有启用凭证均绑定了 VIP 节点，请求前原子预扣 1 次（不足返 402，失败退款）；
  // 2) 若混绑普通节点与 VIP 节点，待响应成功且实际命中的账号绑定了 VIP 节点时后置扣减。
  const vipFlags = isGen ? enabledCreds.map((c) => isVipAgmAccount(ctx.userId, c.id)) : [];
  const allBoundVip = isGen && vipFlags.length > 0 && vipFlags.every(Boolean);
  const anyBoundVip = isGen && vipFlags.some(Boolean);
  if (allBoundVip) {
    const r = run('UPDATE users SET vip_quota = vip_quota - 1 WHERE id = ? AND COALESCE(vip_quota, 0) > 0', ctx.userId);
    if (!r.changes) {
      clearTimers();
      finished = true;
      refuse(
        { status: 402, result: 'quota', message: 'VIP 节点次数已用完，请前往游乐场用 20 🦴 兑换，或在出口代理页切换普通节点' },
        'vip_quota_empty',
      );
      return;
    }
    vipPreCharged = true;
  }

  const prep = preparePrivateBody(P, body, req.headers['content-type'], json);
  const fwdBody = prep.body;
  if (prep.effort) ctx.effort = prep.effort;

  const agmBase = (process.env.AGM_BASE_URL || config.agmBaseUrl).replace(/\/+$/, '');
  const agmKey = process.env.AGM_API_KEY !== undefined ? process.env.AGM_API_KEY : config.agmApiKey;
  const target = new URL(agmBase);
  const tls = target.protocol === 'https:';

  // 清洗客户端请求头并强制覆盖管理员鉴权头 + X-AGM-Allowed-Accounts 白名单头
  const headers = forwardHeaders(req.headers);
  headers['authorization'] = 'Bearer ' + agmKey;
  headers['x-api-key'] = agmKey;
  headers['x-goog-api-key'] = agmKey;
  headers['X-AGM-Allowed-Accounts'] = allowHeaderVal;

  // 会话粘性标识强制加用户级隔离前缀 u<userId>:，彻底杜绝跨用户粘性键碰撞
  const rawClientSid = headers['x-session-id'];
  const clientSidStr = (Array.isArray(rawClientSid) ? rawClientSid[0] : rawClientSid || '').trim();
  if (isGen) {
    if (clientSidStr) {
      headers['x-session-id'] = `u${ctx.userId}:${clientSidStr.slice(0, 120)}`;
    } else {
      const rot = userRotation(ctx.userId);
      if (rot.mode !== 'performance') {
        const sk = sessionKey({ keyId: ctx.keyId, model: ctx.model, headers: req.headers, body: json, salt: rot.salt });
        if (sk?.key) headers['x-session-id'] = `u${ctx.userId}:${sk.key}`;
      }
    }
  } else {
    delete headers['x-session-id'];
  }
  if (fwdBody.length) headers['content-length'] = String(fwdBody.length);

  const sp = new URLSearchParams(url.search);
  sp.delete('key');
  const fwdPath = target.pathname.replace(/\/+$/, '') + P + (sp.toString() ? '?' + sp.toString() : '');

  // 判断当前请求是否启用 CPA 同款 15 秒延迟预心跳与 15 秒流空闲补心跳
  const altParam = (url.searchParams.get('alt') || '').trim().toLowerCase();
  const keepaliveMs = process.env.AGM_KEEPALIVE_MS !== undefined ? Number(process.env.AGM_KEEPALIVE_MS) : config.agmKeepaliveMs;
  const wantKeepalive = isGen && ctx.stream && altParam !== 'json' && !isAgyCliUserAgent(req.headers['user-agent']) && keepaliveMs > 0;

  let preCommitted = false;
  let servedAuth: string | null = null;
  const sn = usageSniffer();

  const writeKeepaliveComment = () => {
    if (clientClosed || finished || res.writableEnded || res.destroyed) return;
    try {
      res.write(': keep-alive\n\n');
    } catch {}
  };

  // 启动首字节前的 15s 延迟预心跳定时器（T < 15s 绝不提前 commit 200）
  if (wantKeepalive) {
    preTimer = setInterval(() => {
      if (clientClosed || finished || activeUr) {
        if (preTimer) { clearInterval(preTimer); preTimer = null; }
        return;
      }
      if (!preCommitted && !res.headersSent) {
        preCommitted = true;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
      }
      if (preCommitted) {
        writeKeepaliveComment();
      }
    }, keepaliveMs);
    preTimer.unref?.();
  }

  // 重置流传输期间的 15s 空闲补心跳定时器
  const resetIdleTimer = () => {
    if (!wantKeepalive) return;
    if (idleTimer) clearInterval(idleTimer);
    idleTimer = setInterval(() => {
      if (clientClosed || finished || res.writableEnded) {
        if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
        return;
      }
      writeKeepaliveComment();
    }, keepaliveMs);
    idleTimer.unref?.();
  };

  const up = (tls ? https : http).request({
    host: target.hostname,
    port: target.port || (tls ? 443 : 80),
    method,
    path: fwdPath,
    headers,
  });
  activeUp = up;

  up.setTimeout(config.upstreamTimeoutMs, () => {
    up.destroy(new Error('upstream_timeout'));
  });

  up.on('error', (err) => {
    if (finished || clientClosed) return;
    clearTimers();
    refundVip();
    const isTimeout = /upstream_timeout|timeout/i.test(err.message);
    const status = isTimeout ? 504 : 502;
    const msg = isTimeout ? '个人凭证上游请求超时' : '总凭证服务不可达或连接中断';
    if (preCommitted || res.headersSent) {
      if (preCommitted && !res.writableEnded) {
        try {
          res.write(sseErrorFrame(P, status, errorCodeOfStatus(status), msg));
          res.end();
        } catch {
          res.destroy();
        }
      } else {
        res.destroy();
      }
    } else {
      fail(status, errorCodeOfStatus(status), msg);
    }
    finishOnce(status, 'upstream', servedAuth, sn.done(), msg);
  });

  up.on('response', (ur) => {
    activeUr = ur;
    if (preTimer) {
      clearInterval(preTimer);
      preTimer = null;
    }

    if (finished || clientClosed) {
      refundVip();
      ur.destroy();
      return;
    }

    const status = ur.statusCode || 502;
    const tHead = now() - ctx.start;

    // 响应头 x-account-email 二次防串号校验与熔断（在写出任何上游字节前执行！）
    const rawEmailHeader = ur.headers['x-account-email'];
    const servedEmail = (Array.isArray(rawEmailHeader) ? rawEmailHeader[0] : rawEmailHeader || '').trim().toLowerCase();

    if (status < 300 && servedEmail && !allowedEmails.has(servedEmail)) {
      // 严重安全越界告警：上游返回了不在当前用户白名单内的账号邮箱！
      clearTimers();
      refundVip();
      ur.destroy();
      up.destroy();
      tripBreaker('allow_violation', {
        userId: ctx.userId,
        keyId: ctx.keyId,
        servedEmail,
        allowedEmails: [...allowedEmails],
        path: P,
      });
      const lockMsg = '安全校验拦截：检测到上游账号越界，网关已触发保护熔断';
      if (preCommitted || res.headersSent) {
        if (preCommitted && !res.writableEnded) {
          try {
            res.write(sseErrorFrame(P, 503, 'gateway_locked', lockMsg));
            res.end();
          } catch {
            res.destroy();
          }
        } else {
          res.destroy();
        }
      } else {
        fail(503, 'gateway_locked', lockMsg);
      }
      finishOnce(503, 'blocked', null, emptyTok(), '选中了白名单外的账号，触发熔断');
      return;
    }

    if (servedEmail) {
      const matchedCred = creds.byEmail.get(servedEmail);
      if (matchedCred) {
        servedAuth = matchedCred.id;
      } else {
        const dbRow = one("SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm' AND lower(email) = ?", ctx.userId, servedEmail);
        if (dbRow?.auth_id) servedAuth = String(dbRow.auth_id);
      }
    } else if (enabledCreds.length === 1) {
      servedAuth = enabledCreds[0].id;
    }

    const rawUpModel = ur.headers['x-upstream-model'] || ur.headers['x-mapped-model'];
    const upModelStr = (Array.isArray(rawUpModel) ? rawUpModel[0] : rawUpModel || '').trim();
    if (upModelStr) ctx.upstreamModel = upModelStr.slice(0, 120);

    ur.on('error', () => {
      if (finished || clientClosed) return;
      clearTimers();
      if (!gotUpstreamData) refundVip();
      if (preCommitted && !gotUpstreamData && !res.writableEnded) {
        try {
          res.write(sseErrorFrame(P, 502, 'upstream_error', '个人凭证上游流意外中断'));
          res.end();
        } catch {
          res.destroy();
        }
      } else {
        res.destroy();
      }
      finishOnce(502, 'upstream', servedAuth, sn.done(), '个人凭证上游流中断');
    });

    // 分支 1：GET /v1/models 列表请求（可选合并硅基流动模型）
    const sfExtras = isModelList && status === 200 ? sfModelIds() : [];
    if (isModelList && status === 200 && sfExtras.length > 0) {
      const chunks: Buffer[] = [];
      ur.on('data', (c: Buffer) => chunks.push(c));
      ur.on('end', () => {
        if (finished || clientClosed) return;
        let rawBuf = Buffer.concat(chunks);
        const merged = appendSfModelsToList(rawBuf.toString('utf8'), sfExtras);
        if (merged !== null) rawBuf = Buffer.from(merged);
        const out: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(ur.headers)) {
          const lk = k.toLowerCase();
          if (v !== undefined && !RESP_DROP.has(lk) && lk !== 'content-length') out[k] = v;
        }
        out['content-length'] = String(rawBuf.length);
        if (!res.headersSent) {
          res.writeHead(200, out);
          res.end(rawBuf);
        }
        finishOnce(200, 'ok', servedAuth, emptyTok());
      });
      return;
    }

    // 分支 2：上游返回非 2xx 错误状态码（400 / 401 / 403 / 404 / 429 / 500 / 503 等）
    if (status >= 400) {
      refundVip();
      const errChunks: Buffer[] = [];
      let errSize = 0;

      // 情况 2A：已在 T >= 15s 提前向客户端提交过 200 text/event-stream -> 转为协议对应 SSE 错误帧结束流
      if (preCommitted) {
        ur.on('data', (c: Buffer) => {
          if (errSize < 65536) { errChunks.push(c); errSize += c.length; }
        });
        ur.on('end', () => {
          if (finished || clientClosed) return;
          ctx.ttfb ??= tHead;
          const errText = Buffer.concat(errChunks).toString('utf8');
          if (status === 403 && servedAuth) noteAction(servedAuth, errText);
          const msg = errMessage(errText) || `上游返回 HTTP ${status}`;
          const frame = sseErrorFrame(P, status, errorCodeOfStatus(status), msg);
          if (!res.writableEnded) {
            try {
              res.write(frame);
              res.end();
            } catch {
              res.destroy();
            }
          }
          finishOnce(
            status,
            status === 429 ? 'quota' : status < 500 ? 'client' : 'upstream',
            servedAuth,
            emptyTok(),
            msg,
          );
        });
        return;
      }

      // 情况 2B：T < 15s 内收到非 200 错误 -> 原样透传真实 HTTP 状态码、响应头与完整原始响应体！
      const outErrHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk)) outErrHeaders[k] = v;
      }
      if (!res.headersSent) {
        res.writeHead(status, outErrHeaders);
      }
      ur.on('data', (c: Buffer) => {
        if (errSize < 65536) { errChunks.push(c); errSize += c.length; }
        if (!res.writableEnded) res.write(c);
      });
      ur.on('end', () => {
        if (finished || clientClosed) return;
        ctx.ttfb ??= tHead;
        const errText = Buffer.concat(errChunks).toString('utf8');
        if (status === 403 && servedAuth) noteAction(servedAuth, errText);
        if (!res.writableEnded) res.end();
        finishOnce(
          status,
          status === 429 ? 'quota' : status < 500 ? 'client' : 'upstream',
          servedAuth,
          emptyTok(),
          errMessage(errText) || `上游返回 ${status}`,
        );
      });
      return;
    }

    // 分支 3：上游返回 2xx 正常响应（已通过二次邮箱防串号核验）
    if (vipPreCharged) {
      vipPreCharged = false;
    } else if (anyBoundVip && servedAuth && isVipAgmAccount(ctx.userId, servedAuth)) {
      run('UPDATE users SET vip_quota = CASE WHEN COALESCE(vip_quota, 0) > 0 THEN vip_quota - 1 ELSE 0 END WHERE id = ?', ctx.userId);
    }

    if (!preCommitted && !res.headersSent) {
      const outHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk)) outHeaders[k] = v;
      }
      if (ctx.stream && !outHeaders['x-accel-buffering']) {
        outHeaders['x-accel-buffering'] = 'no';
      }
      res.writeHead(status, outHeaders);
    }

    resetIdleTimer();

    ur.on('data', (c: Buffer) => {
      if (finished || clientClosed) return;
      if (!gotUpstreamData) {
        gotUpstreamData = true;
        ctx.ttfb ??= now() - ctx.start;
      }
      resetIdleTimer();
      sn.feed(c);
      if (!res.writableEnded) res.write(c);
    });

    ur.on('end', () => {
      clearTimers();
      if (finished || clientClosed) return;
      ctx.ttfb ??= tHead;
      if (isGen && servedAuth) clearAction(servedAuth);
      if (!res.writableEnded) res.end();
      finishOnce(status, 'ok', servedAuth, sn.done());
    });
  });

  up.end(fwdBody);
}

// ============================================================================
// AI Studio 2（Mag1cFall/AIStudio2API）池转发与模型档位改写（100% 保留现网能力）
// ============================================================================

setInterval(() => {
  if (ais2SwrrState.size > 2000) ais2SwrrState.clear();
  const cur = now();
  for (const [k, exp] of ais2DownUntil) if (exp <= cur) ais2DownUntil.delete(k);
  if (ais2RateLimitStreak.size > 5000) ais2RateLimitStreak.clear();
}, 60000).unref();

/** 修正非 Flash 模型不支持 minimal 思考强度的问题；发生修改时返回 true */
function thinkingFix(j: any): boolean {
  const m = String(j.model || '').replace(/^models\//, '');
  const suffix = m.match(/-(high|medium|low|minimal)$/i)?.[1].toLowerCase();
  const noMinimal = !/flash/i.test(m);
  let changed = false;
  const fix = (o: any, k: string) => {
    if (!o || typeof o !== 'object' || typeof o[k] !== 'string') return;
    let v = suffix || o[k];
    if (noMinimal && v.trim().toLowerCase() === 'minimal') v = 'low';
    if (v !== o[k]) { o[k] = v; changed = true; }
  };
  for (const o of [j, j.extra_body]) {
    if (!o || typeof o !== 'object') continue;
    fix(o, 'reasoning_effort'); fix(o, 'reasoningEffort'); fix(o.reasoning, 'effort');
    for (const c of [o.thinking_config, o.thinkingConfig, o.google?.thinking_config]) { fix(c, 'thinking_level'); fix(c, 'thinkingLevel'); }
  }
  return changed;
}

const AIS_DROP = (k: string) => k.startsWith('x-relay-') || k === 'x-google-cookies' || k === 'x-goog-authuser' || k === 'x-aistudio-g1-tier';

const AIS2_TIER_EXPAND = new Set(['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-3.8-flash']);
const AIS2_TIER_ORDER: Array<[string, string]> = [
  ['extra_high', 'xhigh'],
  ['high', 'high'],
  ['medium', 'medium'],
  ['low', 'low'],
  ['minimal', 'minimal'],
];

export function parseAIS2ModelTier(rawModel: string): { baseModel: string; suffix: string; apiEffort: string } | null {
  const trimmed = rawModel.trim();
  const hasPrefix = /^models\//i.test(trimmed);
  const clean = trimmed.replace(/^models\//i, '');
  const m = /^((?:gemini|gemma)-[a-z0-9._-]+?)-(minimal|low|medium|high|xhigh|extra_high|extra-high|max)(-search)?$/i.exec(clean);
  if (!m) return null;
  const rawTier = m[2].toLowerCase();
  const suffix = rawTier === 'extra_high' || rawTier === 'extra-high' || rawTier === 'max' ? 'xhigh' : rawTier;
  const apiEffort = suffix;
  const baseClean = m[1] + (m[3] ? '-search' : '');
  return {
    baseModel: hasPrefix ? 'models/' + baseClean : baseClean,
    suffix,
    apiEffort,
  };
}

export function isAIS2SlimModel(rawId: string): boolean {
  const id = rawId.replace(/^models\//i, '').toLowerCase();
  if (!id.startsWith('gemini-')) return false;
  if (/-(search|build|tts|live|latest)(-|$)/.test(id)) return false;
  if (/(transcribe|translate|robotics|decision|omni|extended-thinking)/.test(id)) return false;
  return true;
}

export function expandAIS2ModelList(bodyText: string, slim = false): string {
  let j: any;
  try { j = JSON.parse(bodyText); } catch { return bodyText; }
  if (!j || typeof j !== 'object') return bodyText;

  if (Array.isArray(j.data)) {
    const src = slim ? j.data.filter((m: any) => isAIS2SlimModel(String(m?.id || ''))) : j.data;
    const have = new Set(src.map((m: any) => String(m?.id || '')));
    const out: any[] = [];
    for (const item of src) {
      out.push(item);
      const id = String(item?.id || '');
      if (!AIS2_TIER_EXPAND.has(id)) continue;
      const rawLevels: string[] = Array.isArray(item.thinking_levels) && item.thinking_levels.length
        ? item.thinking_levels.map((x: unknown) => String(x).toLowerCase())
        : id === 'gemini-4-hydrogen' ? ['low', 'medium', 'high', 'extra_high'] : ['low', 'medium', 'high'];
      const lvlSet = new Set(rawLevels);
      for (const [rawLvl, suf] of AIS2_TIER_ORDER) {
        if (!lvlSet.has(rawLvl)) continue;
        const vid = `${id}-${suf}`;
        if (have.has(vid)) continue;
        have.add(vid);
        const clone = { ...item, id: vid, default_thinking_level: rawLvl };
        if (typeof clone.name === 'string' && clone.name) clone.name = `${clone.name} (${suf.toUpperCase()})`;
        out.push(clone);
      }
    }
    j.data = out;
    if ('first_id' in j) j.first_id = j.data?.[0]?.id ?? null;
    if ('last_id' in j) j.last_id = j.data?.length ? j.data[j.data.length - 1].id : null;
    return JSON.stringify(j);
  }

  if (Array.isArray(j.models)) {
    const src = slim ? j.models.filter((m: any) => isAIS2SlimModel(String(m?.name || ''))) : j.models;
    const have = new Set(src.map((m: any) => String(m?.name || '')));
    const out: any[] = [];
    for (const item of src) {
      out.push(item);
      const id = String(item?.name || '').replace(/^models\//, '');
      if (!AIS2_TIER_EXPAND.has(id)) continue;
      const rawLevels: string[] = Array.isArray(item.thinkingLevels) && item.thinkingLevels.length
        ? item.thinkingLevels.map((x: unknown) => String(x).toLowerCase())
        : id === 'gemini-4-hydrogen' ? ['low', 'medium', 'high', 'extra_high'] : ['low', 'medium', 'high'];
      const lvlSet = new Set(rawLevels);
      for (const [rawLvl, suf] of AIS2_TIER_ORDER) {
        if (!lvlSet.has(rawLvl)) continue;
        const vname = `models/${id}-${suf}`;
        if (have.has(vname)) continue;
        have.add(vname);
        const clone = { ...item, name: vname, defaultThinkingLevel: rawLvl.toUpperCase() };
        if (typeof clone.displayName === 'string' && clone.displayName) clone.displayName = `${clone.displayName} (${suf.toUpperCase()})`;
        out.push(clone);
      }
    }
    j.models = out;
    return JSON.stringify(j);
  }

  return bodyText;
}

export function rewriteAIS2TierRequest(P: string, body: Buffer, ct: string, parsedJson?: any): { upstreamPath: string; body: Buffer; baseModel?: string; effort?: string; requestedSingleId?: string } {
  const gm = /^(\/v1(?:beta)?\/models\/)([^/:]+)$/.exec(P);
  if (gm) {
    const rawId = decodeURIComponent(gm[2]);
    const parsed = parseAIS2ModelTier(rawId);
    if (parsed) {
      return { upstreamPath: gm[1] + encodeURIComponent(parsed.baseModel.replace(/^models\//i, '')), body, baseModel: parsed.baseModel, effort: parsed.apiEffort, requestedSingleId: rawId };
    }
    return { upstreamPath: P, body };
  }

  const bm = /^(\/v1beta\/models\/)([^/:]+)(:\w+)$/.exec(P);
  if (bm) {
    const rawId = decodeURIComponent(bm[2]);
    const parsed = parseAIS2ModelTier(rawId);
    let nextPath = P;
    let nextBody = body;
    if (parsed) {
      nextPath = bm[1] + encodeURIComponent(parsed.baseModel.replace(/^models\//i, '')) + bm[3];
      if (body.length && (!ct || ct.includes('json')) && !/:countTokens$/i.test(bm[3])) {
        try {
          const j = JSON.parse(body.toString('utf8'));
          if (j && typeof j === 'object' && !Array.isArray(j)) {
            j.generationConfig = j.generationConfig && typeof j.generationConfig === 'object' ? j.generationConfig : {};
            j.generationConfig.thinkingConfig = j.generationConfig.thinkingConfig && typeof j.generationConfig.thinkingConfig === 'object'
              ? j.generationConfig.thinkingConfig : {};
            j.generationConfig.thinkingConfig.thinkingLevel = parsed.apiEffort;
            nextBody = Buffer.from(JSON.stringify(j));
          }
        } catch {}
      }
      return { upstreamPath: nextPath, body: nextBody, baseModel: parsed.baseModel, effort: parsed.apiEffort };
    }
    return { upstreamPath: P, body };
  }

  if (!body.length || (ct && !ct.includes('json'))) return { upstreamPath: P, body };
  let j: any = parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) ? structuredClone(parsedJson) : null;
  if (!j) { try { j = JSON.parse(body.toString('utf8')); } catch { return { upstreamPath: P, body }; } }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { upstreamPath: P, body };

  let changed = false;
  if ('cookies' in j) { delete j.cookies; changed = true; }

  const rawModel = typeof j.model === 'string' ? j.model : '';
  const parsed = rawModel ? parseAIS2ModelTier(rawModel) : null;
  if (parsed) {
    j.model = parsed.baseModel;
    changed = true;
    const eff = parsed.apiEffort;
    if (P === '/v1/chat/completions') {
      j.reasoning_effort = eff;
      if (j.stream === true && (!j.stream_options || typeof j.stream_options !== 'object' || Array.isArray(j.stream_options) || j.stream_options.include_usage !== true)) {
        j.stream_options = { ...(j.stream_options && typeof j.stream_options === 'object' && !Array.isArray(j.stream_options) ? j.stream_options : {}), include_usage: true };
      }
      if (j.reasoning && typeof j.reasoning === 'object') j.reasoning.effort = eff;
      if (j.extra_body && typeof j.extra_body === 'object') {
        if ('reasoning_effort' in j.extra_body) j.extra_body.reasoning_effort = eff;
        if (j.extra_body.reasoning && typeof j.extra_body.reasoning === 'object') j.extra_body.reasoning.effort = eff;
        for (const c of [j.extra_body.thinking_config, j.extra_body.thinkingConfig, j.extra_body.google?.thinking_config]) {
          if (c && typeof c === 'object') {
            if ('thinking_level' in c || !('thinkingLevel' in c)) c.thinking_level = eff;
            if ('thinkingLevel' in c) c.thinkingLevel = eff;
          }
        }
      }
    } else if (P === '/v1/messages') {
      j.output_config = { ...(j.output_config && typeof j.output_config === 'object' ? j.output_config : {}), effort: eff };
      if (j.thinking?.type === 'disabled') delete j.thinking;
    } else if (P === '/v1/messages/count_tokens') {
      // count_tokens 仅改写模型名
    } else if (P === '/v1/responses') {
      j.reasoning = { ...(j.reasoning && typeof j.reasoning === 'object' ? j.reasoning : {}), effort: eff };
      if (Array.isArray(j.input)) {
        for (const it of j.input) {
          if (it && typeof it === 'object' && it.type === 'configuration_update' && it.reasoning && typeof it.reasoning === 'object') {
            it.reasoning.effort = eff;
          }
        }
      }
    }
    return {
      upstreamPath: P,
      body: Buffer.from(JSON.stringify(j)),
      baseModel: parsed.baseModel.replace(/^models\//i, ''),
      effort: eff,
    };
  }

  if (P === '/v1/chat/completions') {
    if (thinkingFix(j)) changed = true;
    if (j.stream === true && (!j.stream_options || typeof j.stream_options !== 'object' || Array.isArray(j.stream_options) || j.stream_options.include_usage !== true)) {
      j.stream_options = { ...(j.stream_options && typeof j.stream_options === 'object' && !Array.isArray(j.stream_options) ? j.stream_options : {}), include_usage: true };
      changed = true;
    }
  }
  const explicitEff = typeof j.reasoning_effort === 'string' ? j.reasoning_effort
    : typeof j.reasoning?.effort === 'string' ? j.reasoning.effort
    : typeof j.output_config?.effort === 'string' ? j.output_config.effort
    : typeof j.extra_body?.google?.thinking_config?.thinking_level === 'string' ? j.extra_body.google.thinking_config.thinking_level
    : undefined;
  return {
    upstreamPath: P,
    body: changed ? Buffer.from(JSON.stringify(j)) : body,
    effort: explicitEff ? explicitEff.toLowerCase().slice(0, 20) : undefined,
  };
}

const ais2DownUntil = new Map<string, number>();
const ais2RateLimitStreak = new Map<string, number>();
const ais2SwrrState = new Map<number, Map<string, number>>();
const markAIS2Down = (id: string, ms: number) => ais2DownUntil.set(id, now() + ms);
const isAIS2Down = (id: string) => (ais2DownUntil.get(id) || 0) > now();

/** 解析上游 Retry-After 响应头（秒数或 HTTP 日期），范围钳位至 10s~30m */
function parseRetryAfterMs(headerVal: string | string[] | undefined): number | null {
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const ms = Math.round(Number(s) * 1000);
    return Number.isFinite(ms) ? Math.min(1_800_000, Math.max(10_000, ms)) : null;
  }
  const at = Date.parse(s);
  if (Number.isFinite(at)) {
    const diff = at - now();
    if (diff > 0) return Math.min(1_800_000, Math.max(10_000, diff));
  }
  return null;
}

/** 遇到 429 限流/额度耗尽时记录退避冷却（单号优先模式下自动切至下一顺位号） */
function markAIS2RateLimited(id: string, retryAfterHeader?: string | string[]): void {
  const streak = Math.min(10, (ais2RateLimitStreak.get(id) || 0) + 1);
  ais2RateLimitStreak.set(id, streak);
  const parsed = parseRetryAfterMs(retryAfterHeader);
  const backoff = parsed ?? (streak === 1 ? 120_000 : streak === 2 ? 300_000 : 600_000);
  markAIS2Down(id, backoff);
}

/** 账号成功返回后清零 429 退避计数与短暂冷却状态 */
function clearAIS2Cooldown(id: string): void {
  ais2RateLimitStreak.delete(id);
  ais2DownUntil.delete(id);
}

function userAIS2Strategy(userId: number): AIS2Strategy {
  const u = one('SELECT ais2_strategy FROM users WHERE id = ?', userId);
  return normalizeAIS2Strategy(u?.ais2_strategy);
}

function getSwrrMap(userId: number): Map<string, number> {
  let m = ais2SwrrState.get(userId);
  if (!m) {
    m = new Map<string, number>();
    ais2SwrrState.set(userId, m);
  }
  return m;
}

function compareAIS2Priority(a: AllowedAcc, b: AllowedAcc): number {
  if (a.weight !== b.weight) return a.weight - b.weight;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id.localeCompare(b.id);
}

/**
 * 在同一健康分层内按优先级权重（0~100，数字越小越优先）与用户模式计算本次请求的账号尝试顺位：
 * - 始终先按权重从小到大分层：只有最高优先级组内全部不可用/冷却时，才会降级到下一优先级组；
 * - drain（单号优先）：严格按权重从小到大、同权按添加先后顺序集中消耗首位账号；
 * - round_robin（轮询）：在每个同优先级组内按游标均等轮询，再按优先级从小到大拼接兜底。
 */
export function pickAIS2OrderForBucket(
  list: AllowedAcc[],
  strategy: AIS2Strategy,
  rrCursorMap: Map<string, number>,
): AllowedAcc[] {
  const sorted = [...list].sort(compareAIS2Priority);
  if (sorted.length <= 1 || strategy === 'drain') return sorted;

  // 按相同 weight 分组（已按 weight ASC 排好序）
  const groups: AllowedAcc[][] = [];
  for (const a of sorted) {
    const prev = groups[groups.length - 1];
    if (prev && prev[0].weight === a.weight) prev.push(a);
    else groups.push([a]);
  }

  const out: AllowedAcc[] = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    if (g.length <= 1) {
      out.push(...g);
      continue;
    }
    const key = 'w:' + g[0].weight;
    const cur = rrCursorMap.get(key) ?? 0;
    const idx = cur % g.length;
    // 仅推进首位（最高优先级）组的轮询游标；低优先级兜底组按当前游标顺排，避免未真正使用却空转游标
    if (gi === 0) rrCursorMap.set(key, (cur + 1) >>> 0);
    out.push(...g.slice(idx), ...g.slice(0, idx));
  }
  if (rrCursorMap.size > 200) rrCursorMap.clear();
  return out;
}

/** 根据目标模型最低套餐需求与用户调度策略过滤并排序 AI Studio 2 候选账号 */
function orderAIS2Accounts(
  owners: Map<string, AllowedAcc>,
  reqTier: AIS2ModelRequirement,
  ctx: Ctx,
): { ordered: AllowedAcc[]; strategy: AIS2Strategy; ineligible: boolean } {
  const allAccs = [...owners.values()];
  const strategy = userAIS2Strategy(ctx.userId);
  if (!allAccs.length) return { ordered: [], strategy, ineligible: false };

  const matched: AllowedAcc[] = [];
  const unknown: AllowedAcc[] = [];
  for (const a of allAccs) {
    const verdict = ais2TierSatisfies(a.tier, reqTier);
    if (verdict === 'match') matched.push(a);
    else if (verdict === 'unknown') unknown.push(a);
  }
  if (!matched.length && !unknown.length) {
    return { ordered: [], strategy, ineligible: true };
  }

  const isHealthy = (a: AllowedAcc) => !isAIS2Down(a.id) && !isAIS2TierBlocked(a.id, reqTier);
  const swrr = getSwrrMap(ctx.userId);
  const bySoonestUnlock = (a: AllowedAcc, b: AllowedAcc) => {
    const ea = ais2DownUntil.get(a.id) || 0;
    const eb = ais2DownUntil.get(b.id) || 0;
    if (ea !== eb) return ea - eb;
    return compareAIS2Priority(a, b);
  };

  const matchedHealthy = pickAIS2OrderForBucket(matched.filter(isHealthy), strategy, swrr);
  const matchedCooling = matched.filter((a) => !isHealthy(a)).sort(bySoonestUnlock);
  const unknownHealthy = pickAIS2OrderForBucket(unknown.filter(isHealthy), strategy, swrr);
  const unknownCooling = unknown.filter((a) => !isHealthy(a)).sort(bySoonestUnlock);
  const ordered = [...matchedHealthy, ...unknownHealthy, ...matchedCooling, ...unknownCooling];

  return { ordered, strategy, ineligible: false };
}

function insufficientTierMessage(model: string, reqTier: AIS2ModelRequirement): string {
  const name = model || '该模型';
  if (reqTier === 'ultra') {
    return `模型 ${name} 需要 Google AI Ultra 账号，你在 AI Studio 池中暂无符合套餐等级的有效号（如刚升级订阅请先在页面刷新账号状态）`;
  }
  return `模型 ${name} 需要 Google AI Pro 或 Ultra 账号，你在 AI Studio 池中暂无符合套餐等级的有效号（当前仅有 FREE 号；如刚升级订阅请先在页面刷新账号状态）`;
}

async function goAIStudio2(req: IncomingMessage, res: ServerResponse, method: string, url: URL, body: Buffer, json: any, ctx: Ctx, refuse: (w: Why, code: string) => void) {
  const P = url.pathname;
  const list = method === 'GET' && (P === '/v1/models' || P.startsWith('/v1/models/') || P === '/v1beta/models' || P.startsWith('/v1beta/models/'));
  const count = method === 'POST' && (P === '/v1/messages/count_tokens' || /^\/v1beta\/models\/[^/]+:countTokens$/i.test(P));
  const gen = method === 'POST' && !count && (
    P === '/v1/chat/completions' ||
    P === '/v1/messages' ||
    P === '/v1/responses' ||
    P === '/v1/images/generations' ||
    P === '/v1/images/edits' ||
    /^\/v1beta\/models\/[^/]+:(generateContent|streamGenerateContent)$/i.test(P)
  );
  if (!list && !count && !gen) {
    return sendGatewayError(res, P, 404, 'unsupported_endpoint', 'AI Studio（新后端）不支持该接口路径');
  }
  if (!aistudio2On()) {
    if (gen) record(ctx, { status: 503, result: 'blocked', reason: 'AI Studio（新后端）池未开启' });
    return sendGatewayError(res, P, 503, 'aistudio_disabled', 'AI Studio（新后端）池未开启');
  }
  const { access, owners, hasValidDisabled } = aistudio2AllowFor(ctx.userId);
  if (access === 'none' || !owners.size) {
    const msg = hasValidDisabled ? ALL_DISABLED_2 : NOT_ELIGIBLE_2;
    if (gen) record(ctx, { status: 403, result: 'no_account', reason: msg });
    return sendGatewayError(res, P, 403, 'no_available_account', msg);
  }
  if (gen) {
    if (!ctx.model && P.startsWith('/v1/images/')) ctx.model = 'gemini-image';
    const w = userInputCap(ctx);
    if (w) return refuse(w, 'input_limit_exceeded');
  }

  const ct = String(req.headers['content-type'] || '');
  const rw = rewriteAIS2TierRequest(P, body, ct, json);
  body = rw.body;
  json = null;
  if (rw.baseModel) ctx.upstreamModel = rw.baseModel;
  if (rw.effort) ctx.effort = rw.effort;

  const sp = new URLSearchParams(url.search);
  sp.delete('key');
  const qs = sp.toString() ? '?' + sp.toString() : '';

  const baseHeaders = forwardHeaders(req.headers);
  for (const k of Object.keys(baseHeaders)) {
    if (AIS_DROP(k) || k === 'x-aistudio-account' || k.startsWith('x-aistudio-')) delete baseHeaders[k];
  }
  baseHeaders['authorization'] = 'Bearer ' + config.aistudio2Key;
  baseHeaders['x-api-key'] = config.aistudio2Key;
  baseHeaders['x-goog-api-key'] = config.aistudio2Key;
  if (body.length) baseHeaders['content-length'] = String(body.length);

  const t = new URL(config.aistudio2URL);
  const tls = t.protocol === 'https:';
  const reqBase = t.pathname.replace(/\/+$/, '') + rw.upstreamPath + qs;

  if (list) {
    const up = (tls ? https : http).request({ host: t.hostname, port: t.port || (tls ? 443 : 80), method, path: reqBase, headers: baseHeaders });
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    up.setTimeout(config.upstreamTimeoutMs || 300000, () => up.destroy(new Error('upstream_timeout')));
    up.on('error', () => { if (!res.headersSent) sendGatewayError(res, P, 502, 'upstream_error', 'AI Studio（新后端）不可达'); else res.destroy(); });
    up.on('response', (ur) => {
      const status = ur.statusCode || 502;
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk) && lk !== 'content-length' && !lk.startsWith('x-aistudio-')) out[k] = v;
      }
      const chunks: Buffer[] = [];
      ur.on('data', (c: Buffer) => chunks.push(c));
      ur.on('end', () => {
        let rawBuf = Buffer.concat(chunks);
        if (status === 200) {
          const text = rawBuf.toString('utf8');
          if (!rw.requestedSingleId && P === '/v1/models') {
            ingestAIS2ModelCatalog(text);
          }
          if (rw.requestedSingleId) {
            try {
              const mj = JSON.parse(text);
              if (mj && typeof mj === 'object') {
                if ('id' in mj) mj.id = rw.requestedSingleId;
                else if ('name' in mj) mj.name = 'models/' + rw.requestedSingleId.replace(/^models\//i, '');
                rawBuf = Buffer.from(JSON.stringify(mj));
              }
            } catch {}
          } else {
            const urow = one('SELECT ais2_slim, ais2_models FROM users WHERE id = ?', ctx.userId);
            const slim = (urow?.ais2_slim ?? 1) !== 0;
            let picks: string[] | null = null;
            if (urow?.ais2_models) { try { const arr = JSON.parse(String(urow.ais2_models)); if (Array.isArray(arr) && arr.length) picks = arr; } catch {} }
            const expanded = expandAIS2ModelList(text, picks ? false : slim);
            rawBuf = Buffer.from(filterAIS2ModelsByPick(expanded, picks));
          }
        }
        out['content-length'] = String(rawBuf.length);
        if (ctx.stream && !out['x-accel-buffering']) out['x-accel-buffering'] = 'no';
        res.writeHead(status, out);
        res.end(rawBuf);
      });
      ur.on('error', () => res.destroy());
    });
    up.end();
    return;
  }

  // 热身/复用上游模型权益目录（命中缓存 0ms 返回；首次最多等待 1.5s），再按目标模型过滤合格套餐账号
  await ensureAIS2ModelCatalog(1500);
  if (res.destroyed || res.writableEnded) return;

  const targetModel = ctx.upstreamModel || ctx.model || '';
  const modelReq = ais2RequiredTier(targetModel);
  const { ordered, ineligible } = orderAIS2Accounts(owners, modelReq, ctx);
  if (ineligible || !ordered.length) {
    const msg = insufficientTierMessage(targetModel, modelReq);
    if (gen) record(ctx, { status: 403, result: 'client', reason: msg });
    return sendGatewayError(res, P, 403, 'insufficient_tier', msg);
  }

  const MAX_REAL_FAILURES = 3;
  const MAX_RATE_LIMIT_SWITCHES = Math.min(ordered.length, 8);
  let finished = false;
  let clientClosed = false;
  let activeUp: http.ClientRequest | null = null;

  const finish = (status: number, result: string, cand: AllowedAcc | null, tok: Tok, reason?: string | null) => {
    if (finished) return;
    finished = true;
    if (gen) {
      record(ctx, {
        status,
        result,
        reason,
        x: { authId: cand ? cand.id : null, ownerId: cand ? cand.ownerId : null, tok },
      });
    }
  };

  let activeRefundVip: (() => void) | null = null;
  res.on('close', () => {
    if (!res.writableFinished) {
      clientClosed = true;
      if (!res.headersSent) activeRefundVip?.();
      activeUp?.destroy();
      finish(499, 'client', null, emptyTok(), '客户端断开');
    }
  });

  const tryAttempt = (cursor: number, realFailures: number, rateLimitSwitches = 0) => {
    if (finished || clientClosed) return;
    const cand = ordered[cursor];
    const usesVip = gen && isVipAccount(cand.email);
    let vipCharged = false;
    const refundVip = () => {
      if (vipCharged) {
        vipCharged = false;
        run('UPDATE users SET vip_quota = COALESCE(vip_quota, 0) + 1 WHERE id = ?', ctx.userId);
      }
    };
    activeRefundVip = refundVip;
    if (usesVip) {
      const r = run('UPDATE users SET vip_quota = vip_quota - 1 WHERE id = ? AND COALESCE(vip_quota, 0) > 0', ctx.userId);
      if (!r.changes) {
        if (cursor + 1 < ordered.length) { tryAttempt(cursor + 1, realFailures, rateLimitSwitches); return; }
        refuse({ status: 402, result: 'quota', message: 'VIP 节点次数已用完，请前往游乐场用 20 🦴 兑换，或在 AI Studio 切换普通节点' }, 'vip_quota_empty');
        return;
      }
      vipCharged = true;
    }
    const headers = { ...baseHeaders, 'x-aistudio-account': cand.email };
    const up = (tls ? https : http).request({
      host: t.hostname,
      port: t.port || (tls ? 443 : 80),
      method,
      path: reqBase,
      headers,
    });
    activeUp = up;
    up.setTimeout(config.upstreamTimeoutMs, () => {
      up.destroy(new Error('upstream_timeout'));
    });

    up.on('error', () => {
      refundVip();
      if (finished || activeUp !== up) return;
      if (!res.headersSent) sendGatewayError(res, P, 502, 'upstream_error', 'AI Studio（新后端）不可达');
      else res.destroy();
      finish(502, 'upstream', cand, emptyTok(), 'AI Studio（新后端）不可达');
    });

    up.on('response', (ur) => {
      let sn: ReturnType<typeof usageSniffer> | null = null;
      const status = ur.statusCode || 502;
      ur.on('error', () => {
        if (!(status < 300 && res.headersSent)) refundVip();
        if (activeUp !== up || finished) return;
        res.destroy();
        finish(502, 'upstream', cand, sn ? sn.done() : emptyTok(), 'AI Studio（新后端）连接中断');
      });
      if (finished || clientClosed || activeUp !== up) {
        refundVip();
        ur.destroy();
        return;
      }
      const tHead = now() - ctx.start;

      // 对 403 先读完小体量响应，精准区分“套餐权益不足”与“账号登录态失效/受限”
      if (status === 403 && !res.headersSent) {
        const errChunks: Buffer[] = [];
        let errSize = 0;
        ur.on('data', (c: Buffer) => {
          if (errSize < 65536) { errChunks.push(c); errSize += c.length; }
        });
        ur.on('end', () => {
          if (finished || clientClosed || activeUp !== up) return;
          const errRaw = Buffer.concat(errChunks);
          const errText = errRaw.toString('utf8');
          const isEntitlement = isAIS2EntitlementError(errText);
          if (isEntitlement) {
            // 仅隔离该号在付费权益维度，绝不误判为登录态失效也不影响免费模型调用，并异步轻量同步后端最新 tier
            markAIS2TierBlocked(cand.id, modelReq, 300_000);
            void syncAIS2Tiers().catch(() => {});
            if (cursor + 1 < ordered.length && !clientClosed && !res.headersSent) {
              refundVip();
              tryAttempt(cursor + 1, realFailures, rateLimitSwitches);
              return;
            }
          } else {
            if (gen) {
              markAIS2Down(cand.id, 60000);
              notifyAuthSuspect(cand.id);
            }
            if (realFailures + 1 < MAX_REAL_FAILURES && cursor + 1 < ordered.length && !clientClosed && !res.headersSent) {
              refundVip();
              tryAttempt(cursor + 1, realFailures + 1, rateLimitSwitches);
              return;
            }
          }

          refundVip();
          ctx.ttfb ??= tHead;
          const out: Record<string, string | string[]> = {};
          for (const [k, v] of Object.entries(ur.headers)) {
            const lk = k.toLowerCase();
            if (v !== undefined && !RESP_DROP.has(lk) && lk !== 'content-length' && !lk.startsWith('x-relay-') && !lk.startsWith('x-aistudio-')) out[k] = v;
          }
          out['content-length'] = String(errRaw.length);
          res.writeHead(status, out);
          res.end(errRaw);
          finish(
            status,
            'client',
            cand,
            emptyTok(),
            `AI Studio（新后端）返回 ${status}：${errMessage(errText)}`,
          );
        });
        return;
      }

      const retryable = status === 429 || status === 401 || status === 500 || status === 502 || status === 503 || status === 504;

      if (gen && status === 401) {
        markAIS2Down(cand.id, 60000);
        notifyAuthSuspect(cand.id);
      } else if (gen && status === 429) {
        markAIS2RateLimited(cand.id, ur.headers['retry-after']);
      } else if (gen && status >= 500) {
        markAIS2Down(cand.id, 20000);
      }

      const canRetry = status === 429
        ? rateLimitSwitches + 1 < MAX_RATE_LIMIT_SWITCHES
        : realFailures + 1 < MAX_REAL_FAILURES;
      if (retryable && canRetry && cursor + 1 < ordered.length && !clientClosed && !res.headersSent) {
        refundVip();
        ur.resume();
        tryAttempt(cursor + 1, status === 429 ? realFailures : realFailures + 1, status === 429 ? rateLimitSwitches + 1 : rateLimitSwitches);
        return;
      }

      if (gen && status < 300) {
        clearAIS2Cooldown(cand.id);
      }

      sn = usageSniffer();
      const errBuf: Buffer[] = [];
      let errSize = 0;
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk) && !lk.startsWith('x-relay-') && !lk.startsWith('x-aistudio-')) out[k] = v;
      }
      res.writeHead(status, out);
      ur.once('data', () => { ctx.ttfb ??= now() - ctx.start; if (status < 300) vipCharged = false; });
      body = Buffer.alloc(0);
      ur.on('data', (c: Buffer) => {
        if (status < 300) sn!.feed(c);
        else if (errSize < 65536) { errBuf.push(c); errSize += c.length; }
      });
      ur.pipe(res);
      ur.on('end', () => {
        ctx.ttfb ??= tHead;
        if (status < 300) { vipCharged = false; return finish(status, 'ok', cand, sn!.done()); }
        refundVip();
        finish(
          status,
          status === 429 ? 'quota' : status < 500 ? 'client' : 'upstream',
          cand,
          sn!.done(),
          `AI Studio（新后端）返回 ${status}：${errMessage(Buffer.concat(errBuf).toString('utf8'))}`,
        );
      });
    });

    up.end(body);
  };

  tryAttempt(0, 0);
}

export function filterAIS2ModelsByPick(bodyText: string, picks: string[] | null | undefined): string {
  if (!picks || !picks.length) return bodyText;
  const allow = new Set(picks.map((x) => x.replace(/^models\//i, '')));
  try {
    const j = JSON.parse(bodyText);
    if (Array.isArray(j?.data)) {
      j.data = j.data.filter((m: any) => allow.has(String(m?.id || '').replace(/^models\//i, '')));
      if ('first_id' in j) j.first_id = j.data?.[0]?.id ?? null;
      if ('last_id' in j) j.last_id = j.data?.length ? j.data[j.data.length - 1].id : null;
      return JSON.stringify(j);
    }
    if (Array.isArray(j?.models)) {
      j.models = j.models.filter((m: any) => allow.has(String(m?.name || '').replace(/^models\//i, '')));
      return JSON.stringify(j);
    }
  } catch {}
  return bodyText;
}

export async function fetchAIS2ModelIds(): Promise<string[]> {
  if (!aistudio2On()) return [];
  const r = await fetch(config.aistudio2URL.replace(/\/+$/, '') + '/v1/models', {
    headers: { Authorization: 'Bearer ' + config.aistudio2Key, 'x-api-key': config.aistudio2Key },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('上游模型列表不可达');
  const rawText = await r.text();
  ingestAIS2ModelCatalog(rawText);
  const expanded = expandAIS2ModelList(rawText, false);
  const j = JSON.parse(expanded);
  const arr = Array.isArray(j?.data) ? j.data : [];
  return arr.map((m: any) => String(m?.id || '')).filter(Boolean);
}

// ============================================================================
// Vertex AI（赠金 V）池：复用本机 CPA v8，每用户独立 prefix（xgf-vtx-u<uid>）物理防串号
// ============================================================================

/** 校验并清洗客户端传入的 Vertex 模型名：禁止跨租户前缀注入与路径穿越 */
export function sanitizeVertexModel(rawModel: string, userPrefix: string): { cleanModel: string; prefixedModel: string } {
  let m = String(rawModel || '').trim();
  if (/^models\//i.test(m)) m = m.slice(7);
  const ownSlash = userPrefix + '/';
  if (m.startsWith(ownSlash)) m = m.slice(ownSlash.length);
  if (!m || m.length > 120 || m.includes('/') || m.includes('\\') || m.includes('..') || /[\s\r\n\0]/.test(m)) {
    throw new HttpError(400, 'invalid_model', '模型名称格式无效或包含禁止的前缀字符');
  }
  return { cleanModel: m, prefixedModel: `${userPrefix}/${m}` };
}

/** 重写 Vertex 请求路径与 JSON 请求体中的 model 字段，强制冠以当前用户的独占前缀 */
export function rewriteVertexRequest(
  P: string,
  body: Buffer,
  ct: string | undefined,
  parsedJson: any,
  userPrefix: string,
): { upstreamPath: string; body: Buffer; cleanModel: string } {
  let upstreamPath = P;
  let cleanModel = '';

  const pm = /^(\/v1(?:beta)?\/models\/)(.+?)(:[A-Za-z0-9_]+)?$/.exec(P);
  if (pm) {
    const rawSeg = decodeURIComponent(pm[2]);
    const { cleanModel: cm, prefixedModel } = sanitizeVertexModel(rawSeg, userPrefix);
    cleanModel = cm;
    const action = pm[3] || '';
    upstreamPath = `${pm[1]}${encodeURIComponent(userPrefix)}/${encodeURIComponent(cm)}${action}`;
    // 同步清理 body 里冗余 model 字段
    if (body.length && (!ct || ct.includes('json'))) {
      const j = parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) ? structuredClone(parsedJson) : null;
      if (j && typeof j.model === 'string' && j.model.trim()) {
        j.model = prefixedModel;
        return { upstreamPath, body: Buffer.from(JSON.stringify(j)), cleanModel };
      }
    }
    return { upstreamPath, body, cleanModel };
  }

  if (body.length && (!ct || ct.includes('json'))) {
    let j: any = parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) ? structuredClone(parsedJson) : null;
    if (!j) {
      try { j = JSON.parse(body.toString('utf8')); } catch {}
    }
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      if (typeof j.model === 'string' && j.model.trim()) {
        const { cleanModel: cm, prefixedModel } = sanitizeVertexModel(j.model, userPrefix);
        cleanModel = cm;
        j.model = prefixedModel;
      } else {
        throw new HttpError(400, 'invalid_model', '请求体缺少 model 字段');
      }
      if (P === '/v1/chat/completions' && j.stream === true && (!j.stream_options || typeof j.stream_options !== 'object' || Array.isArray(j.stream_options) || j.stream_options.include_usage !== true)) {
        j.stream_options = {
          ...(j.stream_options && typeof j.stream_options === 'object' && !Array.isArray(j.stream_options) ? j.stream_options : {}),
          include_usage: true,
        };
      }
      return { upstreamPath, body: Buffer.from(JSON.stringify(j)), cleanModel };
    }
  }
  return { upstreamPath, body, cleanModel };
}

/** 过滤 CPA /v1/models 与 /v1beta/models 响应：仅返回当前用户前缀下的模型并剥去前缀 */
export function filterVertexModelList(bodyText: string, userPrefix: string, singleId?: string): { status: number; body: string } {
  const slash = userPrefix + '/';
  try {
    const j = JSON.parse(bodyText);
    if (Array.isArray(j?.data)) {
      const filtered = j.data
        .filter((m: any) => typeof m?.id === 'string' && m.id.startsWith(slash))
        .map((m: any) => {
          const cleanId = String(m.id).slice(slash.length);
          const next = { ...m, id: cleanId };
          if (typeof next.name === 'string' && next.name.startsWith(slash)) next.name = next.name.slice(slash.length);
          return next;
        });
      if (singleId) {
        const hit = filtered.find((m: any) => m.id === singleId);
        if (!hit) return { status: 404, body: JSON.stringify({ error: { message: `Model ${singleId} not found`, type: 'not_found' } }) };
        return { status: 200, body: JSON.stringify(hit) };
      }
      const out = { ...j, data: filtered };
      if ('first_id' in out) out.first_id = filtered[0]?.id ?? null;
      if ('last_id' in out) out.last_id = filtered.length ? filtered[filtered.length - 1].id : null;
      return { status: 200, body: JSON.stringify(out) };
    }
    if (Array.isArray(j?.models)) {
      const filtered = j.models
        .filter((m: any) => {
          const raw = String(m?.name || '').replace(/^models\//i, '');
          return raw.startsWith(slash);
        })
        .map((m: any) => {
          const cleanId = String(m.name || '').replace(/^models\//i, '').slice(slash.length);
          const next = { ...m, name: 'models/' + cleanId };
          if (typeof next.displayName === 'string' && next.displayName.startsWith(slash)) {
            next.displayName = next.displayName.slice(slash.length);
          }
          return next;
        });
      if (singleId) {
        const hit = filtered.find((m: any) => String(m.name || '').replace(/^models\//i, '') === singleId);
        if (!hit) return { status: 404, body: JSON.stringify({ error: { code: 404, message: `Model ${singleId} not found`, status: 'NOT_FOUND' } }) };
        return { status: 200, body: JSON.stringify(hit) };
      }
      return { status: 200, body: JSON.stringify({ ...j, models: filtered }) };
    }
  } catch {}
  return { status: 200, body: bodyText };
}

/** 跨 chunk 安全的流式/非流式响应前缀剥离器（避免将内部 xgf-vtx-u<id>/ 泄漏给客户端） */
export function createPrefixStripper(userPrefix: string) {
  const needle = userPrefix + '/';
  const keep = Math.max(0, needle.length - 1);
  const dec = new StringDecoder('utf8');
  let carry = '';
  return {
    push(chunk: Buffer): Buffer {
      const s = carry + dec.write(chunk);
      if (s.length <= keep) {
        carry = s;
        return Buffer.alloc(0);
      }
      const cleaned = s.split(needle).join('');
      if (cleaned.length <= keep) {
        carry = cleaned;
        return Buffer.alloc(0);
      }
      const cut = cleaned.length - keep;
      carry = cleaned.slice(cut);
      return Buffer.from(cleaned.slice(0, cut), 'utf8');
    },
    flush(): Buffer {
      const tail = carry + dec.end();
      carry = '';
      if (!tail) return Buffer.alloc(0);
      return Buffer.from(tail.split(needle).join(''), 'utf8');
    },
  };
}

function goVertex(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  body: Buffer,
  json: any,
  ctx: Ctx,
  refuse: (w: Why, code: string) => void,
) {
  const P = url.pathname;
  const listAll = method === 'GET' && (P === '/v1/models' || P === '/v1beta/models');
  const singleMatch = method === 'GET' ? /^(\/v1(?:beta)?\/models)\/([^/:]+)$/.exec(P) : null;
  const isList = listAll || !!singleMatch;
  const isCount = method === 'POST' && (
    P === '/v1/messages/count_tokens' ||
    /^\/v1(?:beta)?\/models\/.+:countTokens$/i.test(P)
  );
  const isGen = method === 'POST' && !isCount && (
    P === '/v1/chat/completions' ||
    P === '/v1/messages' ||
    P === '/v1/responses' ||
    P === '/v1/images/generations' ||
    P === '/v1/images/edits' ||
    /^\/v1(?:beta)?\/models\/.+:(generateContent|streamGenerateContent)$/i.test(P)
  );

  if (!isList && !isCount && !isGen) {
    return sendGatewayError(res, P, 404, 'unsupported_endpoint', 'Vertex AI 池不支持该接口路径');
  }
  if (!vertex.vertexOn()) {
    if (isGen) record(ctx, { status: 503, result: 'blocked', reason: 'Vertex AI 池未开启' });
    return sendGatewayError(res, P, 503, 'vertex_disabled', 'Vertex AI 池未开启');
  }

  const enabledRows = vertex.enabledUserVertexRows(ctx.userId);
  if (!enabledRows.length) {
    if (isGen) record(ctx, { status: 403, result: 'no_account', reason: vertex.NOT_ELIGIBLE_VERTEX });
    return sendGatewayError(res, P, 403, 'no_available_account', vertex.NOT_ELIGIBLE_VERTEX);
  }

  const userPrefix = vertex.userVertexPrefix(ctx.userId);
  const cpaCfg = vertex.vertexCpaConfig();
  const target = new URL(cpaCfg.url);
  const tls = target.protocol === 'https:';

  const sp = new URLSearchParams(url.search);
  sp.delete('key');
  const qs = sp.toString() ? '?' + sp.toString() : '';

  const baseHeaders = forwardHeaders(req.headers);
  baseHeaders['authorization'] = 'Bearer ' + cpaCfg.apiKey;
  baseHeaders['x-api-key'] = cpaCfg.apiKey;
  baseHeaders['x-goog-api-key'] = cpaCfg.apiKey;

  if (isList) {
    let singleId: string | undefined;
    let listPath = P;
    if (singleMatch) {
      try {
        singleId = sanitizeVertexModel(decodeURIComponent(singleMatch[2]), userPrefix).cleanModel;
      } catch (e) {
        return sendGatewayError(res, P, 400, 'invalid_model', (e as Error).message);
      }
      listPath = singleMatch[1];
    }
    const up = (tls ? https : http).request({
      host: target.hostname,
      port: target.port || (tls ? 443 : 80),
      method: 'GET',
      path: target.pathname.replace(/\/+$/, '') + listPath + qs,
      headers: baseHeaders,
    });
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    up.setTimeout(30000, () => up.destroy(new Error('upstream_timeout')));
    up.on('error', () => {
      if (!res.headersSent) sendGatewayError(res, P, 502, 'upstream_error', 'Vertex 后端不可达');
      else res.destroy();
    });
    up.on('response', (ur) => {
      const status = ur.statusCode || 502;
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ur.headers)) {
        const lk = k.toLowerCase();
        if (v !== undefined && !RESP_DROP.has(lk) && lk !== 'content-length') out[k] = v;
      }
      const chunks: Buffer[] = [];
      ur.on('data', (c: Buffer) => chunks.push(c));
      ur.on('end', () => {
        const rawText = Buffer.concat(chunks).toString('utf8');
        let finalStatus = status;
        let finalBuf = Buffer.from(rawText, 'utf8');
        if (status === 200) {
          const filtered = filterVertexModelList(rawText, userPrefix, singleId);
          finalStatus = filtered.status;
          finalBuf = Buffer.from(filtered.body, 'utf8');
        }
        out['content-length'] = String(finalBuf.length);
        res.writeHead(finalStatus, out);
        res.end(finalBuf);
      });
      ur.on('error', () => res.destroy());
    });
    up.end();
    return;
  }

  if (isGen) {
    const w = userInputCap(ctx);
    if (w) return refuse(w, 'input_limit_exceeded');
    const bw = vertex.checkUserVertexBudget(ctx.userId);
    if (bw) return refuse({ status: bw.status, result: bw.result, message: bw.message, retryAfter: bw.retryAfter }, bw.code);
  }

  let rw: { upstreamPath: string; body: Buffer; cleanModel: string };
  try {
    rw = rewriteVertexRequest(P, body, String(req.headers['content-type'] || ''), json, userPrefix);
  } catch (e) {
    const msg = (e as Error)?.message || '模型名无效';
    if (isGen) record(ctx, { status: 400, result: 'client', reason: msg });
    return sendGatewayError(res, P, 400, 'invalid_model', msg);
  }

  if (rw.cleanModel) {
    ctx.model = rw.cleanModel;
    ctx.upstreamModel = rw.cleanModel;
  }
  const sendBody = rw.body;
  if (sendBody.length) baseHeaders['content-length'] = String(sendBody.length);

  // 若用户的启用 Vertex 凭证绑定了 VIP 节点，按次扣减 VIP 次数（失败退回）
  const usesVip = isGen && isVipVertexUser(ctx.userId);
  let vipCharged = false;
  const refundVip = () => {
    if (vipCharged) {
      vipCharged = false;
      run('UPDATE users SET vip_quota = COALESCE(vip_quota, 0) + 1 WHERE id = ?', ctx.userId);
    }
  };
  if (usesVip) {
    const r = run('UPDATE users SET vip_quota = vip_quota - 1 WHERE id = ? AND COALESCE(vip_quota, 0) > 0', ctx.userId);
    if (!r.changes) {
      return refuse({ status: 402, result: 'quota', message: 'VIP 节点次数已用完，请前往游乐场用 20 🦴 兑换，或在 Vertex AI 页面切换普通节点' }, 'vip_quota_empty');
    }
    vipCharged = true;
  }

  const singleAuthId = enabledRows.length === 1 ? String(enabledRows[0].auth_id) : null;
  let finished = false;
  const finish = (status: number, result: string, tok: Tok, reason?: string | null) => {
    if (finished) return;
    finished = true;
    if (isGen) {
      record(ctx, {
        status,
        result,
        reason,
        x: { authId: singleAuthId, ownerId: ctx.userId, tok },
      });
    }
  };

  const up = (tls ? https : http).request({
    host: target.hostname,
    port: target.port || (tls ? 443 : 80),
    method,
    path: target.pathname.replace(/\/+$/, '') + rw.upstreamPath + qs,
    headers: baseHeaders,
  });

  res.on('close', () => {
    if (!res.writableFinished) {
      if (!res.headersSent) refundVip();
      up.destroy();
      finish(499, 'client', { in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0 }, '客户端断开');
    }
  });

  up.setTimeout(config.upstreamTimeoutMs, () => up.destroy(new Error('upstream_timeout')));
  up.on('error', () => {
    refundVip();
    if (!res.headersSent) sendGatewayError(res, P, 502, 'upstream_error', 'Vertex 后端不可达');
    else res.destroy();
    finish(502, 'upstream', { in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0 }, 'Vertex 后端不可达');
  });

  up.on('response', (ur) => {
    const status = ur.statusCode || 502;
    const tHead = now() - ctx.start;
    const sn = usageSniffer();
    const stripper = createPrefixStripper(userPrefix);
    const errBuf: Buffer[] = [];
    let errSize = 0;

    const out: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(ur.headers)) {
      const lk = k.toLowerCase();
      if (v !== undefined && !RESP_DROP.has(lk) && lk !== 'content-length') out[k] = v;
    }
    if (ctx.stream && !out['x-accel-buffering']) out['x-accel-buffering'] = 'no';
    res.writeHead(status, out);

    ur.on('data', (c: Buffer) => {
      if (ctx.ttfb == null) {
        ctx.ttfb = now() - ctx.start;
        if (status < 300) vipCharged = false;
      }
      if (status < 300) sn.feed(c);
      else if (errSize < 65536) { errBuf.push(c); errSize += c.length; }
      const cleaned = stripper.push(c);
      if (cleaned.length && !res.destroyed) res.write(cleaned);
    });
    ur.on('end', () => {
      const tail = stripper.flush();
      if (tail.length && !res.destroyed) res.write(tail);
      if (!res.writableEnded) res.end();
      ctx.ttfb ??= tHead;
      if (status < 300) {
        vipCharged = false;
        return finish(status, 'ok', sn.done());
      }
      refundVip();
      finish(
        status,
        status === 429 ? 'quota' : status < 500 ? 'client' : 'upstream',
        sn.done(),
        `Vertex AI 返回 ${status}：${errMessage(Buffer.concat(errBuf).toString('utf8'))}`,
      );
    });
    ur.on('error', () => {
      if (!(status < 300 && res.headersSent)) refundVip();
      res.destroy();
      finish(502, 'upstream', sn.done(), 'Vertex 后端连接中断');
    });
  });

  up.end(sendBody);
}
