// Discord 服务器群昵称优先解析、手动批量同步与权限校验单元测试
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

let dataDir = '';
let baseUrl = '';
let srv: http.Server;
let db: typeof import('../src/db.ts');
let util: typeof import('../src/util.ts');
let auth: typeof import('../src/auth.ts');
let api: typeof import('../src/api.ts');

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-dc-sync-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    COOKIE_SECURE: '0',
    DEV_LOGIN: '1',
  });
  db = await import('../src/db.ts');
  util = await import('../src/util.ts');
  auth = await import('../src/auth.ts');
  api = await import('../src/api.ts');

  const ts = Date.now();
  // 1. 管理员（同时绑定假 Discord ID 与本地账密）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, username, pass_hash, created_at)
     VALUES('100000000000000001', '旧站长名', 'old_admin', 'admin', 1, 'admin', ?, ?)`,
    util.hashPassword('AdminPass123.'),
    ts,
  );
  // 2. 普通 Discord 用户（改了服务器群昵称 + @用户名）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, created_at)
     VALUES('100000000000000002', '测试甲', 'tester_a', 'user', 1, ?)`,
    ts,
  );
  // 3. 兼有本地密码的 Discord 用户（仅改了全局显示名）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, username, pass_hash, created_at)
     VALUES('100000000000000003', '测试乙', 'tester_b', 'user', 1, 'testerb', ?, ?)`,
    util.hashPassword('UserPass123.'),
    ts,
  );
  // 4. 改了群昵称的普通用户
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, created_at)
     VALUES('100000000000000004', '测试丙', 'tester_c', 'user', 1, ?)`,
    ts,
  );
  // 5. 纯本地账密用户（不应调用 Discord 接口）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, username, pass_hash, created_at)
     VALUES('local:localuser', 'localuser', 'localuser', 'user', 1, 'localuser', ?, ?)`,
    util.hashPassword('LocalPass123.'),
    ts,
  );
  // 6. 已停用的 Discord 用户（不应参与活跃同步）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, disabled_reason, created_at)
     VALUES('100000000000000005', '已停用甲', 'disabled_a', 'user', 0, 'discord', ?)`,
    ts,
  );
  // 7. 模拟返回 404 的活跃用户（手动同步不应误封）
  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, created_at)
     VALUES('999888777666555444', '失踪人口', 'ghost_user', 'user', 1, ?)`,
    ts,
  );

  srv = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    try {
      await api.handleAPI(req, res, u);
    } catch (e) {
      util.sendError(res, e);
    }
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  baseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});

after(() => {
  srv?.closeAllConnections?.();
  srv?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('pickDiscordProfile 按 群昵称 > 全局显示名 > @用户名 优先级解析', () => {
  assert.deepEqual(
    auth.pickDiscordProfile({ nick: '测试丙新群名', user: { global_name: '测试丙', username: 'tester_c' } }),
    { name: '测试丙新群名', handle: 'tester_c' },
  );
  assert.deepEqual(
    auth.pickDiscordProfile({ nick: '   ', user: { global_name: '测试乙全局名', username: 'tester_b' } }),
    { name: '测试乙全局名', handle: 'tester_b' },
  );
  assert.deepEqual(
    auth.pickDiscordProfile({ nick: null, user: { global_name: null, username: 'only_handle' } }),
    { name: 'only_handle', handle: 'only_handle' },
  );
  assert.equal(auth.pickDiscordProfile({ nick: '', user: {} }), null);
});

test('syncDiscordUserNames 覆盖管理员与兼本地账密号、跳过纯本地与停用号且不误封 404', async () => {
  const seen: string[] = [];
  const mockMembers: Record<string, { status: number; data: any }> = {
    '100000000000000001': { status: 200, data: { nick: null, user: { global_name: '站长一号', username: 'party_admin' } } },
    '100000000000000002': { status: 200, data: { nick: '新测试甲', user: { global_name: '新测试甲', username: 'tester_a_new' } } },
    '100000000000000003': { status: 200, data: { nick: '', user: { global_name: '测试乙全局名', username: 'tester_b_new' } } },
    '100000000000000004': { status: 200, data: { nick: '测试丙新群名', user: { global_name: '测试丙', username: 'tester_c' } } },
    '999888777666555444': { status: 404, data: { message: 'Unknown Member' } },
  };

  const res = await auth.syncDiscordUserNames({
    delayMs: 0,
    fetchMember: async (did) => {
      seen.push(did);
      return mockMembers[did] || { status: 500, data: null };
    },
  });

  assert.equal(res.total, 5);
  assert.equal(res.updated, 4);
  assert.equal(res.unchanged, 0);
  assert.equal(res.notFound, 1);
  assert.equal(res.failed, 0);
  assert.ok(!seen.includes('local:localuser'), '纯本地账密用户不应调用 Discord API');
  assert.ok(!seen.includes('100000000000000005'), '已停用用户不应进入活跃同步');

  const uAdmin = db.one("SELECT name, handle FROM users WHERE discord_id = '100000000000000001'");
  assert.deepEqual({ name: uAdmin?.name, handle: uAdmin?.handle }, { name: '站长一号', handle: 'party_admin' });

  const uDitan = db.one("SELECT name, handle FROM users WHERE discord_id = '100000000000000002'");
  assert.deepEqual({ name: uDitan?.name, handle: uDitan?.handle }, { name: '新测试甲', handle: 'tester_a_new' });

  const uBanmian = db.one("SELECT name, handle FROM users WHERE discord_id = '100000000000000003'");
  assert.deepEqual({ name: uBanmian?.name, handle: uBanmian?.handle }, { name: '测试乙全局名', handle: 'tester_b_new' });

  const uGhost = db.one("SELECT active, name FROM users WHERE discord_id = '999888777666555444'");
  assert.equal(uGhost?.active, 1, '手动同步昵称遇到 404 不应停用用户');

  // 二次同步应全部命中 unchanged
  const res2 = await auth.syncDiscordUserNames({
    delayMs: 0,
    fetchMember: async (did) => mockMembers[did] || { status: 500, data: null },
  });
  assert.equal(res2.updated, 0);
  assert.equal(res2.unchanged, 4);
  assert.equal(res2.notFound, 1);
});

test('POST /api/admin/users/sync-names 校验管理员权限与未配置提示', async () => {
  // 未登录 -> 401
  const rAnon = await fetch(baseUrl + '/api/admin/users/sync-names', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1' },
  });
  assert.equal(rAnon.status, 401);

  // 普通用户登录 -> 403
  const rLoginUser = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'testerb', password: 'UserPass123.' }),
  });
  assert.equal(rLoginUser.status, 200);
  const userCookie = (rLoginUser.headers.getSetCookie()[0] || '').split(';')[0];
  const rUserSync = await fetch(baseUrl + '/api/admin/users/sync-names', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', Cookie: userCookie },
  });
  assert.equal(rUserSync.status, 403);

  // 管理员登录 -> 测试环境未配 Bot Token 返回 400 discord_not_configured
  const rLoginAdmin = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'AdminPass123.' }),
  });
  assert.equal(rLoginAdmin.status, 200);
  const adminCookie = (rLoginAdmin.headers.getSetCookie()[0] || '').split(';')[0];
  const rAdminSync = await fetch(baseUrl + '/api/admin/users/sync-names', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', Cookie: adminCookie },
  });
  assert.equal(rAdminSync.status, 400);
  const errBody = await rAdminSync.json();
  assert.equal(errBody.error, 'discord_not_configured');
});
