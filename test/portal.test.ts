// 小锅饭门户全链路端到端集成测试：单共享总 AGM 多租户强隔离、并发零串号、OAuth/RT 串行防抢绑、单号代理增量合并、封禁挂起/休眠毫秒唤醒与 VIP 骨头闭环
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { writeZip, readZip } from '../src/zip.ts';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let dataDir = '';
let base = '';
let mockAgm: MockAGMHandle;
let portal: ChildProcess;

class Client {
  cookie = '';
  async req(method: string, path: string, body?: unknown, rawHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { 'X-Portal-CSRF': '1', ...rawHeaders };
    if (this.cookie) headers.cookie = this.cookie;
    let payload: BodyInit | undefined;
    if (Buffer.isBuffer(body)) {
      payload = new Uint8Array(body);
      headers['Content-Type'] ||= 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] ||= 'application/json';
    }
    const r = await fetch(base + path, { method, headers, body: payload });
    for (const c of r.headers.getSetCookie()) {
      if (c.startsWith('agy_sid=')) this.cookie = c.split(';')[0];
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const text = buf.toString('utf8');
    let data: any = text;
    try { data = JSON.parse(text); } catch {}
    return { status: r.status, data, buf, headers: r.headers };
  }
  async login(discordId: string, name: string, admin = false) {
    const r = await this.req('POST', '/api/dev-login', { discordId, name, admin });
    assert.equal(r.status, 200);
    return this;
  }
}

const alice = new Client(); // 管理员
const bob = new Client();   // 普通用户
let aliceId = 0;
let bobId = 0;
let aliceKey = '';
let bobKey = '';
let aliceAcc1 = '';
let bobAcc1 = '';

before(async () => {
  mockAgm = await startMockAGM();
  // 在共享总 AGM 预置一枚站长在 :8890 原生后台自用的未认领账号 + 一条原生手动代理配置
  mockAgm.seedAccount({ id: 'acc_boss_private', email: 'boss_private@example.com' });
  mockAgm.state.guiConfig.proxy.proxy_pool = {
    enabled: true,
    auto_failover: false,
    strategy: 'priority',
    health_check_interval: 300,
    proxies: [
      {
        id: 'manual-hk-1',
        name: '站长自用香港专线',
        url: 'http://127.0.0.1:17890',
        auth: null,
        enabled: true,
        priority: 1,
        tags: ['manual'],
        max_accounts: 0,
        health_check_url: null,
        last_check_time: null,
        is_healthy: true,
        latency: 25,
      },
    ],
    account_bindings: {
      acc_boss_private: 'manual-hk-1',
    },
  };

  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-e2e-'));
  // 预置 3 条出口节点（2 条普通节点 + 1 条 VIP 专线节点）
  writeFileSync(
    join(dataDir, 'exit-nodes.json'),
    JSON.stringify([
      { id: 'us-pub-1', name: '节点 1 · 洛杉矶', airport: 'Pub', port: 18001, ip: '198.51.100.1', proxyUrl: 'http://127.0.0.1:18001', group: 'EXIT-1', vip: false },
      { id: 'us-pub-2', name: '节点 2 · 西雅图', airport: 'Pub', port: 18002, ip: '198.51.100.2', proxyUrl: 'http://127.0.0.1:18002', group: 'EXIT-2', vip: false },
      { id: 'us-vip-1', name: 'VIP 1 · 圣何塞家宽', airport: 'VIP', port: 18099, ip: '198.51.100.99', proxyUrl: 'http://127.0.0.1:18099', group: 'VIP-1', vip: true },
    ], null, 2),
  );

  const port = 21000 + Math.floor(Math.random() * 500);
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
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/healthz')).ok) break; } catch {}
    await sleep(80);
  }
  await alice.login('100001', 'alice', true);
  await bob.login('100002', 'bob', false);
  aliceId = Number((await alice.req('GET', '/api/me')).data.id);
  bobId = Number((await bob.req('GET', '/api/me')).data.id);
});

after(async () => {
  if (portal && portal.exitCode === null) {
    const exited = new Promise<void>((r) => portal.once('exit', () => r()));
    portal.kill('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
  }
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('CSRF 防护、公开配置与个人中心设置（禁止切换至已下线的 shared 池）', async () => {
  const noCsrf = await fetch(base + '/api/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ discordId: '999', name: 'x' }),
  });
  assert.equal(noCsrf.status, 403);

  const crossOrigin = await fetch(base + '/api/me', {
    method: 'PATCH',
    headers: { Cookie: alice.cookie, 'X-Portal-CSRF': '1', Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ rotation: 'performance' }),
  });
  assert.equal(crossOrigin.status, 403);

  const cfg = (await alice.req('GET', '/api/config')).data;
  assert.equal(cfg.agm, true);
  assert.equal(cfg.signedIn, true);

  assert.equal((await alice.req('PATCH', '/api/me', { defaultPool: 'shared' })).status, 400);
  assert.equal((await alice.req('PATCH', '/api/me', { defaultPool: 'private', inputLimit: 500000, rotation: 'balance' })).status, 200);
  const me = (await alice.req('GET', '/api/me')).data;
  assert.equal(me.defaultPool, 'private');
  assert.equal(me.inputLimit, 500000);
  assert.equal(me.rotation, 'balance');
});

test('历史旧 CPA 遗留记录与共享总池未认领账号隔离：不报错崩溃、不泄露未认领账号、不破坏存量骨头与账号表', async () => {
  const db = new DatabaseSync(join(dataDir, 'portal.db'));
  db.prepare(
    "INSERT INTO accounts(auth_id, owner_id, email, shared, backend, created_at) VALUES('antigravity-legacy@gmail.com.json', ?, 'legacy@gmail.com', 1, NULL, ?)",
  ).run(aliceId, Date.now() - 86400_000);
  db.prepare('INSERT OR REPLACE INTO fun_wallet(user_id, bones) VALUES(?, 120)').run(aliceId);
  db.close();

  const me = (await alice.req('GET', '/api/me')).data;
  assert.equal(me.oldAccounts, 1, '应准确统计历史旧 CPA 凭证数');

  // 即使总池已有 acc_boss_private，Alice 与 Bob 的个人列表在未绑定前都必须严格为空
  assert.deepEqual((await alice.req('GET', '/api/accounts')).data, []);
  assert.deepEqual((await bob.req('GET', '/api/accounts')).data, []);

  const dbCheck = new DatabaseSync(join(dataDir, 'portal.db'), { readOnly: true });
  const oldRow = dbCheck.prepare("SELECT * FROM accounts WHERE auth_id = 'antigravity-legacy@gmail.com.json'").get() as any;
  const wallet = dbCheck.prepare('SELECT bones FROM fun_wallet WHERE user_id = ?').get(aliceId) as any;
  dbCheck.close();
  assert.ok(oldRow);
  assert.equal(wallet.bones, 120);
});

test('多租户凭证生命周期、OAuth/RT/Upload 串行防抢绑（含保护总池未认领号与停用态）及跨用户越权硬拦截', async () => {
  // 0. 回归验证：即使 AGM 内存中残留未完成的 antigravity_gcp（884354919052-...）授权流，门户发起 OAuth 也必须切回标准客户端（1071006060591-...）
  const staleGcpRes = await fetch(`${mockAgm.baseUrl}/api/accounts/oauth/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mockAgm.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ oauth_client_key: 'antigravity_gcp' }),
  });
  const staleGcpUrl = new URL((await staleGcpRes.json() as any).url);
  assert.ok((staleGcpUrl.searchParams.get('client_id') || '').startsWith('884354919052-'));

  // 1. Alice 通过 OAuth（prepare -> submit-code 空响应 -> complete）绑定自有账号
  const oa = await alice.req('POST', '/api/accounts/oauth');
  assert.equal(oa.status, 200);
  assert.ok(oa.data.url && oa.data.state);
  const oaUrl = new URL(oa.data.url);
  assert.ok((oaUrl.searchParams.get('client_id') || '').startsWith('1071006060591-'), '必须强制使用标准反重力 OAuth 客户端');
  assert.notEqual(oa.data.state, staleGcpUrl.searchParams.get('state'), '不得复用残留的 GCP OAuth state');
  assert.equal((await alice.req('GET', `/api/accounts/oauth/${oa.data.state}`)).data.status, 'wait');

  const cbUrl = `http://localhost:19876/oauth-callback?code=alice_oauth_one&state=${encodeURIComponent(oa.data.state)}`;
  const cbRes = await alice.req('POST', '/api/accounts/oauth/callback', { state: oa.data.state, url: cbUrl });
  assert.equal(cbRes.status, 200);
  assert.equal(cbRes.data.status, 'ok');
  aliceAcc1 = cbRes.data.account;

  // Alice 本人重新授权同一邮箱 -> 允许更新并返回 reauthorized
  const oaRe = await alice.req('POST', '/api/accounts/oauth');
  const cbRe = await alice.req('POST', '/api/accounts/oauth/callback', {
    state: oaRe.data.state,
    url: `http://localhost:19876/oauth-callback?code=alice_oauth_one&state=${encodeURIComponent(oaRe.data.state)}`,
  });
  assert.equal(cbRe.data.status, 'ok');
  assert.equal(cbRe.data.message, 'reauthorized');

  // 2. 防抢绑测试 A：Bob 试图通过 OAuth 抢绑 Alice 的邮箱 -> 拦截返回 duplicate，Alice 账号完好
  const oaBob1 = await bob.req('POST', '/api/accounts/oauth');
  const cbDupAlice = await bob.req('POST', '/api/accounts/oauth/callback', {
    state: oaBob1.data.state,
    url: `http://localhost:19876/oauth-callback?code=alice_oauth_one&state=${encodeURIComponent(oaBob1.data.state)}`,
  });
  assert.equal(cbDupAlice.data.status, 'duplicate');
  assert.equal((await bob.req('GET', '/api/accounts')).data.length, 0);
  assert.equal(mockAgm.state.accounts.has(aliceAcc1), true, '严禁误删原主人在总池中的账号');

  // 3. 防抢绑测试 B：Bob 试图通过 OAuth 与 RT 抢绑总池中站长自用的未认领号 boss_private@example.com -> 拒绝且不误删站长号
  const oaBob2 = await bob.req('POST', '/api/accounts/oauth');
  const cbDupBoss = await bob.req('POST', '/api/accounts/oauth/callback', {
    state: oaBob2.data.state,
    url: `http://localhost:19876/oauth-callback?code=boss_private@example.com&state=${encodeURIComponent(oaBob2.data.state)}`,
  });
  assert.equal(cbDupBoss.data.status, 'duplicate');
  const rtDupBoss = await bob.req('POST', '/api/accounts/refresh-token', {
    tokens: '1//rt_boss_private_1234567890123456',
  });
  assert.equal(rtDupBoss.data.results[0].ok, false);
  assert.equal(rtDupBoss.data.results[0].error, 'duplicate');
  assert.equal(mockAgm.state.accounts.has('acc_boss_private'), true, '站长在总池自用的未认领号必须 100% 完好保留');

  // 4. 防抢绑测试 C：Alice 先手动停用自己的账号，Bob 再用同邮箱 RT / JSON 上传撞击 -> 拒绝且 Alice 停用状态不被偷偷唤醒
  await alice.req('PATCH', `/api/accounts/${encodeURIComponent(aliceAcc1)}`, { active: false });
  assert.equal(mockAgm.state.accounts.get(aliceAcc1).disabled, true);

  const rtHitAlice = await bob.req('POST', '/api/accounts/refresh-token', {
    tokens: '1//rt_alice_oauth_one_1234567890123456',
  });
  assert.equal(rtHitAlice.data.results[0].ok, false);
  assert.equal(rtHitAlice.data.results[0].error, 'duplicate');
  assert.equal(mockAgm.state.accounts.get(aliceAcc1).disabled, true, '被撞击后原主人的停用态必须严格保持不变');

  const upHitAlice = await bob.req('POST', '/api/accounts/upload?name=steal.json', Buffer.from(JSON.stringify({
    type: 'antigravity',
    email: 'alice_oauth_one@example.com',
    refresh_token: '1//rt_alice_oauth_one_9999999999999999',
  })));
  assert.equal(upHitAlice.data.results[0].ok, false);
  assert.equal(upHitAlice.data.results[0].error, 'duplicate');

  // 恢复启用 Alice 账号
  await alice.req('PATCH', `/api/accounts/${encodeURIComponent(aliceAcc1)}`, { name: '主力一队', active: true });

  // 5. Alice 与 Bob 同时并发执行凭证导入，验证串行认领锁零交叉混淆
  const zipPayload = writeZip([
    {
      name: 'a2.json',
      data: Buffer.from(JSON.stringify({ type: 'antigravity', email: 'alice_zip@example.com', refresh_token: '1//rt_alice_zip_1234567890123456' })),
    },
  ]);
  const [upZip, rtBob] = await Promise.all([
    alice.req('POST', '/api/accounts/upload?name=batch.zip', zipPayload),
    bob.req('POST', '/api/accounts/refresh-token', {
      tokens: '1//invalid_bad_token_1234567890123456\n1//rt_bob_main_1234567890123456',
    }),
  ]);
  assert.equal(upZip.status, 200);
  assert.equal(upZip.data.results[0].ok, true);
  const aliceAcc2 = upZip.data.results[0].account;

  assert.equal(rtBob.status, 200);
  assert.equal(rtBob.data.results[0].ok, false);
  assert.equal(rtBob.data.results[1].ok, true);
  bobAcc1 = rtBob.data.results[1].account;

  // 各自列表严格只看到自己的凭证
  const listAlice = (await alice.req('GET', '/api/accounts')).data;
  const listBob = (await bob.req('GET', '/api/accounts')).data;
  assert.deepEqual(listAlice.map((x: any) => x.id).sort(), [aliceAcc1, aliceAcc2].sort());
  assert.deepEqual(listBob.map((x: any) => x.id), [bobAcc1]);

  // 6. 跨用户越权 API 操作硬拦截：Bob 试图修改、刷配额、测模型、删除或导出 Alice 的账号全部拒绝
  assert.equal((await bob.req('PATCH', `/api/accounts/${encodeURIComponent(aliceAcc1)}`, { active: false })).status, 404);
  assert.equal((await bob.req('POST', `/api/accounts/${encodeURIComponent(aliceAcc1)}/quota`)).status, 404);
  assert.equal((await bob.req('GET', `/api/accounts/${encodeURIComponent(aliceAcc1)}/models`)).status, 404);
  assert.equal((await bob.req('POST', `/api/accounts/${encodeURIComponent(aliceAcc1)}/models/test`, { model: 'gemini-3-flash' })).status, 404);
  assert.equal((await bob.req('DELETE', `/api/accounts/${encodeURIComponent(aliceAcc1)}`)).status, 404);
  assert.equal((await bob.req('POST', '/api/exits/bind', { kind: 'agm', id: aliceAcc1, nodeId: 'us-pub-1' })).status, 404);
  assert.equal((await bob.req('POST', '/api/accounts/export', { ids: [aliceAcc1], format: 'json' })).status, 404);
  const bobStealExp = await bob.req('POST', '/api/accounts/export', { ids: [aliceAcc1, bobAcc1], format: 'json' });
  assert.equal(bobStealExp.status, 200);
  assert.equal(bobStealExp.data.email, 'bob_main@example.com', '混合导出请求必须严格剔除不属于调用者的账号，仅返回其本人单个对象');

  // 7. Alice 正常导出 ZIP、刷配额频控、测模型与删号
  const expZip = await alice.req('POST', '/api/accounts/export', { ids: [aliceAcc1, aliceAcc2], format: 'zip' });
  assert.equal(expZip.status, 200);
  assert.equal(readZip(expZip.buf).length, 2);

  assert.equal((await alice.req('POST', `/api/accounts/${encodeURIComponent(aliceAcc1)}/quota`)).status, 200);
  assert.equal((await alice.req('POST', `/api/accounts/${encodeURIComponent(aliceAcc1)}/quota`)).status, 429);

  const mt = await alice.req('POST', `/api/accounts/${encodeURIComponent(aliceAcc1)}/models/test`, { model: 'gemini-3-flash' });
  assert.equal(mt.status, 200);
  assert.equal(mt.data.ok, true);

  assert.equal((await alice.req('DELETE', `/api/accounts/${encodeURIComponent(aliceAcc2)}`)).status, 200);
  assert.equal((await alice.req('GET', '/api/accounts')).data.length, 1);
});

test('多用户共享总 AGM 池 20 并发请求 100% 零串号、无可用允许号绝不回退他人号、封禁挂起与自动休眠毫秒唤醒', async () => {
  assert.equal((await alice.req('POST', '/api/keys', { name: 'bad', pool: 'shared' })).status, 400);

  aliceKey = (await alice.req('POST', '/api/keys', { name: 'alice-priv' })).data.key;
  bobKey = (await bob.req('POST', '/api/keys', { name: 'bob-priv', pool: 'private' })).data.key;

  mockAgm.state.seenSessionIds.length = 0;

  // 1. 20 路并发交替请求（10 路 Alice + 10 路 Bob）同时打向单共享总 AGM
  const tasks = Array.from({ length: 20 }, (_, idx) => {
    const isAlice = idx % 2 === 0;
    const key = isAlice ? aliceKey : bobKey;
    const expectedEmail = isAlice ? 'alice_oauth_one@example.com' : 'bob_main@example.com';
    return fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-3-flash',
        stream: idx % 4 >= 2, // 一半非流式、一半 SSE 流式并发混跑
        messages: [{ role: 'user', content: `same prompt anchor ${idx % 2}` }],
      }),
    }).then(async (r) => {
      assert.equal(r.status, 200);
      const txt = await r.text();
      assert.ok(txt.includes(expectedEmail), `第 ${idx} 路请求必须命中 ${expectedEmail}，实际: ${txt}`);
      const forbiddenEmail = isAlice ? 'bob_main@example.com' : 'alice_oauth_one@example.com';
      assert.ok(!txt.includes(forbiddenEmail) && !txt.includes('boss_private@example.com'), `零串号断言失败: ${txt}`);
    });
  });
  await Promise.all(tasks);

  // 验证会话粘性键已强制加上 u<userId>: 用户隔离前缀，即便相同 prompt 也绝不跨用户碰撞
  assert.ok(mockAgm.state.seenSessionIds.some((s) => s.startsWith(`u${aliceId}:`)));
  assert.ok(mockAgm.state.seenSessionIds.some((s) => s.startsWith(`u${bobId}:`)));

  // 2. 无可用允许号绝不回退他人号：停用 Alice 的唯一凭证（此时池内 Bob 号与站长号均在线可用！）
  await alice.req('PATCH', `/api/accounts/${encodeURIComponent(aliceAcc1)}`, { active: false });
  const rNoFallback = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + aliceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'must not fallback' }] }),
  });
  assert.equal(rNoFallback.status, 503, '自己名下无启用凭证时必须返回 503，绝不可回退借用他人号');
  await alice.req('PATCH', `/api/accounts/${encodeURIComponent(aliceAcc1)}`, { active: true });

  // 3. 管理员封禁用户（模拟退群/封禁挂起）：自动停用其 AGM 凭证并拦截 Key，解封后自动恢复启用
  assert.equal((await alice.req('PATCH', `/api/admin/users/${bobId}`, { active: false })).status, 200);
  assert.equal(mockAgm.state.accounts.get(bobAcc1).disabled, true, '封禁用户后其 AGM 凭证必须自动停用挂起');
  const rSuspended = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bobKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'am i suspended' }] }),
  });
  assert.equal(rSuspended.status, 401);

  assert.equal((await alice.req('PATCH', `/api/admin/users/${bobId}`, { active: true })).status, 200);
  await bob.login('100002', 'bob', false); // 封禁会清理旧登录态，解封后重新登录获取有效 Cookie
  assert.equal(mockAgm.state.accounts.get(bobAcc1).disabled, false, '解封用户后其挂起凭证必须自动恢复启用');

  // 4. 自动休眠凭证按需毫秒级唤醒：将 Bob 凭证置为自动休眠态（disabled=true + sleep_at IS NOT NULL），发请求立即唤醒成功
  mockAgm.patchAccount(bobAcc1, { disabled: true, proxy_disabled: true });
  const db = new DatabaseSync(join(dataDir, 'portal.db'));
  db.prepare('UPDATE accounts SET sleep_at = ? WHERE auth_id = ?').run(Date.now() - 3600_000, bobAcc1);
  db.close();

  const rAutoWake = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bobKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'wake me up' }] }),
  });
  assert.equal(rAutoWake.status, 200, '处于自动休眠态的凭证应在收到请求时毫秒级唤醒成功');
  assert.match((await rAutoWake.json()).choices[0].message.content, /bob_main@example\.com/);
  assert.equal(mockAgm.state.accounts.get(bobAcc1).disabled, false);
});

test('单号出口代理按 account_id 并发增量合并（保留他人与站长手动配置）及游乐场骨头兑换 VIP 扣次/退款闭环', async () => {
  // 1. Alice 与 Bob 同时并发绑定各自账号的出口节点，验证互斥锁增量合并：绝不互相覆盖、绝不清空站长的 manual-hk-1
  const [bAlice, bBob] = await Promise.all([
    alice.req('POST', '/api/exits/bind', { kind: 'agm', id: aliceAcc1, nodeId: 'us-pub-1' }),
    bob.req('POST', '/api/exits/bind', { kind: 'agm', id: bobAcc1, nodeId: 'us-pub-2' }),
  ]);
  assert.equal(bAlice.status, 200);
  assert.equal(bBob.status, 200);

  const pool1 = mockAgm.state.guiConfig.proxy.proxy_pool;
  assert.equal(pool1.enabled, true);
  assert.equal(pool1.auto_failover, false);
  assert.equal(pool1.account_bindings[aliceAcc1], 'portal:us-pub-1');
  assert.equal(pool1.account_bindings[bobAcc1], 'portal:us-pub-2');
  assert.equal(pool1.account_bindings.acc_boss_private, 'manual-hk-1', '站长手动账号绑定必须无损保留');
  assert.ok(pool1.proxies.some((p: any) => p.id === 'manual-hk-1' && p.url === 'http://127.0.0.1:17890'));
  assert.ok(pool1.proxies.some((p: any) => p.id === 'portal:us-pub-1' && p.url === 'http://127.0.0.1:18001'));
  assert.ok(pool1.proxies.some((p: any) => p.id === 'portal:us-pub-2' && p.url === 'http://127.0.0.1:18002'));

  // 2. 未兑换 VIP 次数前禁止绑定 VIP 节点
  assert.equal((await alice.req('POST', '/api/exits/bind', { kind: 'agm', id: aliceAcc1, nodeId: 'us-vip-1' })).status, 400);

  // 3. 关闭管理员无限骨头开关后，用游乐场骨头兑换 1 次 VIP 额度（扣 20 🦴）
  await alice.req('POST', '/api/fun/inf');
  const beforeBones = Number((await alice.req('GET', '/api/fun')).data.wallet.bones);
  assert.ok(beforeBones >= 120);
  const redeem = await alice.req('POST', '/api/fun/vip-redeem', { count: 1 });
  assert.equal(redeem.status, 200);
  assert.equal(redeem.data.vipQuota, 1);
  assert.equal(redeem.data.bones, beforeBones - 20);

  // 4. Alice 切换绑定 VIP 节点：旧的孤立节点 portal:us-pub-1 自动清理回收，Bob 与站长绑定不受影响
  assert.equal((await alice.req('POST', '/api/exits/bind', { kind: 'agm', id: aliceAcc1, nodeId: 'us-vip-1' })).status, 200);
  const pool2 = mockAgm.state.guiConfig.proxy.proxy_pool;
  assert.equal(pool2.account_bindings[aliceAcc1], 'portal:us-vip-1');
  assert.equal(pool2.account_bindings[bobAcc1], 'portal:us-pub-2');
  assert.equal(pool2.account_bindings.acc_boss_private, 'manual-hk-1');
  assert.ok(!pool2.proxies.some((p: any) => p.id === 'portal:us-pub-1'), '无引用的 portal:* 代理条目应自动回收以防直连账号误抓');

  // 5. 当上游报错（503）时，预扣的 VIP 次数自动退回，绝不白扣
  const rFail = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + aliceKey,
      'Content-Type': 'application/json',
      'X-Mock-Scenario': JSON.stringify({ forceStatus: 503, forceMessage: 'temporary upstream error' }),
    },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rFail.status, 503);
  assert.equal((await alice.req('GET', '/api/exits')).data.vipQuota, 1, '上游失败时必须自动退回 VIP 次数');

  // 6. 上游成功（200）时扣减 1 次 VIP 额度；额度归零后再次调用返回 402 vip_quota_empty
  const rOk = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + aliceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rOk.status, 200);
  assert.equal((await alice.req('GET', '/api/exits')).data.vipQuota, 0);

  const rEmpty = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + aliceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-3-flash', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(rEmpty.status, 402);

  // 7. Alice 解绑切回本机直连，验证 Bob 与站长绑定依旧完好保留
  assert.equal((await alice.req('POST', '/api/exits/bind', { kind: 'agm', id: aliceAcc1, nodeId: '' })).status, 200);
  const pool3 = mockAgm.state.guiConfig.proxy.proxy_pool;
  assert.equal(pool3.account_bindings[aliceAcc1], undefined);
  assert.equal(pool3.account_bindings[bobAcc1], 'portal:us-pub-2');
  assert.equal(pool3.account_bindings.acc_boss_private, 'manual-hk-1');
});

test('仪表盘总览、流量隐私隔离、用量统计与管理后台熔断器状态/重置接口', async () => {
  const ov = await alice.req('GET', '/api/overview');
  assert.equal(ov.status, 200);
  assert.equal(ov.data.potAccounts, 1);
  assert.equal(ov.data.potEnabled, 1);
  assert.ok(ov.data.dash.counts.total >= 2); // 管理员视角汇总门户已登记账号（不含未认领站长号）

  // 普通用户 Bob 的流量日志绝不泄露 Alice 的请求与邮箱
  const bobTr = await bob.req('GET', '/api/traffic');
  assert.equal(bobTr.status, 200);
  assert.ok(!JSON.stringify(bobTr.data).includes('alice_oauth_one@example.com'));

  const st = await alice.req('GET', '/api/stats?range=7d&scope=all');
  assert.equal(st.status, 200);
  assert.ok(st.data.totals.req >= 20);

  const admUsage = await alice.req('GET', '/api/admin/usage');
  assert.equal(admUsage.status, 200);
  assert.equal(admUsage.data.breaker.tripped, false);
  assert.ok(Array.isArray(admUsage.data.alarms));

  const rst = await alice.req('POST', '/api/admin/breaker/reset');
  assert.equal(rst.status, 200);
  assert.equal(rst.data.ok, true);
  assert.equal(rst.data.breaker.tripped, false);

  const botChat = await alice.req('GET', '/api/admin/botchat');
  assert.equal(botChat.status, 200);
  assert.equal(botChat.data.sources[0].id, 'agm');
});

test('旧 AGM 企业接口已下线，AGY OAuth 统一走个人标准授权', async () => {
  const start = await bob.req('POST', '/api/accounts/oauth');
  assert.equal(start.status, 200);
  assert.ok(String(start.data.url).includes('1071006060591-tmhssin2h21lcre235vtolojh4g403ep'));
  assert.equal(start.data.clientKey, undefined);

  const removed = await alice.req('POST', '/api/accounts/any-id/project-id', { projectId: 'x' });
  assert.equal(removed.status, 404);
});

test('管理员可加载机器人站外 API 模型列表（支持草稿试拉、留空复用已存密钥与错误提示）', async () => {
  const { createServer } = await import('node:http');
  let lastAuth = '';
  let lastPath = '';
  const mockApi = createServer((req, res) => {
    lastAuth = String(req.headers.authorization || '');
    lastPath = String(req.url || '');
    if (lastAuth !== 'Bearer sk-good-bot') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      data: [
        { id: 'deepseek-v4-flash' },
        { id: 'claude-sonnet-4-5' },
        { id: 'deepseek-v4-flash' },
      ],
    }));
  });
  await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockApi.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/v1`;

  try {
    // 非管理员禁止调用
    const denied = await bob.req('POST', '/api/admin/botchat/models', { url: base, key: 'sk-good-bot' });
    assert.equal(denied.status, 403);

    // 未保存前直接传入地址（即使带 /models 后缀）和密钥可正常拉取并去重排序
    const loaded = await alice.req('POST', '/api/admin/botchat/models', { url: base + '/models', key: 'sk-good-bot' });
    assert.equal(loaded.status, 200);
    assert.deepEqual(loaded.data.models, ['claude-sonnet-4-5', 'deepseek-v4-flash']);
    assert.equal(lastPath, '/v1/models');

    // 上游返回 401 时透出可读中文提示
    const badKey = await alice.req('POST', '/api/admin/botchat/models', { url: base, key: 'sk-wrong' });
    assert.equal(badKey.status, 502);
    assert.match(String(badKey.data.message || ''), /HTTP 401.*invalid api key/);

    // 保存站外配置后，留空密钥可自动复用已保存密钥
    const saved = await alice.req('PUT', '/api/admin/botchat', {
      source: 'external',
      model: 'deepseek-v4-flash',
      external: { url: base, key: 'sk-good-bot' },
    });
    assert.equal(saved.status, 200);

    const reused = await alice.req('POST', '/api/admin/botchat/models', { url: base, key: '' });
    assert.equal(reused.status, 200);
    assert.deepEqual(reused.data.models, ['claude-sonnet-4-5', 'deepseek-v4-flash']);
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test('外站 API 号池与「嫖一点」共享密钥全链路（保存/拉模型/白名单/故障转移/停用拦截）', async () => {
  const { createServer } = await import('node:http');
  let failPrimary = false;
  let lastPrimaryHeaders: Record<string, unknown> = {};
  const primary = createServer(async (req, res) => {
    lastPrimaryHeaders = req.headers;
    if (req.headers.authorization !== 'Bearer sk-ext-primary') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad primary key' } }));
      return;
    }
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-5-mini' }, { id: 'secret-only' }] }));
      return;
    }
    if (failPrimary) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'primary overloaded' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-ext-1',
      model: 'gpt-5-mini',
      choices: [{ message: { role: 'assistant', content: 'from-primary' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }));
  });
  const backup = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer sk-ext-backup') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad backup key' } }));
      return;
    }
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-5-mini' }] }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-ext-2',
      model: 'gpt-5-mini',
      choices: [{ message: { role: 'assistant', content: 'from-backup' } }],
      usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
    }));
  });
  await Promise.all([
    new Promise<void>((r) => primary.listen(0, '127.0.0.1', () => r())),
    new Promise<void>((r) => backup.listen(0, '127.0.0.1', () => r())),
  ]);
  const pUrl = `http://127.0.0.1:${(primary.address() as { port: number }).port}/v1`;
  const bUrl = `http://127.0.0.1:${(backup.address() as { port: number }).port}/v1`;

  try {
    // 初始未配置外站 API：externalPool=false，普通用户不能创建「嫖一点」密钥
    const cfg0 = await bob.req('GET', '/api/config');
    assert.equal(cfg0.data.externalPool, false);
    const denyKey = await bob.req('POST', '/api/keys', { pool: 'external' });
    assert.equal(denyKey.status, 400);

    // 普通用户无法访问管理接口
    assert.equal((await bob.req('GET', '/api/admin/external-pool')).status, 403);

    // 管理员草稿试拉模型 + 保存主外站（仅开放 gpt-5-mini）
    const probed = await alice.req('POST', '/api/admin/external-pool/models', { url: pUrl, key: 'sk-ext-primary' });
    assert.equal(probed.status, 200);
    assert.deepEqual(probed.data.models, ['gpt-5-mini', 'secret-only']);

    const added1 = await alice.req('POST', '/api/admin/external-pool', {
      name: '外站主池',
      baseUrl: pUrl,
      apiKey: 'sk-ext-primary',
      enabled: true,
      modelsAllow: ['gpt-5-mini'],
    });
    assert.equal(added1.status, 200);
    assert.equal(added1.data.enabled, true);
    assert.equal(added1.data.item.keyTail, 'mary');

    // 保存后留空密钥再拉取模型（复用已保存加密密钥）
    const reprobe = await alice.req('POST', '/api/admin/external-pool/models', { id: added1.data.item.id });
    assert.equal(reprobe.status, 200);
    assert.deepEqual(reprobe.data.models, ['gpt-5-mini', 'secret-only']);

    // 现在全站用户都能创建「嫖一点」密钥，不传名时默认叫「嫖一点」
    const cfg1 = await bob.req('GET', '/api/config');
    assert.equal(cfg1.data.externalPool, true);
    const piaoKey = await bob.req('POST', '/api/keys', { pool: 'external' });
    assert.equal(piaoKey.status, 200);
    assert.equal(piaoKey.data.pool, 'external');
    assert.equal(piaoKey.data.name, '嫖一点');

    // 拉取模型列表仅露出白名单模型
    const mRes = await fetch(base + '/v1/models', {
      headers: { Authorization: 'Bearer ' + piaoKey.data.key },
    });
    assert.equal(mRes.status, 200);
    const mJson = await mRes.json() as { data: { id: string }[] };
    assert.deepEqual(mJson.data.map((x) => x.id), ['gpt-5-mini']);

    // 请求未开放的模型返回 403
    const blockedRes = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + piaoKey.data.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'secret-only', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(blockedRes.status, 403);

    // 正常调用主池成功并正确替换鉴权头
    const okRes = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + piaoKey.data.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-5-mini', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json() as any;
    assert.equal(okJson.choices[0].message.content, 'from-primary');
    assert.equal(lastPrimaryHeaders.authorization, 'Bearer sk-ext-primary');

    // 增加备用池后，主池 503 自动故障转移到备池
    const added2 = await alice.req('POST', '/api/admin/external-pool', {
      name: '外站备池',
      baseUrl: bUrl,
      apiKey: 'sk-ext-backup',
      enabled: true,
      modelsAllow: ['gpt-5-mini'],
    });
    assert.equal(added2.status, 200);
    failPrimary = true;
    const fbRes = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + piaoKey.data.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-5-mini', messages: [{ role: 'user', content: 'failover' }] }),
    });
    assert.equal(fbRes.status, 200);
    assert.equal(((await fbRes.json()) as any).choices[0].message.content, 'from-backup');

    // 普通用户查流量日志只看到「嫖一点」，不泄露外站名/地址；管理员可见具体外站名称
    const bobLogs = await bob.req('GET', '/api/traffic?pool=external');
    assert.equal(bobLogs.status, 200);
    assert.ok(bobLogs.data.rows.length >= 2);
    assert.equal(bobLogs.data.rows[0].account, '嫖一点');
    const admLogs = await alice.req('GET', '/api/admin/traffic?pool=external');
    assert.equal(admLogs.status, 200);
    assert.match(String(admLogs.data.rows[0].account), /^外站 · /);

    // 停用全部外站后，externalPool=false 且现存密钥请求返回 503
    await alice.req('PUT', `/api/admin/external-pool/${added1.data.item.id}`, { enabled: false });
    await alice.req('PUT', `/api/admin/external-pool/${added2.data.item.id}`, { enabled: false });
    assert.equal((await bob.req('GET', '/api/config')).data.externalPool, false);
    const offRes = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + piaoKey.data.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-5-mini', messages: [{ role: 'user', content: 'off' }] }),
    });
    assert.equal(offRes.status, 503);

    // 清理测试记录
    await alice.req('DELETE', `/api/admin/external-pool/${added1.data.item.id}`);
    await alice.req('DELETE', `/api/admin/external-pool/${added2.data.item.id}`);
  } finally {
    await Promise.all([
      new Promise<void>((r) => primary.close(() => r())),
      new Promise<void>((r) => backup.close(() => r())),
    ]);
  }
});
