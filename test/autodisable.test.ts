// 403 / 401 异常凭证识别与自动停用/手动恢复单元测试（基于共享总 AGM 多租户安全底座）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

const VERIFY = JSON.stringify({ error: { code: 403, message: 'Verify your account to continue.', status: 'PERMISSION_DENIED', details: [{ reason: 'VALIDATION_REQUIRED' }] } });
const R429 = JSON.stringify({ error: { code: 429, message: 'You have exhausted your capacity on this model.', status: 'RESOURCE_EXHAUSTED' } });
const R401 = JSON.stringify({ error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });

let dataDir = '';
let mockAgm: MockAGMHandle;
let db: typeof import('../src/db.ts');
let agm: typeof import('../src/agm.ts');
let ad: typeof import('../src/autodisable.ts');
let owner = 0;

before(async () => {
  mockAgm = await startMockAGM();
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-ad-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    AGM_BASE_URL: mockAgm.baseUrl,
    AGM_API_KEY: mockAgm.apiKey,
  });
  db = await import('../src/db.ts');
  agm = await import('../src/agm.ts');
  ad = await import('../src/autodisable.ts');

  db.run("INSERT INTO users (discord_id, name, created_at) VALUES ('u1', 'alice', ?)", Date.now());
  owner = Number(db.one("SELECT id FROM users WHERE discord_id = 'u1'")!.id);
});

after(async () => {
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const row = (id: string) => db.one('SELECT * FROM accounts WHERE auth_id = ?', id)!;

test('forbiddenReason: 准确区分 403 / 401 硬异常与普通 429 配额限流冷却', () => {
  const r = { quota_err: null };
  const cred = (status: string, statusMessage: string, unavailable = false, extra: Record<string, unknown> = {}) =>
    ({ status, statusMessage, unavailable, banned: false, validationBlocked: false, ...extra }) as any;

  assert.match(ad.forbiddenReason(r, cred('error', VERIFY))!, /^403 Verify your account/);
  assert.ok(ad.forbiddenReason(r, cred('error', 'Your account has been suspended')));
  assert.ok(ad.forbiddenReason(r, cred('active', 'HTTP 403 Forbidden', true)));
  assert.equal(ad.forbiddenReason(r, cred('error', R429)), null);
  assert.equal(ad.forbiddenReason(r, cred('error', R401)), '401 登录失效');
  assert.equal(ad.forbiddenReason(r, cred('error', 'invalid_grant: Token has been expired or revoked.')), '401 授权已失效，需要重新登录');
  assert.equal(ad.forbiddenReason(r, cred('error', 'quota cooldown, retry after 30s', true)), null);
  assert.equal(ad.forbiddenReason(r, cred('active', VERIFY)), null);
  assert.equal(ad.forbiddenReason(r, cred('error', '', false, { validationBlocked: true })), '403 需要验证账号');
  assert.ok(ad.forbiddenReason({ quota_err: 'fetchAvailableModels 403: ' + VERIFY, quota_at: Date.now() }, cred('active', '')));
  assert.equal(ad.forbiddenReason({ quota_err: 'fetchAvailableModels 429: ' + R429, quota_at: Date.now() }, cred('active', '')), null);
  assert.equal(ad.forbiddenReason({ quota_err: 'fetchAvailableModels 403: ' + VERIFY, quota_at: Date.now() - 3600e3 }, cred('active', '')), null);
});

test('sweep: 自动停用 403 / 401 异常账号，保持 429 / 手动停用账号原状，外部恢复后自动清除标记', async () => {
  const rBad = await agm.importRefreshToken(owner, '1//rt_ad_bad_1234567890123456');
  const rBusy = await agm.importRefreshToken(owner, '1//rt_ad_busy_1234567890123456');
  const rExp = await agm.importRefreshToken(owner, '1//rt_ad_exp_1234567890123456');
  const rMan = await agm.importRefreshToken(owner, '1//rt_ad_man_1234567890123456');

  const badId = rBad.account!;
  const busyId = rBusy.account!;
  const expId = rExp.account!;
  const manId = rMan.account!;

  mockAgm.patchAccount(badId, { validation_blocked: true, validation_blocked_reason: VERIFY });
  mockAgm.patchAccount(busyId, { unavailable: true, status_message: R429 });
  mockAgm.patchAccount(expId, { status: 'error', status_message: R401 });
  await agm.setAccountEnabled(owner, manId, false, '手动停用');

  await ad.sweep();

  const creds1 = await agm.listUserAccounts(owner, { wake: true });
  assert.equal(creds1.byId.get(badId)!.disabled, true);
  assert.ok(row(badId).auto_disabled_at > 0);
  assert.match(row(badId).auto_disabled_reason, /Verify your account/);

  assert.equal(creds1.byId.get(expId)!.disabled, true);
  assert.match(row(expId).auto_disabled_reason, /^401/);

  assert.equal(creds1.byId.get(busyId)!.disabled, false, '429 冷却账号不应被自动停用');
  assert.equal(row(busyId).auto_disabled_at, null);

  assert.equal(creds1.byId.get(manId)!.disabled, true);
  assert.equal(row(manId).auto_disabled_at, null, '手动停用账号不打自动停用标记');

  // 模拟用户在外部或重新授权后恢复启用了 badId，sweep 自动清除 auto_disabled_at 与陈旧验证链接
  db.run("UPDATE accounts SET action_url = 'https://accounts.google.com/x', action_kind = 'verify', action_at = 1 WHERE auth_id = ?", badId);
  await agm.setAccountEnabled(owner, badId, true);
  await ad.sweep();
  assert.equal(row(badId).auto_disabled_at, null);
  assert.equal(row(badId).action_url, null);
});
