// COOKIE_SECURE=1 下 HTTP 公网 IP 直连与 HTTPS 反代智能 Cookie Secure 标志单元测试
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
let api: typeof import('../src/api.ts');

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-auth-cookie-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    COOKIE_SECURE: '1',
    TRUST_PROXY: '1',
  });
  db = await import('../src/db.ts');
  util = await import('../src/util.ts');
  api = await import('../src/api.ts');

  db.run(
    `INSERT INTO users(discord_id, name, handle, role, active, username, pass_hash, created_at)
     VALUES('local:admin', '站长', 'admin', 'admin', 1, 'admin', ?, ?)`,
    util.hashPassword('SecretPass123.'),
    Date.now(),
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

test('COOKIE_SECURE=1 时：明文 HTTP 直连登录不带 Secure，HTTPS 反代登录自动附带 Secure', async () => {
  // 1. 明文 HTTP 直连（模拟 http://198.51.100.1/api/login，X-Forwarded-Proto: http 或未传）
  const rHttp = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: {
      'X-Portal-CSRF': '1',
      'X-Forwarded-Proto': 'http',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username: 'admin', password: 'SecretPass123.' }),
  });
  assert.equal(rHttp.status, 200);
  const cookieHttp = rHttp.headers.getSetCookie()[0] || '';
  assert.match(cookieHttp, /^agy_sid=/);
  assert.doesNotMatch(cookieHttp, /;\s*Secure\b/i, 'HTTP 明文访问严禁携带 Secure 导致浏览器丢包');

  // 携带该 Cookie 请求 /api/me 正常返回 200
  const sidPair = cookieHttp.split(';')[0];
  const rMe = await fetch(baseUrl + '/api/me', {
    headers: { Cookie: sidPair },
  });
  assert.equal(rMe.status, 200);
  assert.equal((await rMe.json()).role, 'admin');

  // HTTP 登出同样不带 Secure
  const rOutHttp = await fetch(baseUrl + '/api/logout', {
    method: 'POST',
    headers: { Cookie: sidPair, 'X-Portal-CSRF': '1', 'X-Forwarded-Proto': 'http' },
  });
  assert.equal(rOutHttp.status, 200);
  assert.doesNotMatch(rOutHttp.headers.getSetCookie()[0] || '', /;\s*Secure\b/i);

  // 2. HTTPS 域名反代访问（模拟 https://party.example.com/api/login，X-Forwarded-Proto: https）
  const rHttps = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: {
      'X-Portal-CSRF': '1',
      'X-Forwarded-Proto': 'https',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username: 'admin', password: 'SecretPass123.' }),
  });
  assert.equal(rHttps.status, 200);
  const cookieHttps = rHttps.headers.getSetCookie()[0] || '';
  assert.match(cookieHttps, /^agy_sid=/);
  assert.match(cookieHttps, /;\s*Secure\b/i, 'HTTPS 访问必须保留 Secure 安全标志');
});

test('用户修改自己的密码时校验旧密码，保留当前会话并取消其他会话', async () => {
  const username = 'password-user';
  const oldPassword = 'OldTestPassword';
  const newPassword = 'NewTestPassword';
  db.run(
    'INSERT INTO users(discord_id, name, username, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    'local:' + username, username, username, util.hashPassword(oldPassword), Date.now(),
  );
  const post = (path: string, body: object, cookie = '') => fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
  const login = (password: string) => post('/api/login', { username, password });
  const first = await login(oldPassword);
  const second = await login(oldPassword);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const current = first.headers.getSetCookie()[0].split(';')[0];
  const other = second.headers.getSetCookie()[0].split(';')[0];
  const change = (currentPassword: string, next: string, cookie = current) =>
    post('/api/me/password', { currentPassword, newPassword: next }, cookie);

  assert.equal((await change(oldPassword, newPassword, '')).status, 401);
  const wrong = await change('WrongPassword', newPassword);
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).error, 'wrong_current_password');
  const weak = await change(oldPassword, 'short');
  assert.equal(weak.status, 400);
  assert.equal((await weak.json()).error, 'weak_password');
  assert.equal((await change(oldPassword, newPassword)).status, 200);
  const me = (cookie: string) => fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
  assert.equal((await me(current)).status, 200);
  assert.equal((await me(other)).status, 401);
  assert.equal((await login(oldPassword)).status, 401);
  assert.equal((await login(newPassword)).status, 200);
});
