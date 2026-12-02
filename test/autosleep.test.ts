// 个人凭证 7 天闲置自动休眠与按需毫秒级唤醒单元测试（基于共享总 AGM 多租户安全底座）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

const D = 86400e3;

let dataDir = '';
let mockAgm: MockAGMHandle;
let db: typeof import('../src/db.ts');
let agm: typeof import('../src/agm.ts');
let as: typeof import('../src/autosleep.ts');
let alice = 0;
let bob = 0;

before(async () => {
  mockAgm = await startMockAGM();
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-as-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    AGM_BASE_URL: mockAgm.baseUrl,
    AGM_API_KEY: mockAgm.apiKey,
  });
  db = await import('../src/db.ts');
  agm = await import('../src/agm.ts');
  as = await import('../src/autosleep.ts');

  db.run("INSERT INTO users (discord_id, name, created_at, auto_sleep) VALUES ('u1', 'alice', ?, 1)", Date.now());
  db.run("INSERT INTO users (discord_id, name, created_at, auto_sleep) VALUES ('u2', 'bob', ?, 0)", Date.now());
  alice = Number(db.one("SELECT id FROM users WHERE discord_id = 'u1'")!.id);
  bob = Number(db.one("SELECT id FROM users WHERE discord_id = 'u2'")!.id);
});

after(async () => {
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const row = (id: string) => db.one('SELECT * FROM accounts WHERE auth_id = ?', id)!;

test('sweep 仅调 /toggle-proxy 休眠开启开关且闲置超 7 天的活跃凭证；wakeFor 仅毫秒级唤醒被自动休眠的凭证而不动手动停用凭证', async () => {
  const rIdle = await agm.importRefreshToken(alice, '1//rt_alice_idle_1234567890123456');
  const rFresh = await agm.importRefreshToken(alice, '1//rt_alice_fresh_1234567890123456');
  const rManual = await agm.importRefreshToken(alice, '1//rt_alice_manual_1234567890123456');
  const rBob = await agm.importRefreshToken(bob, '1//rt_bob_old_1234567890123456');

  const idleId = rIdle.account!;
  const freshId = rFresh.account!;
  const manualId = rManual.account!;
  const bobId = rBob.account!;

  // 拨回创建时间至 10 天前
  for (const id of [idleId, freshId, manualId, bobId]) {
    db.run('UPDATE accounts SET created_at = ? WHERE auth_id = ?', Date.now() - 10 * D, id);
  }
  // idleId 2 小时前用过（> 60 分钟），freshId 10 分钟前刚用过（< 60 分钟）
  db.run("INSERT INTO usage(ts, user_id, pool, auth_id, path, status, result, latency_ms) VALUES(?, ?, 'private', ?, '/v1/chat/completions', 200, 'ok', 10)", Date.now() - 2 * 3600e3, alice, idleId);
  db.run("INSERT INTO usage(ts, user_id, pool, auth_id, path, status, result, latency_ms) VALUES(?, ?, 'private', ?, '/v1/chat/completions', 200, 'ok', 10)", Date.now() - 10 * 60e3, alice, freshId);
  // manualId 由用户手动停用
  await agm.setAccountEnabled(alice, manualId, false, '手动停用');

  await as.sweep();

  const aliceCreds = await agm.listUserAccounts(alice, { wake: true });
  const bobCreds = await agm.listUserAccounts(bob, { wake: true });

  assert.equal(aliceCreds.byId.get(idleId)!.disabled, true);
  assert.ok(row(idleId).sleep_at);

  assert.equal(aliceCreds.byId.get(freshId)!.disabled, false);
  assert.equal(row(freshId).sleep_at, null);

  assert.equal(aliceCreds.byId.get(manualId)!.disabled, true);
  assert.equal(row(manualId).sleep_at, null, '手动停用账号不应标记为自动休眠');

  assert.equal(bobCreds.byId.get(bobId)!.disabled, false, '未开启自动休眠的用户不受影响');

  // 唤醒 Alice 的休眠凭证
  const woken = await as.wakeFor(alice);
  assert.equal(woken, 1);

  const afterWake = await agm.listUserAccounts(alice, { wake: true });
  assert.equal(afterWake.byId.get(idleId)!.disabled, false);
  assert.equal(row(idleId).sleep_at, null);
  assert.equal(afterWake.byId.get(manualId)!.disabled, true, '手动停用账号保持停用');
});
