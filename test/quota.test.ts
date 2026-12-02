// 配额解析与后台配额刷新器单元测试（基于共享总 AGM 多租户安全底座）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';

let dataDir = '';
let mockAgm: MockAGMHandle;
let db: typeof import('../src/db.ts');
let agm: typeof import('../src/agm.ts');
let quota: typeof import('../src/quota.ts');
let owner = 0;

before(async () => {
  mockAgm = await startMockAGM();
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-q-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    AGM_BASE_URL: mockAgm.baseUrl,
    AGM_API_KEY: mockAgm.apiKey,
  });
  db = await import('../src/db.ts');
  agm = await import('../src/agm.ts');
  quota = await import('../src/quota.ts');

  db.run("INSERT INTO users (discord_id, name, created_at) VALUES ('u1', 'alice', ?)", Date.now());
  owner = Number(db.one("SELECT id FROM users WHERE discord_id = 'u1'")!.id);
});

after(async () => {
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const row = (id: string) => db.one('SELECT * FROM accounts WHERE auth_id = ?', id)!;

test('后台配额刷新：单号挂起超时不阻塞其余账号，且跳过已自动休眠（sleep_at IS NOT NULL）与未认领账号', async () => {
  // 在总池预置一枚站长自用的未认领账号
  mockAgm.seedAccount({ id: 'acc_unclaimed_boss', email: 'boss_self@example.com' });

  const rHung = await agm.importRefreshToken(owner, '1//rt_hung_acc_1234567890123456');
  const rOk1 = await agm.importRefreshToken(owner, '1//rt_ok_acc1_1234567890123456');
  const rOk2 = await agm.importRefreshToken(owner, '1//rt_ok_acc2_1234567890123456');
  assert.ok(rHung.ok && rOk1.ok && rOk2.ok);

  const hungId = rHung.account!;
  const ok1Id = rOk1.account!;
  const ok2Id = rOk2.account!;

  db.run('UPDATE accounts SET quota_at = NULL, quota_json = NULL WHERE auth_id = ?', hungId);
  db.run('UPDATE accounts SET quota_at = 1, quota_json = NULL WHERE auth_id = ?', ok1Id);
  db.run('UPDATE accounts SET quota_at = 2, quota_json = NULL WHERE auth_id = ?', ok2Id);

  mockAgm.state.behavior.hangQuotaIds = [hungId];

  // 执行并发防重入刷新
  await Promise.all([quota.refreshStale(250, 0), quota.refreshStale(250, 0)]);

  assert.ok(row(hungId).quota_err, '挂起账号应记录超时错误');
  assert.ok(row(hungId).quota_at > 2);
  for (const id of [ok1Id, ok2Id]) {
    assert.ok(row(id).quota_json, `${id} 应成功刷新写入配额`);
    assert.equal(row(id).quota_err, null, id);
  }
  assert.equal(db.one("SELECT * FROM accounts WHERE auth_id = 'acc_unclaimed_boss'"), undefined, '严禁把总池未认领账号写入门户');

  // 解除挂起后手动刷新立即恢复正常
  mockAgm.state.behavior.hangQuotaIds = [];
  const q = await quota.refreshQuota(owner, hungId, 5000);
  assert.ok(q && q.groups.length > 0);
  assert.equal(row(hungId).quota_err, null);

  // 处于自动休眠态（sleep_at IS NOT NULL）的账号不参与后台定时刷新
  db.run('UPDATE accounts SET quota_at = 1, quota_json = NULL, sleep_at = ? WHERE auth_id = ?', Date.now(), ok1Id);
  await quota.refreshStale(250, 0);
  assert.equal(row(ok1Id).quota_json, null, '处于自动休眠态的凭证不应被后台定时刷新器频繁轮询');
});

test('动态配额桶解析：过滤 All Models 伪桶、PRO/ULTRA 精确区分、自动纳入 Gemini 4 Neon 与未来独立新桶', async () => {
  const future5h = new Date(Date.now() + 2 * 3600e3).toISOString();
  const future7d = new Date(Date.now() + 5 * 86400e3).toISOString();

  // 1. 真实 PRO 账号：3 个真实桶（Gemini / Claude / Argon）+ 新模型 gemini-4-neon 自动归入 Gemini 桶
  const proQ = quota.agmQuotaToPortalQuota({
    subscription_tier: 'PRO',
    models: [
      { name: 'gemini-4-neon-xhigh', percentage: 73, reset_time: future5h },
      { name: 'gemini-4-neon-low', percentage: 73, reset_time: future5h },
      { name: 'gemini-4-carbon-high', percentage: 73, reset_time: future5h },
      { name: 'gemini-4-hydrogen-medium', percentage: 73, reset_time: future5h },
      { name: 'gemini-3.8-flash-medium', percentage: 73, reset_time: future5h },
      { name: 'claude-opus-5-5-high', percentage: 100, reset_time: future5h },
      { name: 'gpt-oss-120b-medium', percentage: 100, reset_time: future5h },
    ],
    quota_groups: [
      {
        display_name: 'Gemini Models',
        description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Gemini 3.8 Flash',
        buckets: [
          { window: 'weekly', remaining_fraction: 0.9, reset_time: future7d },
          { window: '5h', remaining_fraction: 0.73, reset_time: future5h },
        ],
      },
      {
        display_name: 'Claude and GPT models',
        description: 'Models within this group: Claude Opus 5.5, GPT-OSS 120B',
        buckets: [
          { window: 'weekly', remaining_fraction: 1, reset_time: future7d },
          { window: '5h', remaining_fraction: 1, reset_time: future5h },
        ],
      },
      {
        display_name: 'Gemini 4 Argon',
        description: 'For paid Pro plans, Argon quota is separate.',
        buckets: [{ window: 'weekly', remaining_fraction: 0.81, reset_time: future7d }],
      },
    ],
  });
  const proPools = quota.poolView(proQ);
  assert.deepEqual(proPools.map((p) => p.key), ['gemini', 'claude', 'argon']);
  assert.equal(proPools[0].label, 'Gemini Models');
  assert.equal(proPools[1].label, 'Claude / GPT');
  assert.equal(proPools[2].label, 'Gemini 4 Argon');
  assert.ok(proPools[0].models.includes('Gemini 4 Neon'), '新模型 Gemini 4 Neon 应自动出现在 Gemini 共享桶清单中');
  assert.ok(proPools[0].models.includes('Gemini 4 Carbon'), 'Carbon 应归入 Gemini 桶，不再生成假的第 4 格');
  assert.equal(quota.matchModelToPoolKey('gemini-4-neon-xhigh', proPools), 'gemini');
  assert.equal(quota.matchModelToPoolKey('gemini-4-argon-high', proPools), 'argon');

  // 2. ULTRA 账号：Argon 并入 Gemini 大桶，仅输出 2 个真实桶
  const ultraQ = quota.agmQuotaToPortalQuota({
    subscription_tier: 'ULTRA',
    models: [
      { name: 'gemini-4-argon-high', percentage: 85, reset_time: future5h },
      { name: 'gemini-4-neon-high', percentage: 85, reset_time: future5h },
      { name: 'claude-sonnet-5-5-high', percentage: 100, reset_time: future5h },
    ],
    quota_groups: [
      {
        display_name: 'Gemini Models',
        buckets: [
          { window: '5h', remaining_fraction: 0.85, reset_time: future5h },
          { window: 'weekly', remaining_fraction: 0.92, reset_time: future7d },
        ],
      },
      {
        display_name: 'Claude and GPT models',
        buckets: [
          { window: '5h', remaining_fraction: 1, reset_time: future5h },
          { window: 'weekly', remaining_fraction: 1, reset_time: future7d },
        ],
      },
    ],
  });
  const ultraPools = quota.poolView(ultraQ);
  assert.deepEqual(ultraPools.map((p) => p.key), ['gemini', 'claude']);
  assert.ok(ultraPools[0].models.includes('Gemini 4 Argon'), 'ULTRA 号的 Argon 应归入 Gemini 大桶');
  assert.equal(quota.matchModelToPoolKey('gemini-4-argon-high', ultraPools), 'gemini');

  // 3. FREE 号附带的 All Models 伪桶（window 为空）应被过滤，同时未来新增的独立桶（如 Veo 3 Video / Gemini 5 Ultra）应原样动态长出
  const futureQ = quota.agmQuotaToPortalQuota({
    subscription_tier: 'PRO',
    models: [
      { name: 'gemini-4-neon-high', percentage: 80, reset_time: future5h },
      { name: 'claude-opus-6-0-high', percentage: 90, reset_time: future5h },
      { name: 'veo-3-pro', percentage: 60, reset_time: future7d },
    ],
    quota_groups: [
      {
        display_name: 'All Models',
        buckets: [{ window: '', remaining_fraction: 0.6, reset_time: future7d }],
      },
      {
        display_name: 'Gemini Models',
        buckets: [{ window: '5h', remaining_fraction: 0.8, reset_time: future5h }],
      },
      {
        display_name: 'Claude and GPT models',
        buckets: [{ window: '5h', remaining_fraction: 0.9, reset_time: future5h }],
      },
      {
        display_name: 'Veo 3 Video',
        description: 'Models within this group: Veo 3 Pro',
        buckets: [{ window: 'weekly', remaining_fraction: 0.6, reset_time: future7d }],
      },
    ],
  });
  const futurePools = quota.poolView(futureQ);
  assert.deepEqual(futurePools.map((p) => p.key), ['gemini', 'claude', 'veo-3-video']);
  assert.equal(futurePools[2].label, 'Veo 3 Video');
  assert.deepEqual(futurePools[2].models, ['Veo 3 Pro']);
  assert.equal(quota.matchModelToPoolKey('veo-3-pro', futurePools), 'veo-3-video');

  // 4. 老缓存无 quota_groups 时，能通过 models 动态归桶且不丢弃不含 pro/flash 的新 Gemini 模型
  const legacyNoGroupsQ = quota.agmQuotaToPortalQuota({
    subscription_tier: 'PRO',
    models: [
      { name: 'gemini-4-neon-high', percentage: 45, reset_time: future5h },
      { name: 'claude-sonnet-5-5-high', percentage: 95, reset_time: future5h },
    ],
  });
  const legacyPools = quota.poolView(legacyNoGroupsQ);
  assert.deepEqual(legacyPools.map((p) => p.key), ['gemini', 'claude']);
  assert.equal(legacyPools[0].h5?.frac, 0.45);
  assert.deepEqual(legacyPools[0].models, ['Gemini 4 Neon']);
});

test('filter.js 动态桶排序与单号 accountModels 实时剩余百分比归桶', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const sandbox: any = {};
  vm.runInNewContext(readFileSync(new URL('../public/filter.js', import.meta.url), 'utf8'), sandbox);
  const AF = sandbox.AF;

  const aHigh = {
    id: 'a1',
    createdAt: 1,
    quota: {
      pools: [
        { key: 'gemini', h5: { frac: 0.9, reset: null }, week: { frac: 0.95, reset: null } },
        { key: 'claude', h5: { frac: 1, reset: null }, week: { frac: 1, reset: null } },
        { key: 'veo-3-video', h5: null, week: { frac: 0.8, reset: null } },
      ],
    },
  };
  const aLow = {
    id: 'a2',
    createdAt: 2,
    quota: {
      pools: [
        { key: 'gemini', h5: { frac: 0.2, reset: null }, week: { frac: 0.5, reset: null } },
        { key: 'claude', h5: { frac: 0.4, reset: null }, week: { frac: 0.8, reset: null } },
      ],
    },
  };
  assert.ok(Math.abs(AF.totalLeft(aHigh) - 2.7) < 1e-6, 'totalLeft 应动态汇总包含未来新桶在内的全部配额桶');
  assert.ok(Math.abs(AF.totalLeft(aLow) - 0.6) < 1e-6);
  assert.deepEqual(AF.sort([aLow, aHigh], '-quota').map((x: any) => x.id), ['a1', 'a2']);

  // 单号 accountModels 应附带实时剩余百分比与所属动态桶
  const seeded = mockAgm.seedAccount({
    email: 'dyn_models@example.com',
    quota: {
      subscription_tier: 'PRO',
      models: [
        { name: 'gemini-4-neon-xhigh', percentage: 68, reset_time: new Date(Date.now() + 3600e3).toISOString() },
        { name: 'claude-opus-5-5-high', percentage: 100, reset_time: new Date(Date.now() + 3600e3).toISOString() },
      ],
      quota_groups: [
        { display_name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.68, reset_time: new Date(Date.now() + 3600e3).toISOString() }] },
        { display_name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 1, reset_time: new Date(Date.now() + 3600e3).toISOString() }] },
      ],
    },
  });
  db.run("INSERT OR REPLACE INTO accounts(auth_id, owner_id, email, shared, backend, created_at) VALUES(?, ?, ?, 0, 'agm', ?)", seeded.id, owner, seeded.email, Date.now());
  agm.invalidateAgmCache();
  const ms = await agm.accountModels(owner, seeded.id);
  const neon = ms.find((m) => m.id === 'gemini-4-neon-xhigh');
  assert.ok(neon, 'accountModels 应包含上游新模型 gemini-4-neon-xhigh');
  assert.equal(neon!.remainingPct, 68);
  assert.equal(neon!.poolKey, 'gemini');
  assert.equal(neon!.poolLabel, 'Gemini Models');
});
