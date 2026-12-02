// 赛狗随机意外事件 & 道具赛全量单元测试：真消失（被吃/迷路/黑洞）、倒跑、互换、10 大道具仿真、Discord <@用户ID> 高亮播报与长期公平性
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = mkdtempSync(join(tmpdir(), 'agy-race-events-'));
process.env.DATA_DIR = baseTmp;
process.env.DISABLE_DISCORD = '1';

const { run, one } = await import('../src/db.ts');
const fun = await import('../src/fun.ts');
const dcRace = await import('../src/discordrace.ts');
const raceRender = await import('../src/racerender.ts');

after(() => {
  raceRender.shutdownRaceRenderer();
  rmSync(baseTmp, { recursive: true, force: true });
});

let seq = 100000;
function mkUser(name: string, role = 'user'): fun.FunUser & { discordId: string } {
  const discordId = String(++seq);
  const id = Number(
    run(
      'INSERT INTO users(discord_id, name, role, active, created_at) VALUES(?,?,?,1,?)',
      discordId, name, role, Date.now(),
    ).lastInsertRowid,
  );
  return { id, role, discordId };
}

function walletOf(uid: number) {
  return one('SELECT bones, red, owed FROM fun_wallet WHERE user_id = ?', uid) as { bones: number; red: number; owed: number };
}

test('全部 10 只动物的 9 种经典意外剧本均有效且无残留占位符', () => {
  const kinds: fun.RaceEventKind[] = ['boost', 'stumble', 'clash', 'reverse', 'swap', 'vanish', 'ko', 'sweep', 'void'];
  for (let d = 0; d < fun.DOGS.length; d++) {
    const other1 = (d + 1) % fun.DOGS.length;
    const other2 = (d + 2) % fun.DOGS.length;
    const owners = { [d]: '阿强', [other1]: '阿明', [other2]: '小红' };
    for (const kind of kinds) {
      const res = fun.runPlan([d, other1, other2], undefined, { kind, actor: d, target: other1 }, 'classic', owners);
      assert.equal(res.events.length, 1, `dog=${d} kind=${kind} 应生成 1 条事件`);
      const ev = res.events[0];
      assert.equal(ev.actor, d);
      assert.equal(ev.kind, kind);
      assert.ok(ev.title.length >= 3);
      assert.ok(ev.text.length >= 8);
      assert.ok(!ev.text.includes('{a}') && !ev.text.includes('{t}'), `存在未替换占位符: ${ev.text}`);
      assert.ok(ev.text.includes('阿强的'), `事件文本应带玩家归属名: ${ev.text}`);
      assert.ok(ev.at > 0 && ev.at <= res.endMs, `事件触发时刻应在赛程内`);
    }
  }
});

test('野狼发狂清场：被吃掉的小动物直接从跑道彻底消失，Discord 播报带 <@用户ID> 的野狼', () => {
  const u1 = mkUser('狼王阿强');
  const u2 = mkUser('小鸡阿明');
  const u3 = mkUser('乌龟阿红');
  const u4 = mkUser('鸭子阿刚');

  const { id } = fun.raceCreate(u1, { size: 4, mode: 'ready', fee: 10 }, 'dc');
  fun.raceDog(u1, id, 4); // 🐺 野狼
  fun.raceJoin(u2, id); fun.raceDog(u2, id, 5); // 🐓 铁爪
  fun.raceJoin(u3, id); fun.raceDog(u3, id, 8); // 🐢 玄甲
  fun.raceJoin(u4, id); fun.raceDog(u4, id, 9); // 🦆 疾风

  fun.raceReady(u1, id);
  fun.raceReady(u2, id);
  fun.raceReady(u3, id);
  fun.raceReady(u4, id, undefined, { kind: 'sweep', actor: 4 });

  const v = fun.raceGet(u1.id, id);
  assert.equal(v.voided, false);
  assert.equal(v.swept, true);

  const wolf = v.seats.find((s) => s.dog === 4)!;
  const victims = v.seats.filter((s) => s.dog !== 4);
  assert.equal(wolf.place, 1);
  assert.equal(wolf.win, 40, '野狼清场应独吞全部 40 🦴 奖池');
  for (const s of victims) {
    assert.equal(s.win, 0);
    assert.equal(s.place, null);
    assert.equal(s.out?.badge, '被吃没了');
  }

  // Discord 渲染核验：带 <@discordId> 的野狼/铁爪/玄甲/疾风，受害者整条跑道彻底消失
  const ev = v.events[0];
  const duringMsg = dcRace.render(v as unknown as dcRace.View, v.startAt! + ev.at + 300);
  assert.equal(duringMsg.done, false);
  assert.ok(duringMsg.content.includes(`<@${u1.discordId}> 的野狼`), `应带主角用户 ID: ${duringMsg.content}`);
  assert.ok(duringMsg.content.includes(`<@${u2.discordId}> 的铁爪`), `应带受害者用户 ID: ${duringMsg.content}`);
  assert.ok(duringMsg.content.includes('已消失·被吃没了'));
  assert.ok(!duringMsg.content.includes('🐓'), '被吃掉后跑道上不应再留小鸡图标');
  assert.ok(!duringMsg.content.includes('🐢'), '被吃掉后跑道上不应再留乌龟图标');
  assert.ok(duringMsg.content.includes('🔥狂暴'));

  const doneMsg = dcRace.render(v as unknown as dcRace.View, v.endAt! + 100);
  assert.equal(doneMsg.done, true);
  assert.ok(doneMsg.content.includes('独吞全池'));
  assert.ok(doneMsg.content.includes('已消失·被吃没了'));
  assert.ok(doneMsg.content.includes(`<@${u1.discordId}> 的野狼`));

  const roomMsg = dcRace.renderRoom(v as unknown as dcRace.View, '', v.endAt! + 100);
  assert.ok(roomMsg.content.includes(`<@${u1.discordId}> 的野狼 +40🦴`));
});

test('迷路消失（vanish）：3 人局卷毛迷路失踪后剩余 2 人分完奖池；2 人局对手迷路则另一方独吞', () => {
  const u1 = mkUser('卷毛哥');
  const u2 = mkUser('闪电侠');
  const u3 = mkUser('大金毛');

  const { id } = fun.raceCreate(u1, { size: 3, mode: 'ready', fee: 10 }, 'dc');
  fun.raceDog(u1, id, 1); // 🐩 卷毛
  fun.raceJoin(u2, id); fun.raceDog(u2, id, 0);
  fun.raceJoin(u3, id); fun.raceDog(u3, id, 2);
  fun.raceReady(u1, id); fun.raceReady(u2, id);
  fun.raceReady(u3, id, undefined, { kind: 'vanish', actor: 1 });

  const v = fun.raceGet(u1.id, id);
  const poodle = v.seats.find((s) => s.dog === 1)!;
  assert.equal(poodle.win, 0);
  assert.equal(poodle.place, null);
  assert.equal(poodle.out?.badge, '迷路消失');

  const survivors = v.seats.filter((s) => s.dog !== 1);
  assert.equal(survivors.reduce((sum, s) => sum + (s.win || 0), 0), 30, '幸存 2 人应分完 30 🦴');

  const ev = v.events[0];
  const during = dcRace.render(v as unknown as dcRace.View, v.startAt! + ev.at + 300);
  assert.ok(during.content.includes(`<@${u1.discordId}> 的卷毛`));
  assert.ok(during.content.includes('已消失·迷路消失'));
  assert.ok(!during.content.includes('🐩'), '迷路后跑道上不应再留卷毛图标');

  // 2 人局对手迷路，幸存者独吞 100%
  const a = mkUser('两人A');
  const b = mkUser('两人B');
  const r2 = fun.raceCreate(a, { size: 2, mode: 'ready', fee: 10 }, 'dc').id;
  fun.raceDog(a, r2, 2); // 金毛（将溜去吃串）
  fun.raceJoin(b, r2); fun.raceDog(b, r2, 8);
  fun.raceReady(a, r2);
  fun.raceReady(b, r2, undefined, { kind: 'vanish', actor: 2 });
  const v2 = fun.raceGet(b.id, r2);
  assert.equal(v2.swept, true);
  assert.equal(v2.seats.find((s) => s.dog === 8)!.win, 20, '2 人局对手溜去吃串后幸存者独吞 20 🦴');
});

test('迷糊倒跑（reverse）与位置互换（swap）：折线轨迹真实倒退与瞬移互换', () => {
  const resRev = fun.runPlan([0, 4, 6], undefined, { kind: 'reverse', actor: 6 }, 'classic', { 0: 'A', 4: 'B', 6: 'C' });
  const ev = resRev.events[0];
  assert.equal(ev.kind, 'reverse');
  const pAt = fun.samplePos(resRev.tracks[6], resRev.plan[6], ev.at);
  const pAfter = fun.samplePos(resRev.tracks[6], resRev.plan[6], ev.at + 700);
  assert.ok(pAfter < pAt, `倒跑后进度应真正减小: before=${pAt}, after=${pAfter}`);

  const resSwap = fun.runPlan([0, 4, 6], undefined, { kind: 'swap', actor: 0, target: 4 }, 'classic', { 0: 'A', 4: 'B', 6: 'C' });
  const sev = resSwap.events[0];
  assert.equal(sev.kind, 'swap');
  assert.ok(sev.text.includes('A的闪电') && sev.text.includes('B的野狼'));
});

test('道具赛（item）：Discord /赛狗 玩法:item 开房、❓ 道具箱、黑洞吸人消失与奖池 100% 精准分配', () => {
  const u1 = mkUser('道具王');
  const u2 = mkUser('倒霉蛋');
  const u3 = mkUser('吃瓜人');

  // 通过 Discord onCommand 以 玩法=item 开房
  const cmdReply = dcRace.onCommand({
    member: { user: { id: u1.discordId } },
    data: { options: [{ name: '玩法', value: 'item' }, { name: '人数', value: 3 }, { name: '发车', value: 'ready' }, { name: '入场费', value: 10 }] },
  });
  assert.ok(cmdReply.race, '应成功创建道具赛房间');
  assert.ok(cmdReply.msg?.content.includes('道具赛'));

  const id = cmdReply.race!;
  fun.raceDog(u1, id, 4); // 野狼
  fun.raceJoin(u2, id); fun.raceDog(u2, id, 5); // 铁爪
  fun.raceJoin(u3, id); fun.raceDog(u3, id, 8); // 玄甲
  fun.raceReady(u1, id);
  fun.raceReady(u2, id);
  fun.raceReady(u3, id, undefined, { kind: 'item', actor: 4, target: 5, item: 'blackhole' });

  const v = fun.raceGet(u1.id, id);
  assert.equal(v.ruleset, 'item');
  assert.ok(v.boxes.length >= 9, '3 人道具赛应布置 9 个问号道具箱');
  assert.ok(v.events.some((e) => e.item === '🕳️' && e.out === true), '应触发终极黑洞吸走淘汰');

  // 刚发车时跑道上能看到 ❓ 道具箱
  const early = dcRace.render(v as unknown as dcRace.View, v.startAt! + 300);
  assert.ok(early.content.includes('❓'), `刚发车道具赛跑道应显示 ❓ 道具箱:\n${early.content}`);
  assert.ok(early.content.includes('道具赛'));

  // 黑洞触发后受害者铁爪从跑道消失，并带 <@discordId> 播报
  const bh = v.events.find((e) => e.item === '🕳️')!;
  const afterBh = dcRace.render(v as unknown as dcRace.View, v.startAt! + bh.at + 300);
  assert.ok(afterBh.content.includes('已消失·吸入黑洞'), `黑洞触发后应消失:\n${afterBh.content}`);
  assert.ok(afterBh.content.includes(`<@${u1.discordId}> 的野狼`));
  assert.ok(afterBh.content.includes(`<@${u2.discordId}> 的铁爪`));

  // 奖池总额精确无损分给幸存者
  const totalWin = v.seats.reduce((sum, s) => sum + (s.win || 0), 0);
  assert.equal(totalWin, 30, '道具赛不论淘汰几人，幸存者必须分完 100% 奖池');
});

test('全场作废彩蛋（void）：黑背查封时红/白骨头严格原路退回，防止红骨头洗白', () => {
  const redUser = mkUser('借钱玩家');
  const whiteUser = mkUser('白骨头玩家');

  fun.borrow(redUser, 10);
  const { id } = fun.raceCreate(redUser, { size: 2, mode: 'ready', fee: 10 }, 'dc');
  fun.raceDog(redUser, id, 3); // 🐕‍🦺 黑背
  fun.raceJoin(whiteUser, id); fun.raceDog(whiteUser, id, 0);

  fun.raceReady(redUser, id);
  fun.raceReady(whiteUser, id, undefined, { kind: 'void', actor: 3 });

  const v = fun.raceGet(redUser.id, id);
  assert.equal(v.voided, true);
  assert.deepEqual(v.order, []);
  const afterRed = walletOf(redUser.id);
  assert.equal(afterRed.red, 10, '红骨头入场费作废退还必须退回 red，不可洗白为 bones');
  assert.equal(afterRed.bones, 20);
  assert.equal(walletOf(whiteUser.id).bones, 20);

  const doneMsg = dcRace.render(v as unknown as dcRace.View, v.endAt! + 100);
  assert.ok(doneMsg.content.includes('比赛作废'));
  assert.ok(doneMsg.content.includes(`<@${redUser.discordId}> 的黑背`));
});

test('长期公平性验证：经典赛 3000 场与道具赛 2000 场各动物胜率均等、全道具稳定触发', () => {
  const dogs = [0, 1, 4, 8];
  // 经典赛 3000 场
  const cWins = new Map<number, number>(dogs.map((d) => [d, 0]));
  const cKinds = new Map<string, number>();
  let cDone = 0;
  for (let i = 0; i < 3000; i++) {
    const res = fun.runPlan(dogs);
    if (!res.events.length) cKinds.set('none', (cKinds.get('none') || 0) + 1);
    for (const ev of res.events) cKinds.set(ev.kind, (cKinds.get(ev.kind) || 0) + 1);
    if (!res.voided) { cDone++; cWins.set(res.order[0], (cWins.get(res.order[0]) || 0) + 1); }
  }
  for (const k of ['none', 'boost', 'stumble', 'clash', 'reverse', 'swap', 'vanish', 'ko', 'sweep', 'void']) {
    assert.ok((cKinds.get(k) || 0) > 30, `经典赛事件 ${k} 触发次数过低: ${cKinds.get(k)}`);
  }
  for (const d of dogs) {
    const rate = (cWins.get(d) || 0) / cDone;
    assert.ok(rate > 0.21 && rate < 0.29, `经典赛 dog=${d} 胜率 ${rate.toFixed(4)} 超出公平区间`);
  }

  // 24 种神装全量触达与道具赛 2000 场公平性验证
  const iWins = new Map<number, number>(dogs.map((d) => [d, 0]));
  const items = new Map<string, number>();
  for (let i = 0; i < 2000; i++) {
    const res = fun.runPlan(dogs, undefined, undefined, 'item');
    assert.ok(res.events.length >= 2, '道具赛应稳定触发多条道具事件');
    for (const ev of res.events) if (ev.item) items.set(ev.item, (items.get(ev.item) || 0) + 1);
    iWins.set(res.order[0], (iWins.get(res.order[0]) || 0) + 1);
  }
  for (const icon of Object.values(fun.ITEM_ICON)) {
    assert.ok((items.get(icon) || 0) > 15, `道具 ${icon} 触发次数过低: ${items.get(icon)}`);
  }
  for (const d of dogs) {
    const rate = (iWins.get(d) || 0) / 2000;
    assert.ok(rate > 0.21 && rate < 0.29, `道具赛 dog=${d} 胜率 ${rate.toFixed(4)} 超出公平区间`);
  }
});

test('新节奏、多幕反转、蓝龟核弹与命运大轮盘、Discord 标尺与滚动战报验证', () => {
  const dogs = [0, 1, 4, 8];
  // 1) 经典赛 300 场节奏与跌宕性统计
  let cDur = 0, cEv = 0, cLead = 0;
  for (let i = 0; i < 300; i++) {
    const r = fun.runPlan(dogs);
    const st = fun.raceStats(r.tracks, r.plan, r.order, r.events, r.endMs);
    cDur += r.endMs;
    cEv += r.events.length;
    cLead += st.leadChanges;
  }
  assert.ok(cDur / 300 >= 17500 && cDur / 300 <= 23500, `经典赛平均时长应落在 17.5~23.5s，实际 ${(cDur / 300 / 1000).toFixed(2)}s`);
  assert.ok(cEv / 300 >= 2.8, `经典赛平均事件数应 >= 2.8，实际 ${(cEv / 300).toFixed(2)}`);
  assert.ok(cLead / 300 >= 2.2, `经典赛平均领跑易主次数应 >= 2.2，实际 ${(cLead / 300).toFixed(2)}`);

  // 2) 道具赛 300 场：4 排问号箱、时长与乱斗密度
  let iDur = 0, iEv = 0, iLead = 0;
  for (let i = 0; i < 300; i++) {
    const r = fun.runPlan(dogs, undefined, undefined, 'item');
    assert.equal(r.boxes.length, dogs.length * 4, '4 人道具赛应布置 16 个问号箱');
    const st = fun.raceStats(r.tracks, r.plan, r.order, r.events, r.endMs);
    iDur += r.endMs;
    iEv += r.events.length;
    iLead += st.leadChanges;
  }
  assert.ok(iDur / 300 >= 19500 && iDur / 300 <= 26500, `道具赛平均时长应落在 19.5~26.5s，实际 ${(iDur / 300 / 1000).toFixed(2)}s`);
  assert.ok(iEv / 300 >= 6.0, `道具赛平均道具波数应 >= 6.0，实际 ${(iEv / 300).toFixed(2)}`);
  assert.ok(iLead / 300 >= 3.2, `道具赛平均领跑易主次数应 >= 3.2，实际 ${(iLead / 300).toFixed(2)}`);

  // 3) 蓝龟核弹与命运大轮盘定向触发 + Discord 标尺 & 多条滚动战报渲染
  const u1 = mkUser('核弹手');
  const u2 = mkUser('轮盘王');
  const u3 = mkUser('吃瓜三');
  const u4 = mkUser('吃瓜四');
  const { id } = fun.raceCreate(u1, { ruleset: 'item', size: 4, mode: 'ready', fee: 5 }, 'web');
  fun.raceDog(u1, id, 0);
  fun.raceJoin(u2, id); fun.raceDog(u2, id, 1);
  fun.raceJoin(u3, id); fun.raceDog(u3, id, 2);
  fun.raceJoin(u4, id); fun.raceDog(u4, id, 3);
  fun.raceReady(u1, id); fun.raceReady(u2, id); fun.raceReady(u3, id);
  fun.raceReady(u4, id, undefined, { kind: 'item', actor: 1, item: 'roulette' });

  const v = fun.raceGet(u1.id, id);
  assert.ok(v.stats && v.stats.durationMs > 10000, 'raceGet 应附带有效的赛事高光统计 stats');
  assert.ok(v.events.some((e) => e.item === '🎲' && e.fx === 'shuffle'), '应成功触发命运大轮盘洗牌');
  assert.ok(v.events.length >= 4, '道具赛应触发多条事件便于展示滚动战报');

  const midT = v.events[Math.min(3, v.events.length - 1)].at + 200;
  const midMsg = dcRace.render(v as unknown as dcRace.View, v.startAt! + midT);
  assert.ok(midMsg.content.includes('0%') && midMsg.content.includes('50%') && midMsg.content.includes('100%'), 'Discord 跑道应包含进度标尺');
  assert.ok(midMsg.content.includes('> ▶ '), 'Discord 赛中战报应高亮最新一条事件');
  const feedLines = midMsg.content.split('\n').filter((l) => l.startsWith('> '));
  assert.ok(feedLines.length >= 2 && feedLines.length <= 3, `Discord 赛中应展示最近 2~3 条滚动战报，实际 ${feedLines.length} 条`);

  // 蓝龟核弹定向触发校验（可能直接炸飞头名，也可能被铁锅盾弹开）
  const bsRes = fun.runPlan(dogs, undefined, { kind: 'item', actor: 1, item: 'blueshell' }, 'item');
  assert.ok(bsRes.events.some((e) => e.item === '🧨' && (e.fx === 'bomb' || e.shielded)), '应成功触发蓝龟核弹（命中或被铁锅盾弹开）');
});

test('旧数据库记录兼容：events_json / tracks_json 为 NULL 时读取与 Discord 渲染不报错', () => {
  const u1 = mkUser('老玩家1');
  const u2 = mkUser('老玩家2');
  const { id } = fun.raceCreate(u1, { size: 2, mode: 'full', fee: 5 }, 'web');
  fun.raceJoin(u2, id, [u1.id, u2.id]);
  run('UPDATE fun_race SET events_json = NULL, tracks_json = NULL WHERE id = ?', id);

  const v = fun.raceGet(u1.id, id);
  assert.deepEqual(v.events, []);
  assert.equal(v.tracks, null);
  const msg = dcRace.render(v as unknown as dcRace.View, v.endAt! + 100);
  assert.equal(msg.done, true);
  assert.ok(msg.content.includes(`赛狗 #${id}`));
});

test('Discord 满幅美化渲染全链路：候场海报、起跑图、实况动图 GIF、领奖台与赛后重看/返回按钮', async () => {
  process.env.FORCE_RACE_RENDER = '1';
  try {
    const u1 = mkUser('满幅一号');
    const u2 = mkUser('满幅二号');
    const u3 = mkUser('满幅三号');

    // 1) /赛狗 异步命令返回 multipart 满幅候场海报 JPEG
    const cmdOut = await dcRace.handleCommandAsync({
      member: { user: { id: u1.discordId } },
      data: { options: [{ name: '玩法', value: 'item' }, { name: '人数', value: 3 }, { name: '发车', value: 'ready' }, { name: '入场费', value: 5 }] },
    });
    assert.equal(cmdOut.kind, 'raw', '开房命令应返回带满幅候场图的 multipart 响应');
    assert.ok(cmdOut.contentType.includes('multipart/form-data'));
    assert.ok(cmdOut.body.includes(Buffer.from('race-lobby-')), 'multipart 应附带候场海报文件名');
    assert.ok(cmdOut.body.includes(Buffer.from([0xff, 0xd8, 0xff])), 'multipart 应含合法 JPEG 字节');

    // 查出刚建的房并完成发车
    const row = one('SELECT id FROM fun_race ORDER BY id DESC LIMIT 1') as { id: number };
    const id = Number(row.id);
    fun.raceJoin(u2, id); fun.raceJoin(u3, id);
    fun.raceReady(u1, id); fun.raceReady(u2, id); fun.raceReady(u3, id);
    const v = fun.raceGet(u1.id, id);

    // 2) 起跑图、整场实况 GIF（含缓存命中）与颁奖领奖台图全部成功生成
    const startImg = await raceRender.renderRaceMedia('start', v);
    assert.ok(startImg && startImg.data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), '起跑图应为合法 JPEG');

    const gif = await raceRender.renderRaceMedia('gif', v);
    assert.ok(gif && gif.data.subarray(0, 6).toString('ascii') === 'GIF89a', '实况动图应为合法 GIF89a');
    assert.ok(gif!.data.length > 50 * 1024 && gif!.data.length < 4 * 1024 * 1024, `实况 GIF 体积应在合理范围，实际 ${(gif!.data.length / 1024).toFixed(1)}KB`);
    assert.equal(raceRender.getCachedGif(id), gif, '实况 GIF 应写入 LRU 内存缓存');

    const doneImg = await raceRender.renderRaceMedia('done', v);
    assert.ok(doneImg && doneImg.data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), '颁奖台海报应为合法 JPEG');

    // 3) 赛后点击「重看比赛实况」按钮：命中缓存毫秒级返回 multipart GIF + 返回颁奖台按钮
    const replayOut = await dcRace.handleComponentAsync({ data: { custom_id: `race:${id}:replay` } });
    assert.equal(replayOut.kind, 'raw');
    assert.ok(replayOut.body.includes(Buffer.from('GIF89a')), '重看实况按钮应直接附带实况 GIF');
    assert.ok(replayOut.body.includes(Buffer.from(`race:${id}:podium`)), '回放态应挂载返回颁奖台按钮');

    // 4) 点击「返回颁奖台」按钮：返回 multipart 领奖台海报 + 重看比赛实况按钮
    const podOut = await dcRace.handleComponentAsync({ data: { custom_id: `race:${id}:podium` } });
    assert.equal(podOut.kind, 'raw');
    assert.ok(podOut.body.includes(Buffer.from(`race-done-${id}.jpg`)), '返回颁奖台应附带领奖台海报');
    assert.ok(podOut.body.includes(Buffer.from(`race:${id}:replay`)), '颁奖台态应挂载重看比赛实况按钮');
  } finally {
    delete process.env.FORCE_RACE_RENDER;
  }
});

test('大逃杀（royale）与炸弹传花（bomb）双新模式：死神线/岩浆吃鸡独吞、炸弹读秒甩锅、6大天气与满幅渲染全链路', async () => {
  process.env.FORCE_RACE_RENDER = '1';
  try {
    // 1) 4 人大逃杀：2 道血红死神线淘汰 2 人，最终冠军独吞 100% 奖池
    const u1 = mkUser('吃鸡一');
    const u2 = mkUser('吃鸡二');
    const u3 = mkUser('吃鸡三');
    const u4 = mkUser('吃鸡四');
    const rRoy = dcRace.onCommand({
      member: { user: { id: u1.discordId } },
      data: { options: [{ name: '玩法', value: 'royale' }, { name: '人数', value: 4 }, { name: '发车', value: 'full' }, { name: '入场费', value: 10 }] },
    });
    assert.ok(rRoy.race);
    const rid = rRoy.race!;
    fun.raceJoin(u2, rid); fun.raceJoin(u3, rid); fun.raceJoin(u4, rid);
    const vr = fun.raceGet(u1.id, rid);
    assert.equal(vr.ruleset, 'royale');
    assert.ok(vr.weather && fun.isRaceWeather(vr.weather), '应抽取随机赛场天气');
    assert.equal(vr.gates.length, 2, '4 人大逃杀应布置 2 道死神线');
    const winnersR = vr.seats.filter((s) => (s.win || 0) > 0);
    assert.equal(winnersR.length, 1, '大逃杀模式应仅冠军一人吃鸡独吞奖池');
    assert.equal(winnersR[0].win, 40, '吃鸡冠军应独拿全部 40 🦴');
    const royLobby = await raceRender.renderRaceMedia('lobby', { ...vr, phase: 'wait' });
    const royGif = await raceRender.renderRaceMedia('gif', vr);
    const royDone = await raceRender.renderRaceMedia('done', vr);
    assert.ok(royLobby && royGif && royDone, '大逃杀海报/GIF/颁奖台均应成功渲染');

    // 2) 2 人大逃杀：死神岩浆激光墙追猎
    const resDuel = fun.runPlan([0, 1], undefined, undefined, 'royale');
    assert.ok(resDuel.lava && resDuel.lava.length >= 2, '2 人大逃杀应生成死神岩浆激光墙轨迹');

    // 3) 4 人炸弹传花：读秒炸弹甩锅与爆破淘汰 + 奖池 100% 分配 + 满幅 GIF 渲染
    const b1 = mkUser('传花一');
    const b2 = mkUser('传花二');
    const b3 = mkUser('传花三');
    const b4 = mkUser('传花四');
    const { id: bid } = fun.raceCreate(b1, { ruleset: 'bomb', size: 4, mode: 'full', fee: 10 }, 'dc');
    fun.raceJoin(b2, bid); fun.raceJoin(b3, bid); fun.raceJoin(b4, bid);
    const vb = fun.raceGet(b1.id, bid);
    assert.equal(vb.ruleset, 'bomb');
    assert.ok(vb.bombLog.length >= 1, '炸弹传花赛应记录炸弹持有人与读秒区间');
    assert.equal(vb.seats.reduce((sum, s) => sum + (s.win || 0), 0), 40, '炸弹传花赛幸存者应分完 100% 奖池');
    const bombGif = await raceRender.renderRaceMedia('gif', vb);
    const bombDone = await raceRender.renderRaceMedia('done', vb);
    assert.ok(bombGif && bombDone, '炸弹传花赛 GIF 与颁奖台均应成功渲染');

    // 4) 6 大天气全覆盖 + 大逃杀/炸弹传花各 1600 场长期公平性校验
    const seenW = new Set<string>();
    const dogs = [0, 1, 2, 3];
    for (const mode of ['royale', 'bomb'] as const) {
      const wins = new Map<number, number>(dogs.map((d) => [d, 0]));
      for (let i = 0; i < 1600; i++) {
        const r = fun.runPlan(dogs, undefined, undefined, mode);
        seenW.add(r.weather);
        wins.set(r.order[0], (wins.get(r.order[0]) || 0) + 1);
      }
      for (const d of dogs) {
        const rate = (wins.get(d) || 0) / 1600;
        assert.ok(rate > 0.21 && rate < 0.29, `${mode} 模式 dog=${d} 胜率 ${rate.toFixed(4)} 超出公平区间`);
      }
    }
    assert.equal(seenW.size, 6, `应均匀覆盖全部 6 种赛场天气，实际 ${seenW.size} 种`);
  } finally {
    delete process.env.FORCE_RACE_RENDER;
  }
});
