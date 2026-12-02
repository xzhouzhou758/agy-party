// 推理网关小锅饭（private）池：单共享总 AGM X-AGM-Allowed-Accounts 注入、二次防串号熔断器、15s 延迟预心跳保活、空闲补心跳与断连回收自动化测试
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

let dataDir = '';
let baseUrl = '';
let mockAgm: MockAGMHandle;
let server: http.Server;
let db: typeof import('../src/db.ts');
let util: typeof import('../src/util.ts');
let agm: typeof import('../src/agm.ts');
let gw: typeof import('../src/gateway.ts');
let api: typeof import('../src/api.ts');

let userId = 0;
let privKey = '';
let sharedKey = '';
let accId = '';

before(async () => {
  mockAgm = await startMockAGM();
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-gw-ka-'));
  // 将保活阈值调小至 120ms 以便在自动化测试中毫秒级高精复现 15s 前/后全部时序分支
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    AGM_BASE_URL: mockAgm.baseUrl,
    AGM_API_KEY: mockAgm.apiKey,
    AGM_KEEPALIVE_MS: '120',
    UPSTREAM_TIMEOUT_MS: '5000',
    DEV_LOGIN: '1',
    COOKIE_SECURE: '0',
  });

  db = await import('../src/db.ts');
  util = await import('../src/util.ts');
  agm = await import('../src/agm.ts');
  gw = await import('../src/gateway.ts');
  api = await import('../src/api.ts');

  const t = Date.now();
  const rUser = db.run("INSERT INTO users(discord_id, name, handle, role, active, created_at) VALUES('u_ka', 'ka_tester', 'ka', 'user', 1, ?)", t);
  userId = Number(rUser.lastInsertRowid);

  privKey = 'sk-agy-priv-test-key-0001';
  db.run(
    "INSERT INTO api_keys(user_id, name, pool, key_hash, key_enc, tail, created_at) VALUES(?, 'priv', 'private', ?, ?, '0001', ?)",
    userId, util.sha256(privKey), util.seal(privKey), t,
  );

  sharedKey = 'sk-agy-shared-legacy-0002';
  db.run(
    "INSERT INTO api_keys(user_id, name, pool, key_hash, key_enc, tail, created_at) VALUES(?, 'old-shared', 'shared', ?, ?, '0002', ?)",
    userId, util.sha256(sharedKey), util.seal(sharedKey), t,
  );

  // 在共享总池预置另一枚不属于该用户的干扰账号，同时为当前用户导入自有凭证
  mockAgm.seedAccount({ id: 'acc_other_tenant', email: 'other_tenant@example.com' });
  const imp = await agm.importRefreshToken(userId, '1//rt_ka_owner_1234567890123456');
  assert.equal(imp.ok, true, JSON.stringify(imp));
  accId = imp.account!;

  server = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    try {
      if (u.pathname.startsWith('/api/')) return await api.handleAPI(req, res, u);
      return await gw.handleGateway(req, res, u);
    } catch (e) {
      util.sendError(res, e);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.closeAllConnections?.();
  server?.close();
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('彻底下线 shared（大锅饭）池：旧 shared Key 请求返回清晰 403 JSON 错误', async () => {
  const res = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + sharedKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error.code, 'pool_retired');
  assert.match(body.error.message, /大锅饭.*已取消/);
});

test('剥离客户端伪造的 X-AGM-Allowed-Accounts 头，强制重写为当前用户名下的精确凭证集合', async () => {
  const beforeLen = mockAgm.state.seenAllowHeaders.length;
  const res = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      // 恶意伪造试图指定共享池中其他租户的账号
      'X-AGM-Allowed-Accounts': 'acc_other_tenant,other_tenant@example.com',
      'X-AGY-Allowed-Accounts': 'acc_other_tenant',
    },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'check header' }] }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.choices[0].message.content, /ka_owner@example\.com/);
  assert.equal(mockAgm.state.seenAllowHeaders.length, beforeLen + 1);
  const sentAllow = mockAgm.state.seenAllowHeaders.at(-1)!;
  assert.ok(!sentAllow.includes('other_tenant'), `伪造头必须被彻底剥离，实际: ${sentAllow}`);
  assert.ok(sentAllow.includes(accId.toLowerCase()) && sentAllow.includes('ka_owner@example.com'), sentAllow);
});

test('T < keepaliveMs 内上游返回 429 / 403：不提前提交 200，原样透传真实 HTTP 状态码与原始响应体', async () => {
  // 1. 测试 429 原样透传
  const upstream429 = { error: { code: 429, message: 'Quota exceeded on upstream model', status: 'RESOURCE_EXHAUSTED' } };
  const r429 = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 20, forceStatus: 429, forceBody: upstream429 }),
    },
    body: JSON.stringify({ model: 'gemini-3-pro-high', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r429.status, 429, '前 15s 内报错必须原样透传 HTTP 429 状态码');
  const got429 = await r429.json();
  assert.deepEqual(got429, upstream429, '前 15s 内报错必须原样透传上游原始 JSON 响应体');

  // 2. 测试 403 原样透传并提取保存 Google 验证链接
  const verifyUrl = 'https://accounts.google.com/signin/continue?sarp=1&scc=1&plt=AKgnsb';
  const upstream403 = {
    error: {
      code: 403,
      message: 'Verify your account to continue.',
      status: 'PERMISSION_DENIED',
      details: [{ reason: 'VALIDATION_REQUIRED', metadata: { validation_url: verifyUrl } }],
    },
  };
  const r403 = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 15, forceStatus: 403, forceBody: upstream403 }),
    },
    body: JSON.stringify({ model: 'gemini-3-pro-high', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r403.status, 403);
  assert.deepEqual(await r403.json(), upstream403);
  const accRow = db.one('SELECT action_url, action_kind FROM accounts WHERE auth_id = ?', accId);
  assert.equal(accRow?.action_url, verifyUrl);
  assert.equal(accRow?.action_kind, 'verify');
});

test('T > keepaliveMs 慢首字流式请求：自动提交 200 text/event-stream 并刷出 ": keep-alive" 后无缝衔接真实流 + 用量落库', async () => {
  const res = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      // 延迟 280ms > keepaliveMs(120ms)，至少触发 1~2 帧预心跳
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 280 }),
    },
    body: JSON.stringify({ model: 'gemini-3-flash', stream: true, messages: [{ role: 'user', content: 'slow think' }] }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/i);
  assert.equal(res.headers.get('x-accel-buffering'), 'no');
  assert.equal(res.headers.get('x-account-email'), null, '内部账号邮箱头不应对外泄露');

  const text = await res.text();
  assert.ok(text.startsWith(': keep-alive\n\n'), `响应流开头应包含预心跳注释帧，实际收到: ${JSON.stringify(text.slice(0, 80))}`);
  assert.match(text, /from ka_owner@example\.com/);
  assert.match(text, /data: \[DONE\]/);

  // 验证 usage 表准确记录了 auth_id、输入/输出 Token 与 200 状态
  const uRow = db.one('SELECT * FROM usage WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId)!;
  assert.equal(uRow.pool, 'private');
  assert.equal(uRow.auth_id, accId);
  assert.equal(uRow.status, 200);
  assert.equal(uRow.result, 'ok');
  assert.equal(uRow.in_tok, 10);
  assert.equal(uRow.out_tok, 6);
  assert.equal(uRow.total_tok, 16);
});

test('T > keepaliveMs 后上游才返回非 200 错误：OpenAI / Claude / Gemini 三协议分别转为标准 SSE error 事件帧并优雅结束', async () => {
  // 1) OpenAI 协议 (/v1/chat/completions)
  const rOpenai = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 220, forceStatus: 429, forceMessage: 'Rate limit after slow peek' }),
    },
    body: JSON.stringify({ model: 'gemini-3-pro-high', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rOpenai.status, 200, '已超 15s 预提交过 200 头');
  const txtOpenai = await rOpenai.text();
  assert.ok(txtOpenai.includes(': keep-alive\n\n'));
  assert.match(txtOpenai, /"error":\{"message":"Rate limit after slow peek","type":"rate_limited","code":429\}/);
  assert.ok(txtOpenai.endsWith('data: [DONE]\n\n'));

  // 2) Anthropic Claude 协议 (/v1/messages)
  const rClaude = await fetch(baseUrl + '/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 220, forceStatus: 503, forceMessage: 'Model overloaded' }),
    },
    body: JSON.stringify({ model: 'claude-sonnet-4-6', stream: true, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rClaude.status, 200);
  const txtClaude = await rClaude.text();
  assert.ok(txtClaude.includes(': keep-alive\n\n'));
  assert.match(txtClaude, /event: error\ndata: \{"type":"error","error":\{"type":"overloaded_error","message":"Model overloaded"\}\}\n\n$/);

  // 3) Gemini 原生协议 (/v1beta/models/...:streamGenerateContent)
  const rGemini = await fetch(baseUrl + '/v1beta/models/gemini-3-pro-high:streamGenerateContent?alt=sse', {
    method: 'POST',
    headers: {
      'x-goog-api-key': privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 220, forceStatus: 429, forceMessage: 'Gemini resource exhausted' }),
    },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
  });
  assert.equal(rGemini.status, 200);
  const txtGemini = await rGemini.text();
  assert.ok(txtGemini.includes(': keep-alive\n\n'));
  assert.match(txtGemini, /data: \{"error":\{"code":429,"message":"Gemini resource exhausted","status":"RESOURCE_EXHAUSTED"\}\}\n\n$/);

  // 校验 usage 表记录的是上游真实 429 状态码而非 200
  const lastLog = db.one('SELECT status, result FROM usage WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId)!;
  assert.equal(lastLog.status, 429);
  assert.equal(lastLog.result, 'quota');
});

test('收到 200 OK 后流静默超 keepaliveMs 自动补发心跳；agy CLI 与 alt=json 自动跳过注释帧', async () => {
  // 1) /v1beta 流式第 1 帧与第 2 帧之间静默 260ms（> 120ms）-> 自动在两帧之间插入 ": keep-alive\n\n"
  const rIdle = await fetch(baseUrl + '/v1beta/models/gemini-3-pro-high:streamGenerateContent?alt=sse', {
    method: 'POST',
    headers: {
      'x-goog-api-key': privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 10, chunkGapMs: 260 }),
    },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'run long tool' }] }] }),
  });
  assert.equal(rIdle.status, 200);
  const txtIdle = await rIdle.text();
  const idxFirst = txtIdle.indexOf('Hello ');
  const idxKeepalive = txtIdle.indexOf(': keep-alive\n\n');
  const idxSecond = txtIdle.indexOf('from ka_owner@example.com');
  assert.ok(idxFirst >= 0 && idxKeepalive > idxFirst && idxSecond > idxKeepalive, `应在两段数据之间补发空闲心跳，实际: ${JSON.stringify(txtIdle)}`);

  // 2) User-Agent 为拒绝注释帧的 agy CLI 时，即使慢首包或静默也绝不写入 ": keep-alive"
  const rAgyCli = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'User-Agent': 'agy/1.2.3 darwin-arm64',
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 240, chunkGapMs: 200 }),
    },
    body: JSON.stringify({ model: 'gemini-3-flash', stream: true, messages: [{ role: 'user', content: 'cli call' }] }),
  });
  assert.equal(rAgyCli.status, 200);
  const txtCli = await rAgyCli.text();
  assert.ok(!txtCli.includes(': keep-alive'), 'agy CLI 请求严禁注入 SSE 注释心跳帧');

  // 3) alt=json 慢请求在 T > keepaliveMs 后报错仍返回真实 429 状态码（不误发 SSE 200）
  const rAltJson = await fetch(baseUrl + '/v1beta/models/gemini-3-flash:streamGenerateContent?alt=json', {
    method: 'POST',
    headers: {
      'x-goog-api-key': privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 220, forceStatus: 429, forceMessage: 'alt=json 429' }),
    },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'json mode' }] }] }),
  });
  assert.equal(rAltJson.status, 429);
});

test('响应头 x-account-email 二次防串号熔断器：一旦上游越界回传他人邮箱，0 字节业务数据泄露并瞬间锁死网关', async () => {
  gw.resetBreaker();
  assert.equal(gw.breakerState().tripped, false);

  // 1) 非流式请求越界：立即 destroy 上游并返回 503，绝不透传任何响应体内容
  const rSync = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ spoofAccountEmail: 'other_tenant@example.com' }),
    },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'test leak' }] }),
  });
  assert.equal(rSync.status, 503);
  const txtSync = await rSync.text();
  assert.ok(!txtSync.includes('other_tenant@example.com'), `严禁向客户端泄露越界响应内容: ${txtSync}`);
  assert.equal(gw.breakerState().tripped, true, '越界后必须立即触发全局熔断器');
  assert.equal(gw.breakerState().reason, 'allow_violation');
  assert.equal(db.one('SELECT kind FROM alarms ORDER BY id DESC LIMIT 1')?.kind, 'allow_violation');

  // 2) 熔断生效期间，后续任何请求均被立即 503 阻断
  const rBlocked = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + privKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'blocked' }] }),
  });
  assert.equal(rBlocked.status, 503);

  // 复位熔断器以测试 T > keepaliveMs 预心跳后的流式越界熔断
  gw.resetBreaker();
  assert.equal(gw.breakerState().tripped, false);

  try {
    // 3) 流式 T > keepaliveMs（已提前刷出 200 和 ": keep-alive"）后上游越界回传他人邮箱：
    //    必须立即截断上游流，仅输出标准 SSE error 帧并关闭，0 个上游业务 token 泄露！
    const rSlowSpoof = await fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + privKey,
        'Content-Type': 'application/json',
        'X-Mock-Scenario': JSON.stringify({ delayHeadMs: 220, spoofAccountEmail: 'other_tenant@example.com' }),
      },
      body: JSON.stringify({ model: 'gemini-3-flash', stream: true, messages: [{ role: 'user', content: 'slow leak test' }] }),
    });
    assert.equal(rSlowSpoof.status, 200);
    const txtSlow = await rSlowSpoof.text();
    assert.ok(txtSlow.includes(': keep-alive\n\n'));
    assert.match(txtSlow, /安全校验拦截：检测到上游账号越界/);
    assert.ok(!txtSlow.includes('other_tenant@example.com'), `流式慢首包越界也必须 0 字节业务数据泄露: ${txtSlow}`);
    assert.ok(!txtSlow.includes('Hi '), `严禁写出任何上游 delta chunk: ${txtSlow}`);
    assert.equal(gw.breakerState().tripped, true);
  } finally {
    // 测试完毕复位熔断器
    gw.resetBreaker();
  }
});

test('客户端中途主动断开连接：立即 abort 上游 AGM 请求、清除保活定时器并记录 499', async () => {
  const activeNow = () => mockAgm.state.activeInferences;
  const beforeAborted = mockAgm.state.abortedInferences;
  assert.equal(activeNow(), 0);

  const ac = new AbortController();
  const reqPromise = fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + privKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ hangForever: true }),
    },
    body: JSON.stringify({ model: 'gemini-3-pro-high', stream: true, messages: [{ role: 'user', content: 'hang me' }] }),
    signal: ac.signal,
  }).catch((e) => e);

  // 等待请求抵达共享总 AGM
  for (let i = 0; i < 40; i++) {
    if (activeNow() === 1) break;
    await util.sleep(20);
  }
  assert.equal(activeNow(), 1);

  // 客户端主动中断连接
  ac.abort();
  await reqPromise;

  // 等待网关 close 事件传播销毁发往总 AGM 的上游请求
  for (let i = 0; i < 40; i++) {
    if (activeNow() === 0) break;
    await util.sleep(20);
  }

  assert.equal(activeNow(), 0, '客户端断开后发往 AGM 的上游请求必须立即销毁');
  assert.equal(mockAgm.state.abortedInferences, beforeAborted + 1);

  const lastRow = db.one('SELECT status, result, reason FROM usage WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId)!;
  assert.equal(lastRow.status, 499);
  assert.equal(lastRow.result, 'client');
  assert.equal(lastRow.reason, '客户端断开');
});
