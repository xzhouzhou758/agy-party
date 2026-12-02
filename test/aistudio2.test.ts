// AI Studio 2（Mag1cFall/AIStudio2API）号池管理、单用户隔离转发、多协议 Token 嗅探与思考档位改写集成测试
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

const AIS2_KEY = 'ais2-proxy-key', AIS2_PASS = 'ais2-admin-pass';

function startMockAIS2() {
  const st = {
    running: false,
    logins: 0,
    token: 'tok-1',
    accounts: new Map<string, { id: string; state: string; benefit_tier: string; enabled: boolean; message?: string }>(),
    tasks: new Map<string, any>(),
    seenGen: [] as Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: string }>,
    failNextFor: new Map<string, number>(),
    importFail: new Map<string, string>(),
    importedState: new Map<string, string>(),
    refreshState: new Map<string, string>(),
    refreshMessage: new Map<string, string>(),
    refreshHttpFail: new Map<string, { status: number; message: string }>(),
    deletedEmails: [] as string[],
  };

  let seq = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const P = url.pathname;
    const M = (req.method || 'GET').toUpperCase();
    const send = (code: number, obj: unknown, extraHeaders: Record<string, string> = {}) => {
      const b = obj === null ? '' : JSON.stringify(obj);
      res.writeHead(code, { 'Content-Type': 'application/json', ...extraHeaders });
      res.end(b);
    };

    if (P.startsWith('/api/')) {
      if (P === '/api/auth/login' && M === 'POST') {
        const j = JSON.parse(raw || '{}');
        if (j.username !== 'admin' || j.password !== AIS2_PASS) return send(401, { error: { message: 'bad credentials' } });
        st.logins++;
        st.token = 'tok-' + st.logins;
        return send(200, { authenticated: true, username: 'admin' }, { 'Set-Cookie': `aistudio_admin=${st.token}; Path=/api; HttpOnly` });
      }
      const ck = String(req.headers.cookie || '');
      if (!ck.includes(`aistudio_admin=${st.token}`)) {
        return send(401, { error: { code: 'admin_auth_required', message: '需要管理员登录' } });
      }
      if (P === '/api/status' && M === 'GET') {
        return send(200, { state: st.running ? 'running' : 'stopped', running: st.running, ready: st.running, accounts: { total: st.accounts.size } });
      }
      if (P === '/api/control/start' && M === 'POST') {
        st.running = true;
        return send(200, { running: true });
      }
      if (P === '/api/accounts' && M === 'GET') {
        return send(200, { accounts: [...st.accounts.values()] });
      }
      if (P === '/api/accounts/import/cookies/discover' && M === 'POST') {
        const j = JSON.parse(raw || '{}');
        const c = String(j.cookies || '');
        const m = /SAPISID=([a-zA-Z0-9._@-]+)/.exec(c);
        if (!m) return send(400, { error: { message: '缺少 SAPISID Cookie' } });
        const tag = m[1];
        if (tag === 'signedout') return send(200, { accounts: [{ email: 'out@gmail.com', auth_user: 0, signed_out: true, restricted: false, device_bound: false }] });
        if (tag === 'restricted') return send(200, { accounts: [{ email: 'ban@gmail.com', auth_user: 0, signed_out: false, restricted: true, device_bound: false }] });
        const email = tag.includes('@') ? tag.toLowerCase() : `${tag.toLowerCase()}@example.invalid`;
        return send(200, { accounts: [{ email, auth_user: 0, imported: st.accounts.has(email), signed_out: false, restricted: false, device_bound: tag.startsWith('db_') }] });
      }
      if (P === '/api/accounts/import/cookies' && M === 'POST') {
        const j = JSON.parse(raw || '{}');
        const item = j.items?.[0];
        const email = String(item?.email || '').toLowerCase();
        const tid = 'task-' + (++seq);
        const failErr = st.importFail.get(email);
        const task: any = { id: tid, kind: 'cookie', state: 'running', items: [{ label: email, state: 'running' }] };
        st.tasks.set(tid, task);
        setTimeout(() => {
          if (failErr) {
            task.state = 'failed';
            task.items = [{ label: email, state: 'failed', error: failErr }];
          } else {
            st.accounts.set(email, { id: email, state: st.importedState.get(email) ?? 'ready', benefit_tier: 'pro', enabled: true });
            task.state = 'done';
            task.items = [{ label: email, state: 'done' }];
          }
        }, 40);
        return send(202, { task });
      }
      if (P === '/api/accounts/tasks' && M === 'GET') {
        return send(200, { tasks: [...st.tasks.values()] });
      }
      if (P.startsWith('/api/accounts/tasks/') && M === 'DELETE') {
        const tid = decodeURIComponent(P.slice('/api/accounts/tasks/'.length));
        st.tasks.delete(tid);
        res.writeHead(204).end();
        return;
      }
      if (P.startsWith('/api/accounts/') && P.endsWith('/refresh') && M === 'POST') {
        const email = decodeURIComponent(P.slice('/api/accounts/'.length, -'/refresh'.length)).toLowerCase();
        const acc = st.accounts.get(email);
        if (!acc) return send(404, { error: { message: 'not found' } });
        const hf = st.refreshHttpFail.get(email);
        if (hf) return send(hf.status, { error: { message: hf.message } });
        const next = st.refreshState.get(email);
        if (next) acc.state = next;
        const msg = st.refreshMessage.get(email);
        if (msg !== undefined) acc.message = msg;
        return send(200, { account: acc, tier: acc.benefit_tier });
      }
      if (P.startsWith('/api/accounts/') && M === 'DELETE') {
        const email = decodeURIComponent(P.slice('/api/accounts/'.length)).toLowerCase();
        st.deletedEmails.push(email);
        st.accounts.delete(email);
        res.writeHead(204).end();
        return;
      }
    }

    const auth = String(req.headers.authorization || '');
    if (auth !== 'Bearer ' + AIS2_KEY) return send(401, { error: { message: 'bad api key' } });
    st.seenGen.push({ method: M, url: url.pathname + url.search, headers: req.headers, body: raw });

    if (M === 'GET' && P === '/v1/models') {
      return send(200, {
        object: 'list',
        data: [
          { id: 'gemini-4-hydrogen', object: 'model', name: 'Gemini 4 Hydrogen', default_thinking_level: 'high', thinking_levels: ['low', 'medium', 'high', 'extra_high'] },
          { id: 'gemini-4-argon', object: 'model', name: 'Gemini 4 Argon', default_thinking_level: 'medium', thinking_levels: ['low', 'medium', 'high'] },
          { id: 'gemini-3.8-flash', object: 'model', name: 'Gemini 3.8 Flash', default_thinking_level: 'medium', thinking_levels: ['low', 'medium', 'high'] },
          { id: 'gemini-2.5-pro', object: 'model', name: 'Gemini 2.5 Pro' },
          { id: 'gemini-4-argon-search', object: 'model', name: 'Gemini 4 Argon (Search)' },
          { id: 'gemini-4-hydrogen-build', object: 'model', name: 'Gemini 4 Hydrogen (Build)' },
          { id: 'gemini-3.8-flash-tts', object: 'model', name: 'Gemini 3.8 Flash TTS' },
          { id: 'lyria-3.5', object: 'model', name: 'Lyria 3.5' },
        ],
      });
    }
    if (M === 'GET' && P === '/v1beta/models') {
      return send(200, {
        models: [
          { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', defaultThinkingLevel: 'HIGH', thinkingLevels: ['LOW', 'MEDIUM', 'HIGH', 'EXTRA_HIGH'] },
          { name: 'models/gemini-4-argon', displayName: 'Gemini 4 Argon', defaultThinkingLevel: 'MEDIUM', thinkingLevels: ['LOW', 'MEDIUM', 'HIGH'] },
          { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', defaultThinkingLevel: 'MEDIUM', thinkingLevels: ['LOW', 'MEDIUM', 'HIGH'] },
        ],
      });
    }
    if (M === 'GET' && P.startsWith('/v1/models/')) {
      const mid = decodeURIComponent(P.slice('/v1/models/'.length));
      if (!['gemini-4-hydrogen', 'gemini-4-argon', 'gemini-3.8-flash', 'gemini-2.5-pro'].includes(mid)) {
        return send(404, { error: { message: 'model not found: ' + mid } });
      }
      return send(200, { id: mid, object: 'model' });
    }

    const pinned = String(req.headers['x-aistudio-account'] || '').toLowerCase();
    if (!pinned || !st.accounts.has(pinned)) return send(503, { error: { message: 'account unavailable: ' + pinned } });
    const failStatus = st.failNextFor.get(pinned);
    if (failStatus) {
      st.failNextFor.delete(pinned);
      return send(failStatus, { error: { message: 'simulated failure ' + failStatus } });
    }

    if (P === '/v1/messages') {
      return send(200, { id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'claude-via-' + pinned }], usage: { input_tokens: 11, output_tokens: 7 } }, { 'X-AIStudio-Internal': 'secret' });
    }
    if (P === '/v1/responses') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { id: 'resp_1', usage: { input_tokens: 13, output_tokens: 9 } } })}\n\n`);
      return;
    }
    if (P === '/v1/images/generations') {
      return send(200, { created: 1, data: [{ b64_json: 'AAAA' }], usage: { input_tokens: 4, output_tokens: 20 } });
    }
    if (P.startsWith('/v1beta/models/')) {
      return send(200, { candidates: [{ content: { parts: [{ text: 'gemini-native-' + pinned }] } }], usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 4 } });
    }
    return send(200, {
      id: 'chat_1', object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: 'ais2-from-' + pinned } }],
      usage: { prompt_tokens: 8, completion_tokens: 5 },
    });
  });

  return { server, st };
}

const ais2 = startMockAIS2();
let mockAgm: MockAGMHandle;
let portal: ChildProcess;
let base = '';
let dataDir = '';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Client {
  cookie = '';
  async req(method: string, path: string, body?: any) {
    const headers: Record<string, string> = { 'X-Portal-CSRF': '1' };
    if (this.cookie) headers.cookie = this.cookie;
    let b: any;
    if (body !== undefined) { b = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const r = await fetch(base + path, { method, headers, body: b });
    for (const c of r.headers.getSetCookie()) if (c.startsWith('agy_sid=')) this.cookie = c.split(';')[0];
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch {}
    return { status: r.status, data };
  }
  async login(id: string, name: string, admin = false) {
    assert.equal((await this.req('POST', '/api/dev-login', { discordId: id, name, admin })).status, 200);
    return this;
  }
}

const cookieFor = (sapisid: string, wrap = false) => {
  const c = `SID=sid-${sapisid}; HSID=h; SSID=s; APISID=a; SAPISID=${sapisid}; __Secure-1PSID=p1; __Secure-3PSID=p3`;
  return wrap ? JSON.stringify({ cookies: c, authUser: 0, g1Tier: 'TIER1' }) : c;
};

function lastUsage() {
  return import('node:sqlite').then(({ DatabaseSync }) => {
    const d = new DatabaseSync(join(dataDir, 'portal.db'), { readOnly: true });
    const r = d.prepare('SELECT * FROM usage ORDER BY id DESC LIMIT 1').get() as any;
    d.close();
    return r;
  });
}

const admin = new Client(), dave = new Client(), erin = new Client();
const K: Record<string, string> = {};

before(async () => {
  mockAgm = await startMockAGM();
  await new Promise<void>((r) => ais2.server.listen(0, '127.0.0.1', () => r()));
  const ais2Port = (ais2.server.address() as AddressInfo).port;
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-ais2-'));
  const port = 20500 + Math.floor(Math.random() * 500);
  base = `http://127.0.0.1:${port}`;
  portal = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      AGM_BASE_URL: mockAgm.baseUrl,
      AGM_API_KEY: mockAgm.apiKey,
      DISABLE_DISCORD: '1',
      DEV_LOGIN: '1',
      COOKIE_SECURE: '0',
      QUOTA_REFRESH_MINUTES: '0',
      ROLE_RECHECK_MINUTES: '0',
      AISTUDIO2_URL: `http://127.0.0.1:${ais2Port}`,
      AISTUDIO2_API_KEY: AIS2_KEY,
      AISTUDIO2_ADMIN_USER: 'admin',
      AISTUDIO2_ADMIN_PASSWORD: AIS2_PASS,
      AISTUDIO2_RECHECK_MINUTES: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/healthz')).ok) break; } catch {}
    await sleep(100);
  }
  await admin.login('400001', 'admin', true);
  await dave.login('400002', 'dave');
  await erin.login('400003', 'erin');
});

after(async () => {
  if (portal && portal.exitCode === null) {
    const exited = new Promise<void>((r) => portal.once('exit', () => r()));
    portal.kill('SIGTERM');
    await Promise.race([exited, sleep(2000)]);
  }
  ais2.server.closeAllConnections();
  ais2.server.close();
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('aistudio2: config 标志、Key 创建与无账号 403 拒绝', async () => {
  const cfg = (await new Client().req('GET', '/api/config')).data;
  assert.equal(cfg.agm, true);
  assert.equal(cfg.aistudio2, true);
  const k = await dave.req('POST', '/api/keys', { name: 'ais2-d', pool: 'aistudio2' });
  assert.equal(k.status, 200);
  assert.equal(k.data.pool, 'aistudio2');
  K.dave = k.data.key;
  K.erin = (await erin.req('POST', '/api/keys', { name: 'ais2-e', pool: 'aistudio2' })).data.key;

  const r = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r.status, 403);
  assert.equal((await lastUsage()).pool, 'aistudio2');
  assert.equal((await lastUsage()).result, 'no_account');
});

test('aistudio2 上传：拦截登出/风控/无效 Cookie，成功上传自动拉起生成服务且防跨用户抢绑', async () => {
  assert.equal((await dave.req('POST', '/api/aistudio2', { cookies: cookieFor('signedout') })).status, 400);
  assert.equal((await dave.req('POST', '/api/aistudio2', { cookies: cookieFor('restricted') })).status, 400);

  ais2.st.importFail.set('bad1@example.invalid', 'invalid cookie');
  const dead = await dave.req('POST', '/api/aistudio2', { cookies: cookieFor('bad1') });
  assert.equal(dead.status, 400);
  assert.equal(ais2.st.accounts.size, 0);

  ais2.st.token = 'expired-token';
  const ok = await dave.req('POST', '/api/aistudio2', { cookies: cookieFor('dave1', true) });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.match(ok.data.id, /^ais2_[0-9a-f]{16}$/);
  assert.equal(ok.data.label, 'dave1@example.invalid');
  assert.equal(ok.data.tier, 'PRO');
  assert.equal(ais2.st.running, true);
  K.daveAcc = ok.data.id;

  ais2.st.importedState.set('dave2@example.invalid', 'busy');
  const ok2 = await dave.req('POST', '/api/aistudio2', { cookies: cookieFor('dave2', true) });
  assert.equal(ais2.st.accounts.get('dave2@example.invalid')?.state, 'busy');
  assert.equal(ok2.status, 200);
  K.daveAcc2 = ok2.data.id;

  const taken = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor('dave1') });
  assert.equal(taken.status, 409);

  const erinOk = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor('erin1') });
  assert.equal(erinOk.status, 200);
  K.erinAcc = erinOk.data.id;
});

test('aistudio2 单用户隔离与同用户名下多账号故障转移、多协议 Token 嗅探', async () => {
  // 1. Dave 的两个账号都失败时绝不会串到 Erin 的账号
  ais2.st.failNextFor.set('dave1@example.invalid', 429);
  ais2.st.failNextFor.set('dave2@example.invalid', 429);
  const rAllFail = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rAllFail.status, 429, '严格隔离：绝不借用其他用户的 AI Studio 账号');

  // 2. Dave 的 dave1 报 429 时自动故障切换至自己的 dave2
  ais2.st.failNextFor.set('dave1@example.invalid', 429);
  ais2.st.failNextFor.set('dave2@example.invalid', 0);
  const r1 = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + K.dave,
      'Content-Type': 'application/json',
      'X-AIStudio-Account': 'erin1@example.invalid', // 客户端伪造指定他人账号头必须被剥离
    },
    body: JSON.stringify({ model: 'gemini-2.5-pro', reasoning_effort: 'minimal', messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.choices[0].message.content, 'ais2-from-dave2@example.invalid');
  assert.equal(r1.headers.get('x-aistudio-internal'), null);

  // 3. Claude /v1/messages
  const r2 = await fetch(base + '/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-2.5-pro', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r2.status, 200);
  assert.match((await r2.json()).content[0].text, /^claude-via-dave/);
  await sleep(30);
  assert.equal((await lastUsage()).in_tok, 11);
  assert.equal((await lastUsage()).out_tok, 7);

  // 4. OpenAI Responses /v1/responses SSE token sniffing
  const r3 = await fetch(base + '/v1/responses', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-2.5-pro', stream: true, input: 'hi' }),
  });
  assert.equal(r3.status, 200);
  await r3.text();
  await sleep(30);
  assert.equal((await lastUsage()).in_tok, 13);
  assert.equal((await lastUsage()).out_tok, 9);

  // 5. Images /v1/images/generations & Gemini native /v1beta
  const r4 = await fetch(base + '/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'imagen-3', prompt: 'a cat' }),
  });
  assert.equal(r4.status, 200);

  const r5 = await fetch(base + `/v1beta/models/gemini-2.5-pro:generateContent?alt=json&key=${K.dave}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
  });
  assert.equal(r5.status, 200);
  assert.equal(ais2.st.seenGen.at(-1)!.url, '/v1beta/models/gemini-2.5-pro:generateContent?alt=json');
});

test('aistudio2 思考档位展开与多协议请求改写', async () => {
  const ml = await (await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + K.dave } })).json();
  const ids = ml.data.map((m: any) => m.id);
  for (const exp of [
    'gemini-4-hydrogen', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low',
    'gemini-4-argon', 'gemini-4-argon-high', 'gemini-4-argon-medium', 'gemini-4-argon-low',
    'gemini-3.8-flash', 'gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low',
  ]) {
    assert.ok(ids.includes(exp), 'missing expanded model: ' + exp);
  }
  assert.ok(!ids.includes('gemini-4-argon-xhigh'));
  assert.equal((await dave.req('GET', '/api/me')).data.ais2Slim, true);
  assert.ok(!ids.includes('gemini-4-argon-search'));

  assert.equal((await dave.req('PATCH', '/api/me', { ais2Slim: false })).status, 200);
  const mlFull = await (await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + K.dave } })).json();
  const fullIds = mlFull.data.map((m: any) => m.id);
  for (const noisy of ['gemini-4-argon-search', 'gemini-4-hydrogen-build', 'gemini-3.8-flash-tts', 'lyria-3.5']) {
    assert.ok(fullIds.includes(noisy));
  }
  assert.equal((await dave.req('PATCH', '/api/me', { ais2Slim: true })).status, 200);

  const rc = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K.dave, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-4-hydrogen-xhigh',
      reasoning_effort: 'minimal',
      extra_body: { google: { thinking_config: { thinking_level: 'low', include_thoughts: true } } },
      messages: [{ role: 'user', content: 'solve' }],
    }),
  });
  assert.equal(rc.status, 200);
  const chatUp = JSON.parse(ais2.st.seenGen.at(-1)!.body);
  assert.equal(chatUp.model, 'gemini-4-hydrogen');
  assert.equal(chatUp.reasoning_effort, 'xhigh');
  assert.equal(chatUp.extra_body.google.thinking_config.thinking_level, 'xhigh');

  const rg = await fetch(base + `/v1beta/models/gemini-4-argon-medium-search:generateContent?alt=json&key=${K.dave}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
  });
  assert.equal(rg.status, 200);
  assert.equal(ais2.st.seenGen.at(-1)!.url, '/v1beta/models/gemini-4-argon-search:generateContent?alt=json');
  const gemUp = JSON.parse(ais2.st.seenGen.at(-1)!.body);
  assert.equal(gemUp.generationConfig.thinkingConfig.thinkingLevel, 'medium');
});

test('aistudio2 状态复检与账号删除', async () => {
  ais2.st.refreshState.set('dave1@example.invalid', 'auth_required');
  const chk = await dave.req('POST', `/api/aistudio2/${K.daveAcc}/check`);
  assert.equal(chk.status, 200);
  assert.equal(chk.data.state, 'dead');
  assert.equal(ais2.st.accounts.has('dave1@example.invalid'), false);

  const del = await erin.req('DELETE', `/api/aistudio2/${K.erinAcc}`);
  assert.equal(del.status, 200);
  assert.equal(ais2.st.accounts.has('erin1@example.invalid'), false);
});

test('aistudio2 后端残留目录与已存在冲突不误删不误报无效', async () => {
  // 场景 1：后端 API 列表中无此号，但磁盘残留目录导致报“账户已存在”
  const ghost = 'ghost@example.invalid';
  ais2.st.importFail.set(ghost, `账户已存在: ${ghost}`);
  const beforeDel = ais2.st.deletedEmails.length;
  const rGhost = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(ghost) });
  ais2.st.importFail.delete(ghost);
  assert.equal(rGhost.status, 503);
  assert.equal(rGhost.data.error, 'aistudio_conflict');
  assert.match(String(rGhost.data.message || ''), /缓存目录冲突/);
  assert.equal(ais2.st.deletedEmails.length, beforeDel, '残留目录冲突不应触发 DELETE');

  // 场景 2：后端 API 列表中确实已有此号（例如后台手工添加），不得盲目删除后端号
  const manual = 'manual@example.invalid';
  ais2.st.accounts.set(manual, { id: manual, state: 'ready', benefit_tier: 'pro', enabled: true });
  ais2.st.importFail.set(manual, `账户已存在: ${manual}`);
  const rTaken = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(manual) });
  ais2.st.importFail.delete(manual);
  assert.equal(rTaken.status, 409);
  assert.equal(rTaken.data.error, 'aistudio_taken');
  assert.equal(ais2.st.accounts.has(manual), true, '不得误删后端已存在的有效账号');
  ais2.st.accounts.delete(manual);
});

test('aistudio2 复检遇到出口地区 403 Region not supported 时不误判失效删号', async () => {
  const regEmail = 'regiontest@example.invalid';
  const up = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(regEmail) });
  assert.equal(up.status, 200);
  const accId = up.data.id;

  ais2.st.refreshHttpFail.set(regEmail, {
    status: 403,
    message: 'AI Studio GetLoggingContext 返回 HTTP 403、协议错误码 7: Region not supported.（AI Studio 不支持当前出口地区）',
  });
  const chk = await erin.req('POST', `/api/aistudio2/${accId}/check`);
  ais2.st.refreshHttpFail.delete(regEmail);

  assert.equal(chk.status, 200);
  assert.equal(chk.data.state, 'unknown');
  assert.equal(chk.data.account.status, 'valid');
  assert.equal(chk.data.account.reason?.kind, 'region');
  assert.match(chk.data.account.reason?.summary || '', /出口地区不支持/);
  assert.equal(ais2.st.accounts.has(regEmail), true, '出口地区不支持不应删除后端号');

  // 清理测试账号
  assert.equal((await erin.req('DELETE', `/api/aistudio2/${accId}`)).status, 200);
});

test('aistudio2 需官网验证失效原因结构化展示且禁止直接启用失效号', async () => {
  const vEmail = 'verifycase@example.invalid';
  const up = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(vEmail) });
  assert.equal(up.status, 200);
  const accId = up.data.id;

  ais2.st.refreshState.set(vEmail, 'restricted');
  ais2.st.refreshMessage.set(
    vEmail,
    'Google 要求先验证该账户才能继续使用 Gemini API，在官网完成账户验证，官网跳转 https://aistudio.google.com/verify-account',
  );
  const chk = await erin.req('POST', `/api/aistudio2/${accId}/check`);
  ais2.st.refreshState.delete(vEmail);
  ais2.st.refreshMessage.delete(vEmail);

  assert.equal(chk.status, 200);
  assert.equal(chk.data.state, 'dead');
  assert.equal(chk.data.account.reason?.kind, 'verify');
  assert.equal(chk.data.account.reason?.label, '需官网验证');
  assert.equal(chk.data.account.reason?.actionUrl, 'https://aistudio.google.com/verify-account');

  const list = await erin.req('GET', '/api/aistudio2');
  const row = list.data.find((x: any) => x.id === accId);
  assert.equal(row?.reason?.kind, 'verify');
  assert.equal(row?.reason?.actionUrl, 'https://aistudio.google.com/verify-account');

  // 已失效账号不允许直接把开关打成启用
  const reEnable = await erin.req('PATCH', `/api/aistudio2/${accId}`, { enabled: true });
  assert.equal(reEnable.status, 400);
  assert.equal(reEnable.data.error, 'aistudio_dead');

  assert.equal((await erin.req('DELETE', `/api/aistudio2/${accId}`)).status, 200);
});

test('aistudio2 单账号开关、0~100 数字越小越优先分层轮询与单号优先 429 自动顺位切换', async () => {
  const emailA = 'sched-a@example.invalid';
  const emailB = 'sched-b@example.invalid';
  const emailC = 'sched-c@example.invalid';
  const upA = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(emailA) });
  const upB = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(emailB) });
  const upC = await erin.req('POST', '/api/aistudio2', { cookies: cookieFor(emailC) });
  assert.equal(upA.status, 200);
  assert.equal(upB.status, 200);
  assert.equal(upC.status, 200);
  assert.equal(upA.data.weight, 50, '新号默认权重应为 50');
  const idA = upA.data.id;
  const idB = upB.data.id;
  const idC = upC.data.id;

  const chatOnce = () =>
    fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + K.erin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-4-hydrogen', messages: [{ role: 'user', content: 'ping' }] }),
    }).then(async (r) => ({ status: r.status, data: await r.json() }));

  // 1. 权重边界校验（0~100 整数合法，越界或小数拒绝）
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: -1 })).status, 400);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: 101 })).status, 400);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: 1.5 })).status, 400);
  const wZero = await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: 0 });
  assert.equal(wZero.status, 200);
  assert.equal(wZero.data.weight, 0, '权重 0 必须合法保存不得被吞成默认值');
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idC}`, { weight: 100 })).status, 200);

  // 2. 单号开关：停用 A、C 后仅走 B，不删底层 Cookie；全部停用给出清晰提示
  const offA = await erin.req('PATCH', `/api/aistudio2/${idA}`, { enabled: false });
  assert.equal(offA.status, 200);
  assert.equal(offA.data.enabled, false);
  assert.equal(ais2.st.accounts.has(emailA), true, '停用不应删除底层账号');
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idC}`, { enabled: false })).status, 200);
  for (let i = 0; i < 3; i++) {
    const r = await chatOnce();
    assert.equal(r.status, 200);
    assert.equal(r.data.choices[0].message.content, 'ais2-from-' + emailB);
  }

  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idB}`, { enabled: false })).status, 200);
  const allOff = await chatOnce();
  assert.equal(allOff.status, 403);
  assert.match(String(allOff.data?.error?.message || ''), /均已停用/);

  // 恢复启用三个号
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { enabled: true })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idB}`, { enabled: true })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idC}`, { enabled: true })).status, 200);

  // 3. 轮询模式（round_robin）+ 优先级分层（数字越小越优先）：
  // 3a. A=0 < B=10 < C=100 → 平时始终优先走数字最小的 A
  assert.equal((await erin.req('PATCH', '/api/me', { ais2Strategy: 'round_robin' })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: 0 })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idB}`, { weight: 10 })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idC}`, { weight: 100 })).status, 200);
  for (let i = 0; i < 4; i++) {
    const r = await chatOnce();
    assert.equal(r.status, 200);
    assert.equal(r.data.choices[0].message.content, 'ais2-from-' + emailA);
  }

  // 3b. 把 B 也调成 0（与 A 同级，C 仍为 100）→ 在最优先组 [A, B] 内均等交替轮询，不碰 C
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idB}`, { weight: 0 })).status, 200);
  const rrHits: string[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await chatOnce();
    assert.equal(r.status, 200);
    rrHits.push(String(r.data.choices[0].message.content));
  }
  assert.equal(rrHits.filter((x) => x === 'ais2-from-' + emailA).length, 3);
  assert.equal(rrHits.filter((x) => x === 'ais2-from-' + emailB).length, 3);
  assert.equal(rrHits.filter((x) => x === 'ais2-from-' + emailC).length, 0);
  // 验证交替轮询
  for (let i = 1; i < rrHits.length; i++) {
    assert.notEqual(rrHits[i], rrHits[i - 1], `同权轮询应交替命中，实际: ${rrHits.join(',')}`);
  }

  // 4. 单号优先（drain）：B=5 < A=20 < C=50，先集中用完数字最小的 B，B 429 后无缝切 A 且不回撞冷却中的 B
  assert.equal((await erin.req('PATCH', '/api/me', { ais2Strategy: 'drain' })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idB}`, { weight: 5 })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idA}`, { weight: 20 })).status, 200);
  assert.equal((await erin.req('PATCH', `/api/aistudio2/${idC}`, { weight: 50 })).status, 200);
  for (let i = 0; i < 4; i++) {
    const r = await chatOnce();
    assert.equal(r.status, 200);
    assert.equal(r.data.choices[0].message.content, 'ais2-from-' + emailB);
  }
  ais2.st.failNextFor.set(emailB, 429);
  const failover = await chatOnce();
  assert.equal(failover.status, 200);
  assert.equal(failover.data.choices[0].message.content, 'ais2-from-' + emailA);

  // B 已进入 429 冷却，后续请求集中落到次优先的 A，不会回撞 B 也不会跳到 C
  const beforeSeen = ais2.st.seenGen.length;
  for (let i = 0; i < 3; i++) {
    const r = await chatOnce();
    assert.equal(r.status, 200);
    assert.equal(r.data.choices[0].message.content, 'ais2-from-' + emailA);
  }
  const newPinned = ais2.st.seenGen.slice(beforeSeen).map((x) => String(x.headers['x-aistudio-account']));
  assert.deepEqual(newPinned, [emailA, emailA, emailA]);

  // A 也撞 429 后自动无缝切到兜底的 C
  ais2.st.failNextFor.set(emailA, 429);
  const failoverC = await chatOnce();
  assert.equal(failoverC.status, 200);
  assert.equal(failoverC.data.choices[0].message.content, 'ais2-from-' + emailC);

  // 清理测试账号并恢复默认策略
  assert.equal((await erin.req('PATCH', '/api/me', { ais2Strategy: 'round_robin' })).status, 200);
  assert.equal((await erin.req('DELETE', `/api/aistudio2/${idA}`)).status, 200);
  assert.equal((await erin.req('DELETE', `/api/aistudio2/${idB}`)).status, 200);
  assert.equal((await erin.req('DELETE', `/api/aistudio2/${idC}`)).status, 200);
});
