// 自定义赛宠（免费 3 只）+ 6 大性格特性 + Pillow 头像洗图 + Discord /宠物 交互 + 性格长期公平性全量单元测试
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = mkdtempSync(join(tmpdir(), 'agy-race-pets-'));
process.env.DATA_DIR = baseTmp;
process.env.DISABLE_DISCORD = '1';

const { run } = await import('../src/db.ts');
const fun = await import('../src/fun.ts');
const dcRace = await import('../src/discordrace.ts');
const raceRender = await import('../src/racerender.ts');

after(() => {
  raceRender.shutdownRaceRenderer();
  rmSync(baseTmp, { recursive: true, force: true });
});

// 1×1 像素合法红点 PNG（用于单测验证 Pillow 解码、裁圆与落盘链路）
const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let seq = 500000;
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

test('宠物免费领养上限 3 只、重名/超长拦截、Pillow 圆形头像洗图与安全路径校验', async () => {
  const u = mkUser('养狗大户');
  const adm = mkUser('管理员', 'admin');

  const p1 = await fun.petCreate(u, {
    name: '大黄',
    trait: 'sprint',
    sprite: 'dog_2',
    avatarData: `data:image/png;base64,${SAMPLE_PNG_B64}`,
  });
  assert.equal(p1.name, '大黄');
  assert.equal(p1.trait, 'sprint');
  assert.ok(/^p_\d+_[a-f0-9]+\.png$/.test(p1.avatar), `应生成安全头像文件名: ${p1.avatar}`);
  const avFile = fun.petAvatarFilePath(p1.avatar);
  assert.ok(avFile && existsSync(avFile), '洗图后的圆形徽章 PNG 应已落盘');
  const pngHdr = readFileSync(avFile!).subarray(0, 8);
  assert.deepEqual(pngHdr, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), '落盘文件应为合法 PNG');
  // 校验 PNG IHDR 宽高为 128×128
  const rawPng = readFileSync(avFile!);
  assert.equal(rawPng.readUInt32BE(16), 128);
  assert.equal(rawPng.readUInt32BE(20), 128);

  // 路径遍历拦截
  assert.equal(fun.petAvatarFilePath('../secret.key'), null);
  assert.equal(fun.petAvatarFilePath('evil.png'), null);

  // 非法图片数据应被拒绝
  await assert.rejects(
    () => fun.petCreate(u, { name: '坏图狗', trait: 'boss', avatarData: Buffer.from('not-a-png').toString('base64') }),
    /图片/,
  );

  // 重名与超长拦截
  await assert.rejects(() => fun.petCreate(u, { name: '大黄', trait: 'steady' }), /名字/);
  await assert.rejects(() => fun.petCreate(u, { name: '这是一只名字超过十个字的狗', trait: 'steady' }), /最多 10/);

  // 免费再领养 2 只达上限 3 只
  const p2 = await fun.petCreate(u, { name: '煤球', trait: 'trickster', sprite: 'dog_4' });
  const p3 = await fun.petCreate(u, { name: '干饭王', trait: 'glutton', sprite: 'dog_7' });
  assert.equal(fun.listPets(u.id).length, 3);
  await assert.rejects(() => fun.petCreate(u, { name: '第四只', trait: 'lucky' }), /最多领养 3 只/);

  // 管理员可一键重置违规头像，普通用户禁止
  assert.throws(() => fun.petAdminResetAvatar(u, p1.id), /forbidden/);
  const reset = fun.petAdminResetAvatar(adm, p1.id);
  assert.equal(reset.avatar, '');

  // 修改名字、性格并重新传图
  const upd = await fun.petUpdate(u, p2.id, { name: '小煤球', trait: 'lucky', avatarData: SAMPLE_PNG_B64 });
  assert.equal(upd.name, '小煤球');
  assert.equal(upd.trait, 'lucky');
  assert.ok(upd.avatar.length > 0);

  // 放生后可腾出名额
  fun.petDelete(u, p3.id);
  assert.equal(fun.listPets(u.id).length, 2);
});

test('参赛默认带宠物、公共狗自动避让宠物槽位、发车锁定历史快照', async () => {
  const u1 = mkUser('宠主甲');
  const u2 = mkUser('公共乙');
  const u3 = mkUser('公共丙');

  const petA = await fun.petCreate(u1, { name: '二哈', trait: 'boss', avatarData: SAMPLE_PNG_B64 });
  const petB = await fun.petCreate(u1, { name: '柴柴', trait: 'steady', sprite: 'dog_0' });

  const { id } = fun.raceCreate(u1, { size: 3, mode: 'ready', fee: 5 }, 'web');
  let v = fun.raceGet(u1.id, id);
  const s1 = v.seats.find((s) => s.me)!;
  assert.equal(s1.petId, petA.id, '有自定义宠物时开房应默认派出第 1 只宠物');
  assert.equal(s1.petName, '二哈');
  const slotA = s1.dog;

  // 玩家 u2 加入并指定要选公共狗 slotA（正好是宠主甲借用的底层槽位）-> 应成功，宠主甲槽位无感挪开且宠物不变
  fun.raceJoin(u2, id);
  fun.raceDog(u2, id, slotA);
  v = fun.raceGet(u1.id, id);
  const s1After = v.seats.find((s) => s.name === '宠主甲')!;
  const s2After = v.seats.find((s) => s.name === '公共乙')!;
  assert.equal(s2After.dog, slotA);
  assert.equal(s2After.petId, null);
  assert.notEqual(s1After.dog, slotA, '宠主甲底层槽位应已无感让出');
  assert.equal(s1After.petId, petA.id, '让出槽位不应丢掉宠主甲的自选宠物');

  // 玩家 u3 再抢公共狗 slotA -> 应被正常拦截
  fun.raceJoin(u3, id);
  assert.throws(() => fun.raceDog(u3, id, slotA), /有主了/);

  // 宠主甲切换到第 2 只宠物「柴柴」，然后全员准备发车
  fun.racePet(u1, id, petB.id);
  fun.raceReady(u1, id);
  fun.raceReady(u2, id);
  fun.raceReady(u3, id, undefined, { kind: 'boost', actor: s1After.dog });

  const started = fun.raceGet(u1.id, id);
  const ev = started.events[0];
  assert.ok(ev.text.includes('宠主甲的「柴柴」'), `事件文本应渲染自定义宠物名: ${ev.text}`);
  assert.equal(ev.title, '稳健提速！', '应触发佛系稳健性格专属剧本');

  // 赛后修改宠物名并放生，本场历史快照不受任何影响
  await fun.petUpdate(u1, petB.id, { name: '改名柴' });
  fun.petDelete(u1, petB.id);
  const hist = fun.raceGet(u1.id, id);
  assert.equal(hist.seats.find((s) => s.name === '宠主甲')?.petName, '柴柴', '赛后改名删宠不应污染已完赛快照');
});

test('全部 6 大性格 × 9 种经典事件（54 套剧本）均有效且无残留占位符', () => {
  const kinds: fun.RaceEventKind[] = ['boost', 'stumble', 'clash', 'reverse', 'swap', 'vanish', 'ko', 'sweep', 'void'];
  for (const tr of fun.PET_TRAITS) {
    const owners: fun.RaceOwners = {
      0: { owner: '小王', petName: '旺财', petTrait: tr.id, petEmoji: '🐶' },
      1: { owner: '小李', petName: '咪咪', petTrait: 'steady', petEmoji: '🐱' },
      2: '小张',
    };
    for (const kind of kinds) {
      const res = fun.runPlan([0, 1, 2], undefined, { kind, actor: 0, target: 1 }, 'classic', owners);
      assert.equal(res.events.length, 1, `trait=${tr.id} kind=${kind} 应生成 1 条事件`);
      const ev = res.events[0];
      assert.ok(!ev.text.includes('{a}') && !ev.text.includes('{t}'), `残留占位符: ${ev.text}`);
      assert.ok(ev.text.includes('小王的「旺财」'), `应包含玩家与宠物名: ${ev.text}`);
    }
  }
});

test('6 大性格长期绝对公平性验证：经典赛 3600 场 + 道具赛 3600 场胜率均等，且性格特性真实生效', () => {
  const allTraits = fun.PET_TRAITS.map((t) => t.id);

  // 1) 经典赛 3600 场（每场随机抽 4 种性格各占 1 道）
  const cPlays = new Map<string, number>(allTraits.map((t) => [t, 0]));
  const cWins = new Map<string, number>(allTraits.map((t) => [t, 0]));
  for (let i = 0; i < 3600; i++) {
    const pick = allTraits.slice().sort(() => Math.random() - 0.5).slice(0, 4);
    const dogs = [0, 1, 2, 3];
    const owners: fun.RaceOwners = {};
    pick.forEach((tr, idx) => { owners[idx] = { owner: `P${idx}`, petName: `宠${idx}`, petTrait: tr }; });
    const res = fun.runPlan(dogs, undefined, undefined, 'classic', owners);
    if (res.voided) continue;
    pick.forEach((tr) => cPlays.set(tr, (cPlays.get(tr) || 0) + 1));
    const winTrait = pick[res.order[0]];
    cWins.set(winTrait, (cWins.get(winTrait) || 0) + 1);
  }
  for (const tr of allTraits) {
    const rate = (cWins.get(tr) || 0) / Math.max(1, cPlays.get(tr) || 1);
    assert.ok(rate > 0.21 && rate < 0.29, `经典赛性格 ${tr} 胜率 ${rate.toFixed(4)} 偏离 0.25 公平区间`);
  }

  // 2) 道具赛 3600 场 + 性格道具口味与私宠主动/被动特性觉醒检验
  const iPlays = new Map<string, number>(allTraits.map((t) => [t, 0]));
  const iWins = new Map<string, number>(allTraits.map((t) => [t, 0]));
  const bossHeavy = { hit: 0, total: 0 };
  const trickFun = { hit: 0, total: 0 };
  const traitFired = new Map<string, number>(allTraits.map((t) => [t, 0]));
  for (let i = 0; i < 3600; i++) {
    const pick = allTraits.slice().sort(() => Math.random() - 0.5).slice(0, 4);
    const dogs = [0, 1, 2, 3];
    const owners: fun.RaceOwners = {};
    pick.forEach((tr, idx) => { owners[idx] = { owner: `P${idx}`, petName: `宠${idx}`, petTrait: tr }; });
    const res = fun.runPlan(dogs, undefined, undefined, 'item', owners);
    pick.forEach((tr) => iPlays.set(tr, (iPlays.get(tr) || 0) + 1));
    const winTrait = pick[res.order[0]];
    iWins.set(winTrait, (iWins.get(winTrait) || 0) + 1);
    for (const ev of res.events) {
      if (ev.trait) traitFired.set(ev.trait, (traitFired.get(ev.trait) || 0) + 1);
      if (ev.kind !== 'item' || ev.shielded) continue;
      const tr = pick[ev.actor];
      if (tr === 'boss') {
        bossHeavy.total++;
        if (ev.item === '💣' || ev.item === '🧨' || ev.item === '🕳️' || ev.item === '🛸' || ev.item === '🌪️' || ev.item === '🔥') bossHeavy.hit++;
      }
      if (tr === 'trickster') {
        trickFun.total++;
        if (ev.item === '🌀' || ev.item === '🎲' || ev.item === '🍌' || ev.item === '🍄' || ev.item === '🪞' || ev.item === '🎭' || ev.item === '👻') trickFun.hit++;
      }
    }
  }
  for (const tr of allTraits) {
    const rate = (iWins.get(tr) || 0) / Math.max(1, iPlays.get(tr) || 1);
    assert.ok(rate > 0.21 && rate < 0.29, `道具赛性格 ${tr} 胜率 ${rate.toFixed(4)} 偏离 0.25 公平区间`);
    assert.ok((traitFired.get(tr) || 0) > 1200, `私宠性格 ${tr} 专属主动/被动特性触发率应充足，实际 ${traitFired.get(tr)}`);
  }
  assert.ok(bossHeavy.hit / Math.max(1, bossHeavy.total) > 0.30, `霸道拆家性格应明显偏好轰炸重装大招，实际 ${(bossHeavy.hit / Math.max(1, bossHeavy.total)).toFixed(3)}`);
  assert.ok(trickFun.hit / Math.max(1, trickFun.total) > 0.34, `整活戏精性格应明显偏好整活反转神装，实际 ${(trickFun.hit / Math.max(1, trickFun.total)).toFixed(3)}`);
});

test('Discord /宠物 交互、「🐾 我的宠」按钮与带自定义头像满幅海报/GIF 渲染全链路', async () => {
  process.env.FORCE_RACE_RENDER = '1';
  try {
    const u1 = mkUser('迪宠一');
    const u2 = mkUser('迪宠二');

    // /宠物 列表（空态）
    const emptyList = await dcRace.handlePetCommandAsync({
      member: { user: { id: u1.discordId } },
      data: { name: '宠物', options: [{ name: '列表', type: 1 }] },
    });
    assert.equal(emptyList.kind, 'json');
    assert.ok(emptyList.body.data.content.includes('还没有专属赛宠'));

    // /宠物 领养（无远程图直接同步返回）
    const adopt = await dcRace.handlePetCommandAsync({
      member: { user: { id: u1.discordId } },
      data: {
        name: '宠物',
        options: [{
          name: '领养',
          type: 1,
          options: [
            { name: '名字', value: '钢蹦' },
            { name: '性格', value: 'trickster' },
            { name: '预设形象', value: 6 },
          ],
        }],
      },
    });
    assert.equal(adopt.kind, 'json');
    assert.ok(adopt.body.data.content.includes('领养成功') && adopt.body.data.content.includes('钢蹦'));

    // 给 u2 创建一个带自定义 PNG 头像的宠物
    const p2 = await fun.petCreate(u2, { name: '来福', trait: 'glutton', avatarData: SAMPLE_PNG_B64 });

    // 开房并点「🐾 我的宠」按钮弹出 ephemeral 选择器
    const { id } = fun.raceCreate(u1, { ruleset: 'item', size: 2, mode: 'ready', fee: 5 }, 'dc');
    const myPetOut = await dcRace.handleComponentAsync({
      member: { user: { id: u2.discordId } },
      data: { custom_id: `race:${id}:mypet` },
    });
    assert.equal(myPetOut.kind, 'json');
    assert.equal(myPetOut.body.data.flags, 64);
    assert.ok(JSON.stringify(myPetOut.body).includes(`race:${id}:pickpet`));

    // u2 从 ephemeral 选择器派「来福」入座参战
    const pickOut = await dcRace.handleComponentAsync({
      member: { user: { id: u2.discordId } },
      data: { custom_id: `race:${id}:pickpet`, values: [String(p2.id)] },
    });
    assert.equal(pickOut.kind, 'json');
    assert.ok(pickOut.body.data.content.includes('来福'));

    // 候场海报、起跑图、GIF、领奖台全部带自定义头像渲染成功
    const vWait = fun.raceGet(u1.id, id);
    const lobbyImg = await raceRender.renderRaceMedia('lobby', vWait);
    assert.ok(lobbyImg && lobbyImg.data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));

    fun.raceReady(u1, id);
    fun.raceReady(u2, id);
    const vRun = fun.raceGet(u1.id, id);
    const textRender = dcRace.render(vRun as unknown as dcRace.View, vRun.endAt! + 100);
    assert.ok(textRender.content.includes('钢蹦') && textRender.content.includes('来福'));

    const startImg = await raceRender.renderRaceMedia('start', vRun);
    const gifImg = await raceRender.renderRaceMedia('gif', vRun);
    const doneImg = await raceRender.renderRaceMedia('done', vRun);
    assert.ok(startImg && startImg.data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
    assert.ok(gifImg && gifImg.data.subarray(0, 6).toString('ascii') === 'GIF89a');
    assert.ok(doneImg && doneImg.data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
  } finally {
    delete process.env.FORCE_RACE_RENDER;
  }
});
