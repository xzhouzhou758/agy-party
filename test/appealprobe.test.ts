// 认罪号阶梯低频探狱、双重验真、解封保持关闭与 Discord 报喜集成测试
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// 轻量自定义 Mock AGM：可按需精确切换单个号的 403 / 空响应 / 解封恢复，并记录每次刷新与启停动作
type MockAcc = {
  id: string;
  email: string;
  proxy_disabled: boolean;
  proxy_disabled_reason: string | null;
  disabled: boolean;
  banned: boolean;
  quotaMode: 'forbidden' | 'empty_ok' | 'released' | 'released_auto_enable' | 'error_500';
};

const mockAccs = new Map<string, MockAcc>();
const quotaHits: string[] = [];
const toggleCalls: { id: string; enabled: boolean; reason?: string }[] = [];

const agmServer = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  const P = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  const M = (req.method || 'GET').toUpperCase();
  const send = (code: number, obj: unknown) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (P === '/api/accounts' && M === 'GET') {
    const accounts = [...mockAccs.values()].map((a) => ({
      id: a.id,
      email: a.email,
      disabled: a.disabled,
      proxy_disabled: a.proxy_disabled,
      proxy_disabled_reason: a.proxy_disabled_reason,
      banned: a.banned,
      banned_code: a.banned ? 'TOS_VIOLATION' : null,
      ban_appeal_url: a.banned ? 'https://forms.gle/testAppeal' : null,
      quota: a.quotaMode === 'forbidden'
        ? { models: [], is_forbidden: true, forbidden_reason: 'TOS_VIOLATION', last_updated: Math.floor(Date.now() / 1000) }
        : a.quotaMode === 'empty_ok'
          ? { models: [], is_forbidden: false, last_updated: Math.floor(Date.now() / 1000) }
          : {
              models: [{ name: 'gemini-4-argon', percentage: 100, reset_time: new Date(Date.now() + 3600e3).toISOString() }],
              is_forbidden: false,
              subscription_tier: 'g1-pro-tier',
              last_updated: Math.floor(Date.now() / 1000),
            },
    }));
    return send(200, { accounts });
  }

  const mQuota = /^\/api\/accounts\/([^/]+)\/quota$/.exec(P);
  if (mQuota && M === 'GET') {
    const id = decodeURIComponent(mQuota[1]);
    const a = mockAccs.get(id);
    if (!a) return send(404, { error: 'not found' });
    quotaHits.push(id);
    if (a.quotaMode === 'error_500') return send(502, { error: 'upstream timeout' });
    if (a.quotaMode === 'forbidden') {
      return send(200, {
        models: [],
        is_forbidden: true,
        forbidden_reason: 'This service has been disabled in this account for violation of Terms of Service.',
        subscription_tier: null,
        last_updated: Math.floor(Date.now() / 1000),
      });
    }
    if (a.quotaMode === 'empty_ok') {
      return send(200, {
        models: [],
        is_forbidden: false,
        subscription_tier: null,
        last_updated: Math.floor(Date.now() / 1000),
      });
    }
    a.banned = false;
    if (a.quotaMode === 'released_auto_enable') {
      // 模拟上游 AGM 在解封后顺手打开了 proxy_disabled，验证门户是否能强制把它重新关死
      a.proxy_disabled = false;
      a.disabled = false;
    }
    return send(200, {
      models: [
        { name: 'gemini-4-argon', percentage: 100, reset_time: new Date(Date.now() + 3600e3).toISOString() },
        { name: 'claude-sonnet-4-6', percentage: 100, reset_time: new Date(Date.now() + 3600e3).toISOString() },
      ],
      is_forbidden: false,
      subscription_tier: 'g1-pro-tier',
      last_updated: Math.floor(Date.now() / 1000),
    });
  }

  const mToggle = /^\/api\/accounts\/([^/]+)\/toggle-proxy$/.exec(P);
  if (mToggle && M === 'POST') {
    const id = decodeURIComponent(mToggle[1]);
    const a = mockAccs.get(id);
    if (!a) return send(404, { error: 'not found' });
    const b = JSON.parse(raw || '{}');
    const enabled = Boolean(b.enabled);
    a.proxy_disabled = !enabled;
    a.proxy_disabled_reason = enabled ? null : String(b.reason || 'disabled');
    toggleCalls.push({ id, enabled, reason: b.reason });
    return send(200, { ok: true });
  }

  send(404, { error: 'unknown route' });
});

await new Promise<void>((resolve) => agmServer.listen(0, '127.0.0.1', resolve));
const agmPort = (agmServer.address() as AddressInfo).port;
const baseTmp = mkdtempSync(join(tmpdir(), 'agy-appealprobe-'));
process.env.DATA_DIR = baseTmp;
process.env.AGM_BASE_URL = `http://127.0.0.1:${agmPort}`;
process.env.AGM_ADMIN_PASSWORD = 'mock-admin-token';
process.env.DISCORD_BOT_TOKEN = 'mock-discord-bot-token';

const { run, one, setSetting } = await import('../src/db.ts');
const agm = await import('../src/agm.ts');
const quota = await import('../src/quota.ts');
const bot = await import('../src/bot.ts');
const ap = await import('../src/appealprobe.ts');

// 拦截发往 Discord 的请求以便断言 EVA 拍手 Embed 喜报文案与防重复
const origFetch = globalThis.fetch;
const discordPosts: { content: string; mentions: string[]; embeds: any[] }[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  if (url.startsWith('https://discord.com/api/v10/channels/')) {
    const body = JSON.parse(String(init?.body || '{}'));
    discordPosts.push({
      content: String(body.content || ''),
      mentions: Array.isArray(body.allowed_mentions?.users) ? body.allowed_mentions.users : [],
      embeds: Array.isArray(body.embeds) ? body.embeds : [],
    });
    return new Response(JSON.stringify({ id: 'msg-' + discordPosts.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return origFetch(input, init);
}) as typeof fetch;

after(async () => {
  globalThis.fetch = origFetch;
  await new Promise<void>((resolve) => agmServer.close(() => resolve()));
  rmSync(baseTmp, { recursive: true, force: true });
});

// 初始化测试用户与线上同款 Bot 设置（bot_stock_only=1 且未开 bot_proactive）
const t0 = Date.now();
run("INSERT INTO users(id, discord_id, name, role, active, created_at) VALUES(1, '123456789012345678', '站长', 'admin', 1, ?)", t0);
setSetting('bot_channel_id', '999888777666555');
setSetting('bot_mentions', '1');
setSetting('bot_stock_only', '1');

test('阶梯低频探狱算法：12h 冷静期、6h/24h/72h 阶梯与稳定错峰偏移', () => {
  const base = 1_800_000_000_000;
  assert.equal(ap.appealProbeIntervalMs(base, base + 6 * 3600e3), null); // 前 12 小时静默
  assert.equal(ap.appealProbeIntervalMs(base, base + 12 * 3600e3), ap.APPEAL_TIER1_GAP_MS); // 6h
  assert.equal(ap.appealProbeIntervalMs(base, base + 6 * 86400e3), ap.APPEAL_TIER1_GAP_MS); // 6h
  assert.equal(ap.appealProbeIntervalMs(base, base + 8 * 86400e3), ap.APPEAL_TIER2_GAP_MS); // 24h
  assert.equal(ap.appealProbeIntervalMs(base, base + 35 * 86400e3), ap.APPEAL_TIER3_GAP_MS); // 72h

  const j1 = ap.appealJitterMs('acc-alpha');
  const j2 = ap.appealJitterMs('acc-alpha');
  assert.equal(j1, j2);
  assert.ok(j1 >= 0 && j1 <= ap.APPEAL_JITTER_MAX_MS);

  // 未满 12h + jitter 绝不到期；满 12h + jitter 即到期
  const row = { auth_id: 'acc-alpha', appealed_at: base, appeal_checked_at: null, appeal_released_at: null };
  assert.equal(ap.isAppealDueForProbe(row, base + ap.APPEAL_COOL_MS + j1 - 1000), false);
  assert.equal(ap.isAppealDueForProbe(row, base + ap.APPEAL_COOL_MS + j1 + 1000), true);

  // 探过一次后需再等 6h 才到期
  const checkedRow = { ...row, appeal_checked_at: base + ap.APPEAL_COOL_MS + j1 + 1000 };
  assert.equal(ap.isAppealDueForProbe(checkedRow, checkedRow.appeal_checked_at + 5 * 3600e3), false);
  assert.equal(ap.isAppealDueForProbe(checkedRow, checkedRow.appeal_checked_at + 6 * 3600e3 + 1000), true);

  // 已解封放出后不再自动探狱
  assert.equal(ap.isAppealDueForProbe({ ...row, appeal_released_at: base + 20 * 3600e3 }, base + 30 * 3600e3), false);
});

test('双重验真 isQuotaProvenHealthy：防空响应与 403 误判解封', () => {
  assert.equal(agm.isQuotaProvenHealthy({ is_forbidden: true, models: [] }, { tier: null, credits: null, groups: [], models: null }), false);
  assert.equal(agm.isQuotaProvenHealthy({ is_forbidden: false, models: [] }, { tier: null, credits: null, groups: [], models: null }), false);
  assert.equal(
    agm.isQuotaProvenHealthy(
      { is_forbidden: false, models: [{ name: 'gemini-4-argon', percentage: 100 }] },
      { tier: 'PRO', credits: null, groups: [['gemini', 1, null]], models: [{ name: 'gemini-4-argon', frac: 1, reset: null }] },
    ),
    true,
  );
});

test('常规刷新与批量刷新自动跳过已认罪号；阶梯探狱精准识别 403/空响应/真解封并强制保持关闭+合并报喜', async () => {
  const appealedLongAgo = Date.now() - 20 * 3600e3; // 已蹲审 20 小时（过 12h 冷静期）
  const appealedFresh = Date.now() - 2 * 3600e3;    // 刚认罪 2 小时（仍在冷静期）

  mockAccs.set('healthy-1', { id: 'healthy-1', email: 'healthy1@gmail.com', disabled: false, proxy_disabled: false, proxy_disabled_reason: null, banned: false, quotaMode: 'released' });
  mockAccs.set('guilty-cool', { id: 'guilty-cool', email: 'cool@gmail.com', disabled: false, proxy_disabled: true, proxy_disabled_reason: 'banned: TOS_VIOLATION', banned: true, quotaMode: 'forbidden' });
  mockAccs.set('guilty-still', { id: 'guilty-still', email: 'still@gmail.com', disabled: false, proxy_disabled: true, proxy_disabled_reason: 'banned: TOS_VIOLATION', banned: true, quotaMode: 'forbidden' });
  mockAccs.set('guilty-empty', { id: 'guilty-empty', email: 'empty@gmail.com', disabled: false, proxy_disabled: true, proxy_disabled_reason: 'banned: TOS_VIOLATION', banned: true, quotaMode: 'empty_ok' });
  mockAccs.set('guilty-free-1', { id: 'guilty-free-1', email: 'free1@gmail.com', disabled: false, proxy_disabled: true, proxy_disabled_reason: 'banned: TOS_VIOLATION', banned: true, quotaMode: 'released_auto_enable' });
  mockAccs.set('guilty-free-2', { id: 'guilty-free-2', email: 'free2@gmail.com', disabled: false, proxy_disabled: true, proxy_disabled_reason: 'banned: TOS_VIOLATION', banned: true, quotaMode: 'released' });

  for (const a of mockAccs.values()) {
    const apAt = a.id === 'healthy-1' ? null : a.id === 'guilty-cool' ? appealedFresh : appealedLongAgo;
    const actUrl = a.id === 'healthy-1' ? null : 'https://forms.gle/testAppeal';
    run(
      `INSERT INTO accounts(auth_id, owner_id, email, shared, backend, created_at, appealed_at, action_url, action_kind, action_at)
       VALUES(?, 1, ?, 0, 'agm', ?, ?, ?, ?, ?)`,
      a.id, a.email, t0, apAt, actUrl, actUrl ? 'appeal' : null, actUrl ? t0 : null,
    );
  }

  // 1) 常规 refreshStale 与用户 refreshUserQuotas 均只能刷 healthy-1，绝不能碰任何已认罪号
  quotaHits.length = 0;
  await quota.refreshStale(10000, 0);
  assert.deepEqual(quotaHits, ['healthy-1']);

  quotaHits.length = 0;
  await agm.refreshUserQuotas(1);
  assert.deepEqual(quotaHits, ['healthy-1']);

  // 2) 运行一轮阶梯低频探狱：guilty-cool 在冷静期被跳过；其余 4 个到期号被探测
  quotaHits.length = 0;
  toggleCalls.length = 0;
  discordPosts.length = 0;
  const sweep = await ap.runAppealProbeSweep({ gapMs: 0, timeoutMs: 10000 });
  assert.equal(sweep.checked, 4);
  assert.equal(sweep.released, 2);
  assert.equal(quotaHits.includes('guilty-cool'), false);

  // guilty-still 仍在 403：记录 appeal_checked_at，不误清 appealed_at
  const rStill = one('SELECT appealed_at, appeal_checked_at, appeal_released_at, appeal_check_err, action_url FROM accounts WHERE auth_id = ?', 'guilty-still')!;
  assert.ok(rStill.appealed_at != null);
  assert.ok(rStill.appeal_checked_at != null);
  assert.equal(rStill.appeal_released_at, null);
  assert.equal(rStill.appeal_check_err, null);
  assert.equal(rStill.action_url, 'https://forms.gle/testAppeal');

  // guilty-empty 返回无模型空响应：绝不误判解封，记下 appeal_check_err 且保住 action_url
  const rEmpty = one('SELECT appealed_at, appeal_checked_at, appeal_released_at, appeal_check_err, action_url FROM accounts WHERE auth_id = ?', 'guilty-empty')!;
  assert.ok(rEmpty.appealed_at != null);
  assert.equal(rEmpty.appeal_released_at, null);
  assert.match(String(rEmpty.appeal_check_err || ''), /未返回有效模型/);
  assert.equal(rEmpty.action_url, 'https://forms.gle/testAppeal');

  // guilty-free-1 即使上游 AGM 顺手把开关打开了，门户也必须立刻强制把它关回 proxy_disabled=true！
  assert.equal(mockAccs.get('guilty-free-1')!.proxy_disabled, true);
  assert.ok(toggleCalls.some((c) => c.id === 'guilty-free-1' && c.enabled === false));

  // guilty-free-1 & guilty-free-2 均写入 appeal_released_at、保留 appealed_at 计算蹲审时长、清掉 action_url
  for (const id of ['guilty-free-1', 'guilty-free-2']) {
    const r = one('SELECT appealed_at, appeal_released_at, appeal_notified_at, action_url FROM accounts WHERE auth_id = ?', id)!;
    assert.ok(r.appealed_at != null);
    assert.ok(r.appeal_released_at != null);
    assert.ok(r.appeal_notified_at != null);
    assert.equal(r.action_url, null);
  }

  // 3) Discord EVA 拍手 Embed 报喜：即使站点开了 bot_stock_only=1，2 个同号主解封号仍应合并成 1 条喜报并 @ 号主
  assert.equal(discordPosts.length, 1);
  assert.match(discordPosts[0].content, /恭喜你/);
  assert.deepEqual(discordPosts[0].mentions, ['123456789012345678']);
  assert.equal(discordPosts[0].embeds.length, 1);
  const emb = discordPosts[0].embeds[0];
  assert.match(String(emb.title || ''), /账号补完计划.*2 个号集体出狱/);
  assert.match(String(emb.description || ''), /fre\*\*\*@gmail\.com/);
  assert.match(String(emb.description || ''), /保持关闭/);
  assert.match(String(emb.image?.url || ''), /eva-omedeto\.gif|congratulations-congratulations-gif\.gif/);
  assert.match(String(emb.footer?.text || ''), /致 Google 风控：再见/);

  // 再次触发 notifyAppealReleases 绝不重复发送
  const again = await bot.notifyAppealReleases();
  assert.equal(again, 0);
  assert.equal(discordPosts.length, 1);

  // 4) 手动探狱 60 秒冷却校验
  ap.resetManualProbeCooldowns();
  const m1 = await ap.probeAppealedAccount(1, 'guilty-still', { manual: true });
  assert.equal(m1.status, 'still_banned');
  await assert.rejects(
    () => ap.probeAppealedAccount(1, 'guilty-still', { manual: true }),
    (err: any) => err?.status === 429 && err?.code === 'too_soon',
  );
});

test('手动标记「已认罪」入池：健康号拒 400、403 号自动关号并纳入探狱与解封报喜、重复标记幂等不重置计时', async () => {
  // 1) 健康号禁止误标已认罪
  await assert.rejects(
    () => ap.markAccountAppealed(1, 'healthy-1'),
    (err: any) => err?.status === 400 && err?.code === 'not_forbidden',
  );

  // 2) 新建一个尚未认罪、甚至仍处于开启状态的 403 账号
  mockAccs.set('manual-403', {
    id: 'manual-403',
    email: 'selfappeal@gmail.com',
    disabled: false,
    proxy_disabled: false,
    proxy_disabled_reason: null,
    banned: true,
    quotaMode: 'forbidden',
  });
  run(
    `INSERT INTO accounts(auth_id, owner_id, email, shared, backend, created_at, quota_err, action_url, action_kind, action_at)
     VALUES('manual-403', 1, 'selfappeal@gmail.com', 0, 'agm', ?, '403 TOS_VIOLATION', 'https://forms.gle/testAppeal', 'appeal', ?)`,
    t0, t0,
  );

  toggleCalls.length = 0;
  const r1 = await ap.markAccountAppealed(1, 'manual-403');
  assert.equal(r1.alreadyMarked, false);
  assert.ok(r1.appealedAt > 0);
  // 必须已自动在 AGM 关停
  assert.equal(mockAccs.get('manual-403')!.proxy_disabled, true);
  assert.ok(toggleCalls.some((c) => c.id === 'manual-403' && c.enabled === false));

  // 3) 重复标记必须幂等，不重置原 appealed_at
  const r2 = await ap.markAccountAppealed(1, 'manual-403');
  assert.equal(r2.alreadyMarked, true);
  assert.equal(r2.appealedAt, r1.appealedAt);

  // 4) 纳入认罪池后常规刷新跳过它
  quotaHits.length = 0;
  await agm.refreshUserQuotas(1);
  assert.equal(quotaHits.includes('manual-403'), false);

  // 5) 后续 Google 放行后，探狱可识别解封、保持关闭并触发 EVA 拍手报喜
  mockAccs.get('manual-403')!.quotaMode = 'released';
  discordPosts.length = 0;
  ap.resetManualProbeCooldowns();
  const pr = await ap.probeAppealedAccount(1, 'manual-403', { manual: true });
  assert.equal(pr.status, 'released');
  assert.equal(mockAccs.get('manual-403')!.proxy_disabled, true);
  // 等异步报喜落库（或显式调用确认仅发 1 次）
  await new Promise((r) => setTimeout(r, 80));
  await bot.notifyAppealReleases();
  assert.equal(discordPosts.length, 1);
  assert.match(String(discordPosts[0].embeds[0]?.title || ''), /账号补完计划 · 刑满释放/);
  assert.match(String(discordPosts[0].embeds[0]?.description || ''), /sel\*\*\*@gmail\.com/);
});
