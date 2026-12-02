// 全维度凭证与账号监控单元测试（覆盖 AGM 休眠异常/缺失/动态桶、AI Studio 2 后端登录态/验证/地区、Vertex 凭证与预算、单凭证爆错、日上限、掉身份组通报、全景体检与站长巡检）
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockAGM } from './mock-agm-bin.ts';

const mockAgm = await startMockAGM();
const baseTmp = mkdtempSync(join(tmpdir(), 'agy-botmon-'));
process.env.DATA_DIR = baseTmp;
process.env.AGM_BASE_URL = mockAgm.baseUrl;
process.env.AGM_API_KEY = mockAgm.apiKey;

const { classify, errText } = await import('../src/accerr.ts');
const { run, one, setSetting } = await import('../src/db.ts');
const {
  accountProblem,
  checkAccounts,
  watchUsage,
  notifyUserStatusChange,
} = await import('../src/bot.ts');
const {
  classifyAis2Problem,
  classifyVertexProblem,
  buildUserMonitorReport,
  collectSiteHealth,
  formatSiteHealthReport,
  formatDailyHealthSummary,
  formatPoolsCompact,
  isAllPoolsExhausted,
} = await import('../src/botmonitor.ts');
const { runTool, chatContext } = await import('../src/botchat.ts');

after(async () => {
  await mockAgm.close();
  rmSync(baseTmp, { recursive: true, force: true });
});

const mkCred = (o: Record<string, unknown> = {}) => ({
  id: 'acc_test',
  userId: 1,
  type: 'antigravity',
  email: 'alice@gmail.com',
  name: '',
  note: '',
  disabled: false,
  manualDisabled: false,
  status: 'active',
  statusMessage: '',
  unavailable: false,
  nextRetryAfter: null,
  cooldowns: [],
  banned: false,
  validationBlocked: false,
  validationUrl: null,
  banAppealUrl: null,
  quota: null,
  rawModels: [],
  lastUsed: 0,
  success: 0,
  failed: 0,
  lastRefresh: null,
  ...o,
}) as any;

test('accerr: 精准识别 403 Account forbidden、OAuth 刷新失败、AI Studio 验证与登录态失效', () => {
  assert.equal(classify('403 Account forbidden'), 'banned');
  assert.equal(classify('OAuth error: Refresh failed for all OAuth clients: antigravity_enterprise => Refresh failed'), 'auth');
  assert.equal(classify('隔离登录态失效 url=https://accounts.google.com/ServiceLogin'), 'auth');
  assert.equal(classify('Google 要求先验证该账户，跳转 https://aistudio.google.com/verify-account'), 'verify');
  assert.equal(errText('隔离登录态失效 url=https://accounts.google.com/ServiceLogin'), 'AI Studio 登录态失效，需重新导出 Cookie');
  assert.equal(errText('Region not supported.（AI Studio 不支持当前出口地区）'), '当前出口地区不支持 AI Studio');
});

test('accountProblem: 休眠期命中被封/验证仍会告警，手动停用保持静默', () => {
  // 手动停用（无 auto_disabled_at 且无 sleep_at）：不打扰
  assert.equal(accountProblem({ quota_err: '403 Account forbidden' }, mkCred({ disabled: true, banned: true })), null);
  // 闲置休眠期间被封：明确报出“休眠期可能被封”
  const slpBan = accountProblem({ sleep_at: Date.now() - 3600e3, quota_err: '403 Account forbidden' }, mkCred({ disabled: true, banned: true }));
  assert.equal(slpBan?.kind, 'banned');
  assert.match(slpBan!.label, /休眠期可能被封/);
  // 正常休眠（无异常）：不误报
  assert.equal(accountProblem({ sleep_at: Date.now() - 3600e3 }, mkCred({ disabled: true })), null);
});

test('classifyAis2Problem: 精准区分 dead(验证/地区/失效)、后端 auth_required(设备绑定)、受限与缺失', () => {
  const pVerify = classifyAis2Problem(
    { status: 'dead', last_error: 'Google 要求先验证该账户，官网跳转 https://aistudio.google.com/verify-account' },
    undefined,
    true,
  );
  assert.equal(pVerify?.kind, 'ais2_verify');
  assert.equal(pVerify?.actionUrl, 'https://aistudio.google.com/verify-account');

  const pRegion = classifyAis2Problem(
    { status: 'dead', last_error: 'Region not supported.（AI Studio 不支持当前出口地区）' },
    undefined,
    true,
  );
  assert.equal(pRegion?.kind, 'ais2_region');

  const pAuth = classifyAis2Problem(
    { status: 'valid', last_error: null },
    { id: 'u@gmail.com', label: 'u@gmail.com', enabled: true, state: 'auth_required', proxy: '', locale: 'en-US', timezone: 'UTC', message: '隔离登录态失效', deviceBound: true },
    true,
  );
  assert.equal(pAuth?.kind, 'ais2_auth');
  assert.match(pAuth!.hint, /设备绑定/);

  const pMissing = classifyAis2Problem({ status: 'valid', last_error: null }, undefined, true);
  assert.equal(pMissing?.kind, 'ais2_missing');

  const ok = classifyAis2Problem(
    { status: 'valid', last_error: null },
    { id: 'u@gmail.com', label: 'u@gmail.com', enabled: true, state: 'ready', proxy: '', locale: 'en-US', timezone: 'UTC', message: '', modelCount: 40 },
    true,
  );
  assert.equal(ok, null);
});

test('classifyVertexProblem: 识别鉴权、账单、API 未启用与托管文件缺失', () => {
  assert.equal(
    classifyVertexProblem({ kind: 'sa', disabled: 0, last_status: 'error', last_error: 'PERMISSION_DENIED: missing roles/aiplatform.user' }, undefined, true, true)?.kind,
    'vtx_auth',
  );
  assert.equal(
    classifyVertexProblem({ kind: 'sa', disabled: 0, last_status: 'error', last_error: 'billing account disabled' }, undefined, true, true)?.kind,
    'vtx_billing',
  );
  assert.equal(
    classifyVertexProblem({ kind: 'sa', disabled: 0, last_status: 'error', last_error: 'SERVICE_DISABLED: aiplatform.googleapis.com has not been used' }, undefined, true, true)?.kind,
    'vtx_api',
  );
  assert.equal(
    classifyVertexProblem({ kind: 'apikey', disabled: 0, last_status: 'ok', last_error: null }, undefined, false, true)?.kind,
    'vtx_missing',
  );
  assert.equal(
    classifyVertexProblem({ kind: 'sa', disabled: 1, last_status: 'error', last_error: '403' }, undefined, false, true),
    null,
  );
});

test('formatPoolsCompact & isAllPoolsExhausted: 动态配额桶紧凑输出与耗尽判定', () => {
  const t = Date.now();
  const pools = [
    { key: 'gemini', label: 'Gemini Models', icon: 'gemini' as const, h5: { frac: 0, reset: new Date(t + 90 * 60e3).toISOString() }, week: { frac: 0.4, reset: new Date(t + 3 * 86400e3).toISOString() }, models: [], desc: null },
    { key: 'claude', label: 'Claude / GPT', icon: 'claude' as const, h5: { frac: 0, reset: new Date(t + 45 * 60e3).toISOString() }, week: null, models: [], desc: null },
  ];
  const txt = formatPoolsCompact(pools, t);
  assert.match(txt, /Gemini: 5H 0%\(1时30分\) \/ 周 40%/);
  assert.match(txt, /Claude \/ GPT: 5H 0%\(45分\)/);
  assert.equal(isAllPoolsExhausted(pools), true);
  pools[0].h5.frac = 0.5;
  assert.equal(isAllPoolsExhausted(pools), false);
});

test('checkAccounts 全池巡检：AI Studio 登录态失效、Vertex 报错、Vertex 85%/100% 预算与恢复闭环', async () => {
  setSetting('bot_channel_id', 'chan-mon');
  setSetting('discord_bot_token', 'tok-mon');
  setSetting('bot_proactive', '1');
  setSetting('bot_mentions', '1');
  setSetting('bot_stock_only', '0');

  run("INSERT INTO users(discord_id, name, handle, role, active, created_at, vertex_daily_usd) VALUES('900111222', 'monuser', 'monuser', 'user', 1, ?, 10)", Date.now());
  const uid = Number(one("SELECT id FROM users WHERE discord_id = '900111222'")!.id);

  // 插入 1 个 AI Studio 2 账号（数据库 valid 但后端 auth_required）
  run(
    `INSERT INTO aistudio2_accounts(account_id, email, owner_id, tier, label, status, in_relay, created_at, updated_at)
     VALUES('ais2_1111222233334444', 'aisowner@gmail.com', ?, 'PRO', 'aisowner@gmail.com', 'valid', 1, ?, ?)`,
    uid, Date.now(), Date.now(),
  );
  // 插入 1 个 Vertex 账号（报错）
  run(
    `INSERT INTO vertex_accounts(auth_id, owner_id, kind, project_id, client_email, location, disabled, last_status, last_error, created_at)
     VALUES('xgf-vtx-u1-aabbccddeeff.json', ?, 'sa', 'demo-proj', 'sa@demo.iam.gserviceaccount.com', 'global', 0, 'error', 'PERMISSION_DENIED', ?)`,
    uid, Date.now(),
  );
  // 插入今日 Vertex 消耗 ≈ $9.00（触及 $10 日上限的 85% 预警线：gemini-4-argon 输入 4.5M * $2/1M = $9）
  run(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, model, path, status, result, latency_ms, in_tok, out_tok, total_tok)
     VALUES(?, ?, 1, 'vertex', 'xgf-vtx-u1-aabbccddeeff.json', 'gemini-4-argon', '/v1/chat/completions', 200, 'ok', 100, 4500000, 0, 4500000)`,
    Date.now() - 60e3, uid,
  );

  const posts: { content: string; users: string[] }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('discord.com')) {
      const body = JSON.parse(init.body);
      posts.push({ content: body.content, users: body.allowed_mentions?.users || [] });
      return new Response('{"id":"1"}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, init);
  }) as typeof fetch;

  const emptyAgm = { list: [], byId: new Map(), byEmail: new Map() };
  const badAis2 = [{ id: 'aisowner@gmail.com', label: 'aisowner@gmail.com', enabled: true, state: 'auth_required', proxy: '', locale: 'en-US', timezone: 'UTC', message: '隔离登录态失效', deviceBound: true }];
  const badVtx = [{ id: 'xgf-vtx-u1-aabbccddeeff.json', ownerId: uid, kind: 'sa' as const, label: 'demo-proj', projectId: 'demo-proj', email: 'sa@demo.iam.gserviceaccount.com', keyTail: null, location: 'global', note: '', active: true, status: 'error' as const, statusMessage: 'PERMISSION_DENIED', nextRetryAfter: null, lastError: 'PERMISSION_DENIED', checkedAt: Date.now(), createdAt: Date.now() }];

  try {
    // 第一轮：预算 85%/100% 立即提醒一次；AI Studio 与 Vertex 凭证进入 10 分钟宽限期
    await checkAccounts(emptyAgm, { ais2Raw: badAis2, vertexViews: badVtx, skipInfra: true });
    assert.equal(posts.length, 1, JSON.stringify(posts));
    assert.match(posts[0].content, /Vertex 预算.*今日预算/);
    assert.match(posts[0].content, /85%|90%|180%/); // $2/1M 且 >200K 长上下文 2x 估算会触发 100% 触顶拦截

    // 推进 11 分钟宽限期：AI Studio + Vertex 凭证异常合并成一条消息 @ 号主一次，且预算不重复刷屏
    run("UPDATE bot_alerts SET since = since - ? WHERE auth_id IN ('ais2:ais2_1111222233334444', 'vtx:xgf-vtx-u1-aabbccddeeff.json')", 11 * 60e3);
    await checkAccounts(emptyAgm, { ais2Raw: badAis2, vertexViews: badVtx, skipInfra: true });
    assert.equal(posts.length, 2, JSON.stringify(posts));
    assert.deepEqual(posts[1].users, ['900111222']);
    assert.match(posts[1].content, /AI Studio 登录态失效/);
    assert.match(posts[1].content, /Vertex 鉴权失败/);
    assert.match(posts[1].content, /目前已无可用凭证/);

    // 凭证恢复并满 30 分钟：合并发出恢复通知（allowed_mentions.users 为空，不实际 @ 打扰）
    run("UPDATE vertex_accounts SET last_status = 'ok', last_error = NULL WHERE auth_id = 'xgf-vtx-u1-aabbccddeeff.json'");
    const okAis2 = [{ ...badAis2[0], state: 'ready', message: '', deviceBound: false }];
    const okVtx = [{ ...badVtx[0], status: 'active' as const, statusMessage: '', lastError: null }];
    await checkAccounts(emptyAgm, { ais2Raw: okAis2, vertexViews: okVtx, skipInfra: true });
    run("UPDATE bot_alerts SET cleared_at = cleared_at - ? WHERE auth_id IN ('ais2:ais2_1111222233334444', 'vtx:xgf-vtx-u1-aabbccddeeff.json')", 31 * 60e3);
    await checkAccounts(emptyAgm, { ais2Raw: okAis2, vertexViews: okVtx, skipInfra: true });
    assert.equal(posts.length, 3, JSON.stringify(posts));
    assert.match(posts[2].content, /^✅/);
    assert.deepEqual(posts[2].users, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('watchUsage: 单凭证 15 分钟内连续 5 次硬失败精准定位 + 日上限每日一次提醒 + 身份组变更通报', async () => {
  setSetting('bot_channel_id', 'chan-mon');
  setSetting('discord_bot_token', 'tok-mon');
  setSetting('bot_proactive', '1');

  run("INSERT INTO users(discord_id, name, handle, role, active, created_at, daily_limit) VALUES('900222333', 'burstuser', 'burstuser', 'user', 1, ?, 50)", Date.now());
  const uid = Number(one("SELECT id FROM users WHERE discord_id = '900222333'")!.id);
  run(
    `INSERT INTO aistudio2_accounts(account_id, email, owner_id, tier, label, status, in_relay, created_at, updated_at)
     VALUES('ais2_aaaabbbbccccdddd', 'burstmail@gmail.com', ?, 'PRO', 'burstmail@gmail.com', 'valid', 1, ?, ?)`,
    uid, Date.now(), Date.now(),
  );

  const t = Date.now();
  setSetting('bot_watch_ts', String(t - 10 * 60e3));
  // 同一 AI Studio 凭证 5 次连续 503 上游硬错误 + 1 次日上限拦截
  for (let i = 0; i < 5; i++) {
    run(
      `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, model, path, status, result, reason, latency_ms)
       VALUES(?, ?, 1, 'aistudio2', 'ais2_aaaabbbbccccdddd', 'gemini-4-argon', '/v1/chat/completions', 503, 'upstream', '上游连接超时', 100)`,
      t - (7 - i) * 60e3, uid,
    );
  }
  run(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, model, path, status, result, reason, latency_ms)
     VALUES(?, ?, 1, 'vertex', NULL, 'gemini-3.8-flash', '/v1/chat/completions', 429, 'daily_limit', '今日 Vertex 估算消费已达日上限', 10)`,
    t - 120e3, uid,
  );

  const posts: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('discord.com')) {
      posts.push(JSON.parse(init.body).content);
      return new Response('{"id":"1"}', { status: 200 });
    }
    return realFetch(url, init);
  }) as typeof fetch;

  try {
    await watchUsage();
    assert.ok(posts.some((p) => p.includes('🔥') && p.includes('bur***@gmail.com') && p.includes('连续失败 **5** 次')), posts.join('\n---\n'));
    assert.ok(posts.some((p) => p.includes('🛑') && p.includes('Vertex AI') && p.includes('今日上限')), posts.join('\n---\n'));

    // 再次触发不重复发单凭证爆错与日上限（处于冷却/当日已报）
    const prevLen = posts.length;
    setSetting('bot_watch_ts', String(t - 3 * 60e3));
    await watchUsage();
    assert.equal(posts.length, prevLen);

    // 身份组掉权停用与恢复通报（不 @ 人）
    await notifyUserStatusChange({ userId: uid, name: 'burstuser', discordId: '900222333', active: false, reason: 'discord', affectedCreds: 2, leftGuild: false });
    await notifyUserStatusChange({ userId: uid, name: 'burstuser', discordId: '900222333', active: true, reason: 'discord', affectedCreds: 2 });
    assert.match(posts[posts.length - 2], /🔒 \*\*账号权限变更\*\*：\*\*burstuser\*\*.*挂起名下 2 个/);
    assert.doesNotMatch(posts[posts.length - 2], /<@/);
    assert.match(posts[posts.length - 1], /🔓 \*\*账号权限恢复\*\*：\*\*burstuser\*\*.*恢复 2 个/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('buildUserMonitorReport、collectSiteHealth 与 botchat 体检工具权限隔离', async () => {
  run("INSERT INTO users(discord_id, name, handle, role, active, created_at, input_limit, auto_sleep) VALUES('900333444', 'fulluser', 'fulluser', 'user', 1, ?, 300000, 1)", Date.now());
  const uid = Number(one("SELECT id FROM users WHERE discord_id = '900333444'")!.id);
  run("INSERT INTO api_keys(user_id, name, pool, key_hash, tail, created_at) VALUES(?, 'vkey', 'vertex', 'hash-v1', 'abcd', ?)", uid, Date.now());
  run(
    `INSERT INTO aistudio2_accounts(account_id, email, owner_id, tier, label, status, in_relay, created_at, updated_at)
     VALUES('ais2_1234123412341234', 'fullmail@gmail.com', ?, 'ULTRA', 'fullmail@gmail.com', 'valid', 1, ?, ?)`,
    uid, Date.now(), Date.now(),
  );
  run(
    `INSERT INTO vertex_accounts(auth_id, owner_id, kind, key_tail, location, note, disabled, last_status, created_at)
     VALUES('xgf-vtx-u9-112233445566.json', ?, 'apikey', '9876', 'global', '赠金测试Key', 0, 'ok', ?)`,
    uid, Date.now(),
  );

  // /我的号 本人视角（完整邮箱 + 账号概况 + AI Studio 2 + Vertex + 密钥）
  const selfTxt = await buildUserMonitorReport('900333444', {
    maskEmails: false,
    agmCreds: { list: [], byId: new Map(), byEmail: new Map() },
    ais2Raw: [{ id: 'fullmail@gmail.com', label: 'fullmail@gmail.com', enabled: true, state: 'ready', proxy: '', locale: 'en-US', timezone: 'UTC', modelCount: 45, benefitTier: 'ULTRA' }],
    vertexViews: [{ id: 'xgf-vtx-u9-112233445566.json', ownerId: uid, kind: 'apikey', label: '赠金测试Key', projectId: null, email: null, keyTail: '9876', location: 'global', note: '赠金测试Key', active: true, status: 'active', statusMessage: '', nextRetryAfter: null, lastError: null, checkedAt: Date.now(), createdAt: Date.now() }],
  });
  assert.match(selfTxt, /账号概况/);
  assert.match(selfTxt, /输入上限 30\.0 万/);
  assert.match(selfTxt, /闲置休眠开/);
  assert.match(selfTxt, /Vertex 1/);
  assert.match(selfTxt, /fullmail@gmail\.com/);
  assert.match(selfTxt, /45 模型/);
  assert.match(selfTxt, /赠金测试Key/);

  // 脱敏视角（给 botchat 用）：绝不泄露明文邮箱
  const maskedTxt = await buildUserMonitorReport('900333444', {
    maskEmails: true,
    agmCreds: { list: [], byId: new Map(), byEmail: new Map() },
    ais2Raw: [],
    vertexViews: [],
  });
  assert.match(maskedTxt, /ful\*\*\*@gmail\.com/);
  assert.ok(!maskedTxt.includes('fullmail@gmail.com'));

  // 全站健康快照 + 管理员与普通成员视图隔离 + 日报健康速报
  const snap = await collectSiteHealth({
    agmCreds: { list: [], byId: new Map(), byEmail: new Map() },
    ais2Raw: [{ id: 'fullmail@gmail.com', label: 'fullmail@gmail.com', enabled: true, state: 'auth_required', proxy: '', locale: 'en-US', timezone: 'UTC', message: '隔离登录态失效' }],
    vertexViews: [],
  });
  const pubRep = formatSiteHealthReport(snap, { admin: false });
  const admRep = formatSiteHealthReport(snap, { admin: true });
  assert.match(pubRep, /小锅饭全站巡检报告/);
  assert.ok(!pubRep.includes('活跃凭证异常明细'));
  assert.match(admRep, /活跃凭证异常明细/);
  assert.match(admRep, /ful\*\*\*@gmail\.com/);
  assert.ok(!admRep.includes('fullmail@gmail.com'));

  const daily = formatDailyHealthSummary(snap);
  assert.match(daily, /全站凭证与账号健康速报/);
  assert.match(daily, /AI Studio 2：/);

  // botchat 工具权限校验：非站长拒绝 inspect_site_health，站长可查；chatContext 正确标出 Vertex AI
  assert.match(await runTool('inspect_site_health', { section: 'all' }, uid, false, '900333444'), /只有站长/);
  assert.match(await runTool('inspect_site_health', { section: 'all' }, uid, true, '900333444'), /小锅饭全站巡检报告/);
  assert.match(await runTool('inspect_my_accounts', { pool: 'vertex' }, uid, false, '900333444'), /赠金测试Key/);

  run(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, model, path, status, result, latency_ms)
     VALUES(?, ?, 1, 'vertex', 'xgf-vtx-u9-112233445566.json', 'gemini-3.8-flash', '/v1/chat/completions', 200, 'ok', 80)`,
    Date.now(), uid,
  );
  const ctx = chatContext('900333444');
  assert.match(ctx, /Vertex AI \[赠金测试Key\] gemini-3\.8-flash/);
});
