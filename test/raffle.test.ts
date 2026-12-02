// Discord 纯独立抽奖模块单元测试：时间解析、报名/取消、名单翻页、/查看抽奖、定时开奖、单文件与 ZIP 拆分双保险发奖
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = mkdtempSync(join(tmpdir(), 'agy-raffle-'));
process.env.DATA_DIR = baseTmp;
process.env.DISABLE_DISCORD = '1';

const raffle = await import('../src/discordraffle.ts');
const { writeZip } = await import('../src/zip.ts');
const { one, all } = await import('../src/db.ts');

after(() => {
  for (const t of raffle._internal.refreshTimers.values()) clearTimeout(t);
  raffle._internal.resetDeps();
  rmSync(baseTmp, { recursive: true, force: true });
});

const GUILD = '9001';
const CH = '8001';
const APP_ID = '7001';

const mkCmd = (id: string, userId: string, admin: boolean, opts: Record<string, unknown>, attachments?: Record<string, unknown>) => ({
  id,
  application_id: APP_ID,
  token: `tok_${id}`,
  guild_id: GUILD,
  channel_id: CH,
  member: {
    permissions: admin ? '8' : '0',
    nick: `昵称_${userId}`,
    user: { id: userId, username: `u_${userId}` },
  },
  data: {
    name: '抽奖',
    options: Object.entries(opts).map(([name, value]) => ({ name, value })),
    ...(attachments ? { resolved: { attachments } } : {}),
  },
});

const mkView = (userId: string, opts: Record<string, unknown> = {}, channelId = CH) => ({
  id: `v_${Date.now()}`,
  application_id: APP_ID,
  token: 'tok_view',
  guild_id: GUILD,
  channel_id: channelId,
  member: { permissions: '0', user: { id: userId, username: `u_${userId}` } },
  data: { name: '查看抽奖', options: Object.entries(opts).map(([name, value]) => ({ name, value })) },
});

const mkBtn = (customId: string, userId: string, admin = false, channelId = CH, messageId = '55555') => ({
  id: `b_${Date.now()}`,
  application_id: APP_ID,
  token: `tok_btn_${userId}`,
  guild_id: GUILD,
  channel_id: channelId,
  message: { id: messageId },
  member: {
    permissions: admin ? '8' : '0',
    nick: `群友_${userId}`,
    user: { id: userId, username: `u_${userId}` },
  },
  data: { custom_id: customId },
});

test('parseDrawTime: 支持相对时长、具体时刻、跨天顺延、日期与越界拦截', () => {
  // 固定基准：2026-11-25 14:00:00（本地时间）
  const base = new Date(2026, 10, 25, 14, 0, 0, 0).getTime();

  const r1 = raffle.parseDrawTime('30分钟', base);
  assert.equal(r1.ok, true);
  if (r1.ok) assert.equal(r1.ts, base + 30 * 60_000);

  const r2 = raffle.parseDrawTime('1h30m', base);
  assert.equal(r2.ok, true);
  if (r2.ok) assert.equal(r2.ts, base + 90 * 60_000);

  const r3 = raffle.parseDrawTime('45', base);
  assert.equal(r3.ok, true);
  if (r3.ok) assert.equal(r3.ts, base + 45 * 60_000);

  // 今天未到的时刻：20:30
  const r4 = raffle.parseDrawTime('20:30', base);
  assert.equal(r4.ok, true);
  if (r4.ok) assert.equal(r4.ts, new Date(2026, 10, 25, 20, 30, 0, 0).getTime());

  // 今天已过的时刻：13:00 自动顺延到明天 13:00
  const r5 = raffle.parseDrawTime('13:00', base);
  assert.equal(r5.ok, true);
  if (r5.ok) assert.equal(r5.ts, new Date(2026, 10, 26, 13, 0, 0, 0).getTime());

  // 今晚 8 点半 -> 20:30
  const r6 = raffle.parseDrawTime('今晚 8点半', base);
  assert.equal(r6.ok, true);
  if (r6.ok) assert.equal(r6.ts, new Date(2026, 10, 25, 20, 30, 0, 0).getTime());

  // 月日 + 时刻
  const r7 = raffle.parseDrawTime('11-26 20:00', base);
  assert.equal(r7.ok, true);
  if (r7.ok) assert.equal(r7.ts, new Date(2026, 10, 26, 20, 0, 0, 0).getTime());

  // 非法日期（2月30日）与过短/过长拦截
  assert.equal(raffle.parseDrawTime('2026-02-30 20:00', base).ok, false);
  assert.equal(raffle.parseDrawTime('30秒', base).ok, false);
  assert.equal(raffle.parseDrawTime('40天', base).ok, false);
  assert.equal(raffle.parseDrawTime('随便写写', base).ok, false);
});

test('基础无文件抽奖：发起、报名/取消、翻页查看名单、/查看抽奖与手动开奖', async () => {
  const calls: { url: string; method: string; body: any }[] = [];
  let now = new Date(2026, 10, 25, 14, 0, 0, 0).getTime();
  raffle._internal.setDeps({
    now: () => now,
    discord: () => ({ botToken: 'TEST_TOKEN', clientId: APP_ID, guildId: GUILD }),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, method: init?.method || 'GET', body: init?.body });
      if (u.includes('/messages/@original') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ id: '99001' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '99002' }), { status: 200 });
    }) as typeof fetch,
  });

  // 普通群友可直接发起无文件抽奖
  const created = raffle.handleCommand(mkCmd('10002', '100', false, { 奖品: '精美贴纸', 人数: 2, 说明: '欢迎参与' }));
  assert.equal(created.type, 4);
  assert.match(created.data.embeds[0].title, /精美贴纸/);
  assert.match(created.data.embeds[0].description, /欢迎参与/);

  // 25 人报名（测试翻页）
  for (let k = 1; k <= 25; k++) {
    now += 1000;
    const joinRes = raffle.handleComponent(mkBtn('raffle:toggle:10002', String(3000 + k)));
    assert.equal(joinRes.type, 4);
    assert.equal(joinRes.data.flags, 64);
    assert.match(joinRes.data.content, /报名成功/);
  }
  assert.equal(raffle._internal.getEntries('10002').length, 25);

  // 再次点击取消报名
  const cancelJoin = raffle.handleComponent(mkBtn('raffle:toggle:10002', '3025'));
  assert.match(cancelJoin.data.content, /已取消报名/);
  assert.equal(raffle._internal.getEntries('10002').length, 24);

  // 点「报名名单」看第一页 + 翻到第二页（允许跨频道翻页）
  const p1 = raffle.handleComponent(mkBtn('raffle:list:10002:0', '3001'));
  assert.equal(p1.type, 4);
  assert.match(p1.data.content, /第 1 \/ 2 页/);
  const p2 = raffle.handleComponent(mkBtn('raffle:listpage:10002:1', '3001', false, '8999'));
  assert.equal(p2.type, 7);
  assert.match(p2.data.content, /第 2 \/ 2 页/);
  assert.match(p2.data.content, /24\./);

  // /查看抽奖 看到进行中抽奖和报名名单
  const viewRes = raffle.handleViewCommand(mkView('3001'));
  assert.equal(viewRes.data.flags, 64);
  assert.match(viewRes.data.content, /精美贴纸/);
  assert.match(viewRes.data.content, /共 24 人报名/);

  // 普通成员不能开奖
  const noPermDraw = raffle.handleComponent(mkBtn('raffle:draw:10002', '3001', false));
  assert.match(noPermDraw.data.content, /只有发起人或服务器管理员/);

  // 发起人本人（非管理员）可手动开奖
  const drawn = raffle.handleComponent(mkBtn('raffle:draw:10002', '100', false));
  assert.equal(drawn.type, 7);
  assert.match(drawn.data.embeds[0].title, /已开奖/);
  await raffle._internal.flush();

  // 开奖频道公告真正带上了 users allowed_mentions
  const announce = calls.find((c) => c.method === 'POST' && c.url.endsWith(`/channels/${CH}/messages`));
  assert.ok(announce, '应发送开奖公告');
  const announcePayload = JSON.parse(String(announce.body));
  assert.equal(announcePayload.allowed_mentions.users.length, 2);

  // 开奖后再报名被拒
  const lateJoin = raffle.handleComponent(mkBtn('raffle:toggle:10002', '4001'));
  assert.match(lateJoin.data.content, /已结束/);
});

test('定时自动开奖：到点自动抽签，且无人报名自动流拍', async () => {
  let now = new Date(2026, 10, 25, 15, 0, 0, 0).getTime();
  const posted: string[] = [];
  raffle._internal.setDeps({
    now: () => now,
    discord: () => ({ botToken: 'TEST_TOKEN', clientId: APP_ID, guildId: GUILD }),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'POST' && u.endsWith(`/channels/${CH}/messages`)) {
        posted.push(JSON.parse(String(init.body)).content);
      }
      return new Response(JSON.stringify({ id: '77777' }), { status: 200 });
    }) as typeof fetch,
  });

  // 场次 A：2 分钟后开奖，有人报名
  raffle.handleCommand(mkCmd('20001', '100', true, { 奖品: '定时福利', 人数: 1, 开奖时间: '2分钟' }));
  raffle.handleComponent(mkBtn('raffle:toggle:20001', '5001'));

  // 场次 B：2 分钟后开奖，无人报名
  raffle.handleCommand(mkCmd('20002', '100', true, { 奖品: '流拍测试', 人数: 1, 开奖时间: '2分钟' }));

  // 未到时间不触发
  assert.equal(await raffle.processDueRaffles(now + 60_000), 0);

  // 到时间一次性处理两场
  now += 2 * 60_000 + 1000;
  assert.equal(await raffle.processDueRaffles(now), 2);
  assert.equal(raffle._internal.getRaffle('20001')?.status, 'drawn');
  assert.equal(raffle._internal.getRaffle('20002')?.status, 'drawn');
  assert.ok(posted.some((m) => m.includes('定时福利') && m.includes('<@5001>')));
  assert.ok(posted.some((m) => m.includes('流拍测试') && m.includes('流拍')));

  // 重复扫描幂等，不再重抽
  assert.equal(await raffle.processDueRaffles(now + 10_000), 0);
});

test('ZIP 拆分文件奖品：一人一份不重复、私信失败时按钮私密领奖兜底、7天自动清理', async () => {
  let now = new Date(2026, 10, 25, 16, 0, 0, 0).getTime();
  const zipBuf = writeZip([
    { name: 'acc_a.json', data: Buffer.from('{"acc":"A"}') },
    { name: 'acc_b.json', data: Buffer.from('{"acc":"B"}') },
    { name: 'acc_c.json', data: Buffer.from('{"acc":"C"}') },
  ]);
  const smallZip = writeZip([{ name: 'only_one.json', data: Buffer.from('{"acc":"1"}') }]);

  const dmSent: { channel: string; fileName: string; content: string }[] = [];
  const claimSent: { fileName: string; content: string }[] = [];
  let followupError = '';

  raffle._internal.setDeps({
    now: () => now,
    allowAnyAttachmentUrl: true,
    discord: () => ({ botToken: 'TEST_TOKEN', clientId: APP_ID, guildId: GUILD }),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u === 'https://cdn.discordapp.com/attachments/ok.zip') {
        return new Response(Uint8Array.from(zipBuf), { status: 200 });
      }
      if (u === 'https://cdn.discordapp.com/attachments/small.zip') {
        return new Response(Uint8Array.from(smallZip), { status: 200 });
      }
      if (u.endsWith('/users/@me/channels') && init?.method === 'POST') {
        const { recipient_id } = JSON.parse(String(init.body));
        // 模拟 6002 关闭私信导致无法发 DM
        if (recipient_id === '6002') return new Response('{"code":50007}', { status: 403 });
        return new Response(JSON.stringify({ id: `dm_${recipient_id}` }), { status: 200 });
      }
      if (u.includes('/channels/dm_') && init?.method === 'POST' && init.body instanceof FormData) {
        const f = init.body.get('files[0]') as File;
        dmSent.push({ channel: u, fileName: f.name, content: await f.text() });
        return new Response(JSON.stringify({ id: 'dm_msg_1' }), { status: 200 });
      }
      if (u.includes('/webhooks/') && u.endsWith('/messages/@original') && init?.method === 'PATCH') {
        if (init.body instanceof FormData) {
          const f = init.body.get('files[0]') as File;
          claimSent.push({ fileName: f.name, content: await f.text() });
        }
        return new Response(JSON.stringify({ id: '88001' }), { status: 200 });
      }
      if (u.includes('/webhooks/') && init?.method === 'POST' && !u.endsWith('/messages/@original')) {
        followupError = JSON.parse(String(init.body)).content;
        return new Response(JSON.stringify({ id: 'err_1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '88002' }), { status: 200 });
    }) as typeof fetch,
  });

  // 1. 包内文件数不足（1个文件却设抽2人）：应拦截并清理
  const badDeferred = raffle.handleCommand(mkCmd(
    '30001', '100', true,
    { 奖品: '不够分测试', 人数: 2, 奖品文件: 'att_small', 发奖方式: 'split_zip' },
    { att_small: { id: 'att_small', filename: 'small.zip', size: smallZip.byteLength, url: 'https://cdn.discordapp.com/attachments/small.zip' } },
  ));
  assert.equal(badDeferred.type, 5);
  await raffle._internal.flush();
  assert.match(followupError, /只有 1 个有效文件/);
  assert.equal(raffle._internal.getRaffle('30001'), undefined);

  // 2. 正常 ZIP 拆分抽奖（3个文件抽2人）
  const okDeferred = raffle.handleCommand(mkCmd(
    '30002', '100', true,
    { 奖品: '成品号盲盒', 人数: 2, 奖品文件: 'att_ok', 发奖方式: 'split_zip' },
    { att_ok: { id: 'att_ok', filename: 'ok.zip', size: zipBuf.byteLength, url: 'https://cdn.discordapp.com/attachments/ok.zip' } },
  ));
  assert.equal(okDeferred.type, 5);
  await raffle._internal.flush();

  const r = raffle._internal.getRaffle('30002');
  assert.ok(r, '抽奖应成功落库');
  assert.equal(r.prize_mode, 'split_zip');
  assert.equal(r.message_id, '88001');

  // 两人报名：6001（开私信）与 6002（关私信），6003 未报名
  raffle.handleComponent(mkBtn('raffle:toggle:30002', '6001'));
  raffle.handleComponent(mkBtn('raffle:toggle:30002', '6002'));

  // 手动开奖
  const drawRes = raffle.handleComponent(mkBtn('raffle:draw:30002', '100', true));
  assert.equal(drawRes.type, 7);
  // 卡片上应带「领取奖品」按钮
  const btnLabels = drawRes.data.components[0].components.map((b: any) => b.label);
  assert.ok(btnLabels.includes('领取奖品'));
  await raffle._internal.flush();

  // 检查分配记录：2 人拿到互不重复的文件
  const deliveries = all('SELECT * FROM discord_raffle_deliveries WHERE raffle_id = ?', '30002') as any[];
  assert.equal(deliveries.length, 2);
  assert.notEqual(deliveries[0].file_name, deliveries[1].file_name);

  // 6001 私信发送成功，6002 私信被拒记为 failed
  const d1 = deliveries.find((d) => d.user_id === '6001');
  const d2 = deliveries.find((d) => d.user_id === '6002');
  assert.equal(d1.dm_status, 'sent');
  assert.equal(d2.dm_status, 'failed');
  assert.equal(dmSent.length, 1);

  // 非中奖者 6003 点「领取奖品」被拒
  const nonWinner = raffle.handleComponent(mkBtn('raffle:claim:30002', '6003'));
  assert.equal(nonWinner.type, 4);
  assert.match(nonWinner.data.content, /只有本轮中奖者/);

  // 关私信的中奖者 6002 点「领取奖品」走延迟私密附件回传成功
  const claim2 = raffle.handleComponent(mkBtn('raffle:claim:30002', '6002'));
  assert.equal(claim2.type, 5);
  assert.equal(claim2.data.flags, 64);
  await raffle._internal.flush();
  assert.equal(claimSent.length, 1);
  assert.equal(claimSent[0].fileName, d2.file_name);
  const d2After = one('SELECT claimed_at FROM discord_raffle_deliveries WHERE raffle_id = ? AND user_id = ?', '30002', '6002');
  assert.ok(d2After?.claimed_at, '应记录已领奖时间');

  // 7 天后自动清理磁盘奖品文件，清理后再点领奖提示已清理
  const prizeDir = join(baseTmp, 'raffle-prizes', '30002');
  assert.equal(existsSync(prizeDir), true);
  assert.equal(raffle.cleanupExpiredPrizes(now + raffle.PRIZE_RETENTION_MS + 1000), 1);
  assert.equal(existsSync(prizeDir), false);

  const expiredClaim = raffle.handleComponent(mkBtn('raffle:claim:30002', '6002'));
  assert.equal(expiredClaim.type, 4);
  assert.match(expiredClaim.data.content, /7 天/);
});
