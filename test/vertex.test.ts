// Vertex AI（赠金 V）多租户隔离与 CPA v8 前缀路由端到端单测
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tmpDir = mkdtempSync(join(tmpdir(), 'agy-vertex-test-'));
const CPA_API_KEY = 'test-cpa-api-key';
const CPA_MGMT_KEY = 'test-cpa-mgmt-key';

let mockAgm: MockAGMHandle;
let mockCpa: http.Server;
let cpaPort = 0;
let portal: ChildProcess;
let portalPort = 0;

// Mock CPA v8 状态：含宿主自用 antigravity 凭证与小锅饭托管的 vertex 凭证
const cpaFiles = new Map<string, any>([
  ['antigravity-boss@gmail.com.json', {
    type: 'antigravity',
    email: 'boss@gmail.com',
    disabled: false,
    prefix: '',
  }],
]);
const cpaRequests: Array<{ method: string; path: string; body: any }> = [];

function startMockCpa(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString('utf8');
      let json: any = null;
      try { json = raw ? JSON.parse(raw) : null; } catch {}

      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

      // 管理接口
      if (u.pathname.startsWith('/v0/management/')) {
        if (auth !== CPA_MGMT_KEY) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        if (u.pathname === '/v0/management/auth-files' && req.method === 'GET') {
          const files = [...cpaFiles.entries()].map(([name, d]) => ({
            id: name,
            name,
            type: d.type,
            provider: d.type,
            prefix: d.prefix || '',
            disabled: !!d.disabled,
            status: d.disabled ? 'disabled' : 'active',
            status_message: '',
            unavailable: false,
          }));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ files }));
          return;
        }
        if (u.pathname === '/v0/management/auth-files' && req.method === 'POST') {
          const name = u.searchParams.get('name') || '';
          if (!name.endsWith('.json') || !json) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid' }));
            return;
          }
          cpaFiles.set(name, { ...json, disabled: !!json.disabled });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
          return;
        }
        if (u.pathname === '/v0/management/auth-files' && req.method === 'DELETE') {
          const name = u.searchParams.get('name') || '';
          cpaFiles.delete(name);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
          return;
        }
        if (u.pathname === '/v0/management/auth-files/status' && req.method === 'PATCH') {
          const cur = cpaFiles.get(String(json?.name || ''));
          if (!cur) { res.writeHead(404); res.end('{"error":"not found"}'); return; }
          cur.disabled = Boolean(json.disabled);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', disabled: cur.disabled }));
          return;
        }
        if (u.pathname === '/v0/management/auth-files/fields' && req.method === 'PATCH') {
          const cur = cpaFiles.get(String(json?.name || ''));
          if (!cur) { res.writeHead(404); res.end('{"error":"not found"}'); return; }
          Object.assign(cur, json.fields || {});
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
          return;
        }
        res.writeHead(404);
        res.end('{}');
        return;
      }

      // 推理接口（校验 CPA API Key）
      if (auth !== CPA_API_KEY) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      cpaRequests.push({ method: req.method || 'GET', path: u.pathname + u.search, body: json });

      // 模拟 force-model-prefix: true 的 /v1/models 与 /v1beta/models
      const activePrefixes = [...new Set(
        [...cpaFiles.values()].filter((f) => f.type === 'vertex' && !f.disabled && f.prefix).map((f) => String(f.prefix)),
      )];
      const baseVertexModels = ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-pro-preview'];

      if (u.pathname === '/v1/models' && req.method === 'GET') {
        const data = [
          { id: 'gemini-4-argon', object: 'model', owned_by: 'antigravity' },
          ...activePrefixes.flatMap((pref) => baseVertexModels.map((m) => ({
            id: `${pref}/${m}`, object: 'model', owned_by: 'vertex',
          }))),
        ];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data }));
        return;
      }

      if (u.pathname === '/v1beta/models' && req.method === 'GET') {
        const models = [
          { name: 'models/gemini-4-argon', displayName: 'gemini-4-argon' },
          ...activePrefixes.flatMap((pref) => baseVertexModels.map((m) => ({
            name: `models/${pref}/${m}`, displayName: `${pref}/${m}`,
          }))),
        ];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models }));
        return;
      }

      // 推理请求：校验必须命中已启用对应 prefix 的 vertex 文件
      const modelInPath = /^\/v1(?:beta)?\/models\/([^:]+):(\w+)$/.exec(u.pathname);
      const reqModel = modelInPath ? decodeURIComponent(modelInPath[1]) : String(json?.model || '');
      const slashIdx = reqModel.indexOf('/');
      const reqPrefix = slashIdx > 0 ? reqModel.slice(0, slashIdx) : '';
      const matched = [...cpaFiles.values()].find((f) => f.type === 'vertex' && !f.disabled && f.prefix === reqPrefix);
      if (!matched) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `No vertex auth for model ${reqModel}` } }));
        return;
      }

      // 流式 SSE 故意把前缀拆到两个 chunk 边界里，测试 createPrefixStripper 的跨 chunk 安全性
      if (json?.stream === true || (modelInPath && /stream/i.test(modelInPath[2]))) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-cpa-trace-id': 'secret-trace' });
        const full = `data: {"id":"cmpl-1","model":"${reqModel}","choices":[{"delta":{"content":"你好世界"}}],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}\n\ndata: [DONE]\n\n`;
        const splitAt = full.indexOf(reqPrefix) + 5;
        res.write(full.slice(0, splitAt));
        setTimeout(() => {
          res.write(full.slice(splitAt));
          res.end();
        }, 15);
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json', 'x-cpa-trace-id': 'secret-trace' });
      res.end(JSON.stringify({
        id: 'cmpl-nonstream',
        model: reqModel,
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
        usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
      }));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

class Client {
  cookie = '';
  async req(method: string, path: string, body?: any, extraHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (this.cookie) headers.Cookie = this.cookie;
    if (method !== 'GET') headers['X-Portal-CSRF'] = '1';
    let payload: any;
    if (Buffer.isBuffer(body)) {
      payload = new Uint8Array(body);
      headers['Content-Type'] = headers['Content-Type'] || 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const r = await fetch(`http://127.0.0.1:${portalPort}${path}`, { method, headers, body: payload });
    for (const c of r.headers.getSetCookie()) {
      if (c.startsWith('agy_sid=')) this.cookie = c.split(';')[0];
    }
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: r.status, data, text, headers: r.headers };
  }
}

const alice = new Client();
const bob = new Client();

const fakeSA = (projectId: string, email: string) => ({
  type: 'service_account',
  project_id: projectId,
  private_key_id: 'key-123',
  private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtest\n-----END PRIVATE KEY-----\n',
  client_email: email,
  client_id: '1234567890',
  auth_uri: 'https://accounts.google.com/o/oauth2/auth',
  token_uri: 'https://oauth2.googleapis.com/token',
});

before(async () => {
  mockAgm = await startMockAGM();
  const c = await startMockCpa();
  mockCpa = c.server;
  cpaPort = c.port;

  // 预先造一份旧版 portal.db（api_keys 约束仅含 private/shared/aistudio2）验证启动时自动无损迁移
  const seedDb = new DatabaseSync(join(tmpDir, 'portal.db'));
  seedDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      discord_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      handle TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      active INTEGER NOT NULL DEFAULT 1,
      disabled_reason TEXT,
      default_pool TEXT NOT NULL DEFAULT 'private',
      created_at INTEGER NOT NULL,
      last_login INTEGER,
      role_checked_at INTEGER
    );
    CREATE TABLE api_keys (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      pool TEXT NOT NULL CHECK (pool IN ('private','shared','aistudio2')),
      key_hash TEXT NOT NULL UNIQUE,
      tail TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      last_used_at INTEGER,
      key_enc TEXT
    );
    INSERT INTO users(id, discord_id, name, role, active, created_at) VALUES(99, 'seed-99', 'LegacyUser', 'user', 1, 1000);
    INSERT INTO api_keys(id, user_id, name, pool, key_hash, tail, created_at) VALUES(5, 99, '旧Key', 'private', 'seed-hash-5', '9999', 1000);
  `);
  seedDb.close();

  writeFileSync(
    join(tmpDir, 'exit-nodes.json'),
    JSON.stringify([
      { id: 'us-pub-1', name: '节点 1 · 洛杉矶', airport: 'Pub', port: 18001, ip: '198.51.100.1', proxyUrl: 'http://127.0.0.1:18001', group: 'EXIT-1', vip: false },
    ], null, 2),
  );

  portalPort = 22000 + Math.floor(Math.random() * 500);
  portal = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
    env: {
      ...process.env,
      PORT: String(portalPort),
      HOST: '127.0.0.1',
      DATA_DIR: tmpDir,
      DEV_LOGIN: '1',
      COOKIE_SECURE: '0',
      QUOTA_REFRESH_MINUTES: '0',
      AGM_BASE_URL: mockAgm.baseUrl,
      AGM_API_KEY: mockAgm.apiKey,
      AGM_ADMIN_PASSWORD: mockAgm.apiKey,
      DISABLE_DISCORD: '1',
      ROLE_RECHECK_MINUTES: '0',
      VERTEX_CPA_URL: `http://127.0.0.1:${cpaPort}`,
      VERTEX_CPA_API_KEY: CPA_API_KEY,
      VERTEX_CPA_MGMT_KEY: CPA_MGMT_KEY,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${portalPort}/healthz`);
      if (r.ok) break;
    } catch {}
    await sleep(100);
  }

  assert.equal((await alice.req('POST', '/api/dev-login', { discordId: '200001', name: 'Alice', admin: true })).status, 200);
  assert.equal((await bob.req('POST', '/api/dev-login', { discordId: '200002', name: 'Bob', admin: false })).status, 200);
});

after(async () => {
  portal?.kill('SIGTERM');
  await sleep(150);
  mockCpa?.close();
  await mockAgm?.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

test('旧库 api_keys 约束自动无损升级保留存量 Key，且 Vertex AI 多租户前缀隔离、防注入与防越权全部生效', async () => {
  // 0. 验证旧库迁移完整保留了历史 Key
  const checkDb = new DatabaseSync(join(tmpDir, 'portal.db'));
  const legacyKey = checkDb.prepare('SELECT id, name, pool FROM api_keys WHERE id = 5').get() as any;
  assert.equal(legacyKey?.name, '旧Key');
  assert.equal(legacyKey?.pool, 'private');
  checkDb.close();

  const cfgRes = await alice.req('GET', '/api/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.data.vertex, true);

  const aliceMe = (await alice.req('GET', '/api/me')).data;
  const bobMe = (await bob.req('GET', '/api/me')).data;
  const alicePrefix = `xgf-vtx-u${aliceMe.id}`;
  const bobPrefix = `xgf-vtx-u${bobMe.id}`;

  // 1. Alice 上传 GCP 服务账号 JSON（默认 global），Bob 导入 Vertex Express API Key
  const upAlice = await alice.req(
    'POST',
    '/api/vertex/upload?name=alice-sa.json&location=global&note=Alice%E8%B5%A0%E9%87%91',
    Buffer.from(JSON.stringify(fakeSA('alice-proj-01', 'sa@alice-proj-01.iam.gserviceaccount.com'))),
  );
  assert.equal(upAlice.status, 200);
  assert.equal(upAlice.data.results[0].ok, true);
  const aliceAuthId = String(upAlice.data.results[0].id);
  assert.ok(aliceAuthId.startsWith(alicePrefix + '-'));
  assert.equal(cpaFiles.get(aliceAuthId)?.prefix, alicePrefix);
  assert.equal(cpaFiles.get(aliceAuthId)?.location, 'global');

  // 重复上传拦截
  const dupAlice = await alice.req(
    'POST',
    '/api/vertex/upload?name=alice-sa.json',
    Buffer.from(JSON.stringify(fakeSA('alice-proj-01', 'sa@alice-proj-01.iam.gserviceaccount.com'))),
  );
  assert.equal(dupAlice.data.results[0].ok, false);
  assert.equal(dupAlice.data.results[0].error, 'duplicate');

  // Bob 导入 Vertex Express API Key
  const upBob = await bob.req('POST', '/api/vertex/apikey', {
    keys: 'AQ.Ab8RN6BobVertexExpressKey1234567890',
    note: 'Bob赠金Key',
  });
  assert.equal(upBob.status, 200);
  assert.equal(upBob.data.results[0].ok, true);
  const bobAuthId = String(upBob.data.results[0].id);
  assert.ok(bobAuthId.startsWith(bobPrefix + '-'));
  assert.equal(cpaFiles.get(bobAuthId)?.prefix, bobPrefix);
  assert.equal(cpaFiles.get(bobAuthId)?.access_token, 'AQ.Ab8RN6BobVertexExpressKey1234567890');

  // 2. 跨用户越权与宿主文件保护：Bob 不得查看、修改、删除 Alice 凭证或宿主 antigravity-boss 文件
  const bobList = await bob.req('GET', '/api/vertex');
  assert.equal(bobList.status, 200);
  assert.equal(bobList.data.accounts.length, 1);
  assert.equal(bobList.data.accounts[0].id, bobAuthId);
  assert.deepEqual(bobList.data.models, ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-pro-preview']);

  assert.equal((await bob.req('PATCH', `/api/vertex/${encodeURIComponent(aliceAuthId)}`, { note: 'hack' })).status, 404);
  assert.equal((await bob.req('DELETE', `/api/vertex/${encodeURIComponent(aliceAuthId)}`)).status, 404);
  assert.equal((await alice.req('DELETE', '/api/vertex/antigravity-boss@gmail.com.json')).status, 400);
  assert.equal((await alice.req('DELETE', '/api/admin/vertex/antigravity-boss@gmail.com.json')).status, 400);
  assert.ok(cpaFiles.has('antigravity-boss@gmail.com.json'), '宿主自用凭证绝不得被删除');

  // 3. 出口节点绑定同步到 CPA proxy_url
  const bindRes = await alice.req('POST', '/api/exits/bind', { kind: 'vertex', id: aliceAuthId, nodeId: 'us-pub-1' });
  assert.equal(bindRes.status, 200);
  assert.equal(cpaFiles.get(aliceAuthId)?.proxy_url, 'http://127.0.0.1:18001');

  // 4. 创建各自的 Vertex API Key
  const aliceKey = (await alice.req('POST', '/api/keys', { name: 'Alice V', pool: 'vertex' })).data.key;
  const bobKey = (await bob.req('POST', '/api/keys', { name: 'Bob V', pool: 'vertex' })).data.key;
  assert.ok(aliceKey && bobKey);

  // 5. 模型列表：各自只看到自己剥去前缀后的 Vertex 模型，看不到宿主 antigravity 或他人前缀
  const mOpenAI = await fetch(`http://127.0.0.1:${portalPort}/v1/models`, {
    headers: { Authorization: `Bearer ${bobKey}` },
  });
  assert.equal(mOpenAI.status, 200);
  const mOpenAIJson: any = await mOpenAI.json();
  assert.deepEqual(mOpenAIJson.data.map((x: any) => x.id), ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-pro-preview']);

  const mGemini = await fetch(`http://127.0.0.1:${portalPort}/v1beta/models?key=${encodeURIComponent(bobKey)}`);
  assert.equal(mGemini.status, 200);
  const mGeminiJson: any = await mGemini.json();
  assert.deepEqual(mGeminiJson.models.map((x: any) => x.name), [
    'models/gemini-3.1-flash-lite', 'models/gemini-3.5-flash', 'models/gemini-3.8-flash', 'models/gemini-3.1-pro-preview',
  ]);

  // 6. 安全红线：Bob 试图用自己的 Key 注入 Alice 前缀（body & path），必须 400 拦截
  const injectBody = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bobKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: `${alicePrefix}/gemini-2.5-pro`, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(injectBody.status, 400);

  const injectPath = await fetch(`http://127.0.0.1:${portalPort}/v1beta/models/${alicePrefix}/gemini-2.5-pro:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': bobKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
  });
  assert.equal(injectPath.status, 400);

  // 7. 正常流式 OpenAI Chat 请求：发往 CPA 时自动加 Bob 前缀，返回给客户端的 SSE 跨 chunk 干净剥离前缀
  cpaRequests.length = 0;
  const chatStream = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bobKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-2.5-pro', stream: true, messages: [{ role: 'user', content: '你好' }] }),
  });
  assert.equal(chatStream.status, 200);
  assert.equal(chatStream.headers.get('x-cpa-trace-id'), null);
  const sseText = await chatStream.text();
  assert.ok(sseText.includes('"model":"gemini-2.5-pro"'), '返回模型名应剥除内部前缀');
  assert.ok(!sseText.includes(bobPrefix), '响应中不得泄漏内部前缀');
  assert.ok(sseText.includes('你好世界'));
  assert.equal(cpaRequests[0].body.model, `${bobPrefix}/gemini-2.5-pro`);

  // 8. 正常 Gemini 原生接口请求：路径重写为 /v1beta/models/xgf-vtx-u<alice>/gemini-2.5-flash:streamGenerateContent
  cpaRequests.length = 0;
  const gemStream = await fetch(`http://127.0.0.1:${portalPort}/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'x-goog-api-key': aliceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] }),
  });
  assert.equal(gemStream.status, 200);
  const gemText = await gemStream.text();
  assert.ok(!gemText.includes(alicePrefix));
  assert.equal(cpaRequests[0].path, `/v1beta/models/${alicePrefix}/gemini-2.5-flash:streamGenerateContent?alt=sse`);

  // 9. 修改区域 + 单凭证测活 + 停用后网关拒绝（绝不串到 Alice 或宿主）
  const patchLoc = await alice.req('PATCH', `/api/vertex/${encodeURIComponent(aliceAuthId)}`, { location: 'us-central1', note: '新备注' });
  assert.equal(patchLoc.status, 200);
  assert.equal(patchLoc.data.location, 'us-central1');
  assert.equal(cpaFiles.get(aliceAuthId)?.location, 'us-central1');

  const testRes = await alice.req('POST', `/api/vertex/${encodeURIComponent(aliceAuthId)}/test`);
  assert.equal(testRes.status, 200);
  assert.equal(testRes.data.ok, true);

  const disBob = await bob.req('PATCH', `/api/vertex/${encodeURIComponent(bobAuthId)}`, { active: false });
  assert.equal(disBob.status, 200);
  assert.equal(disBob.data.active, false);

  const bobBlocked = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bobKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(bobBlocked.status, 403);

  // 10. 消费估算 + 每日/总预算 429 拦截与累计清零闭环
  // 给 Alice 注入一条较大的 Vertex 用量记录（约 $2.25），验证日上限与总预算拦截
  const dbBudget = new DatabaseSync(join(tmpDir, 'portal.db'));
  dbBudget.prepare(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, owner_id, model, upstream_model, path, status, result, latency_ms, stream, in_tok, out_tok, reasoning_tok, cache_tok, total_tok)
     VALUES(?, ?, 1, 'vertex', ?, ?, 'gemini-3.1-pro-preview', 'gemini-3.1-pro-preview', '/v1/chat/completions', 200, 'ok', 100, 0, 100000, 100000, 50000, 0, 250000)`,
  ).run(Date.now(), aliceMe.id, aliceAuthId, aliceMe.id);
  dbBudget.close();

  // 100K in * $2/1M = $0.20, 150K (out+think) * $12/1M = $1.80 -> 合计约 $2.00
  const vtxInfo = (await alice.req('GET', '/api/vertex')).data;
  assert.ok(vtxInfo.budget.todayUsd >= 1.99 && vtxInfo.budget.todayUsd <= 2.05, `unexpected todayUsd=${vtxInfo.budget.todayUsd}`);
  assert.ok(vtxInfo.budget.totalUsd >= 1.99);

  // 设置日上限 $1.5 -> 触发 429 daily_budget_exceeded
  const setDaily = await alice.req('PATCH', '/api/vertex/budget', { dailyUsd: 1.5, totalUsd: null });
  assert.equal(setDaily.status, 200);
  assert.equal(setDaily.data.dailyUsd, 1.5);
  const hitDaily = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${aliceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(hitDaily.status, 429);
  assert.ok(hitDaily.headers.get('retry-after'));

  // 关闭日上限，改设总预算 $1.5 -> 触发 429 total_budget_exceeded
  await alice.req('PATCH', '/api/vertex/budget', { dailyUsd: 0, totalUsd: 1.5 });
  const hitTotal = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${aliceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(hitTotal.status, 429);

  // 一键清零累计估算 -> totalUsd 归零，重新放行 200
  const resetRes = await alice.req('PATCH', '/api/vertex/budget', { resetTotal: true });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.data.totalUsd, 0);
  const afterReset = await fetch(`http://127.0.0.1:${portalPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${aliceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(afterReset.status, 200);
});
