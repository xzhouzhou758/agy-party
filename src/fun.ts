// 游乐场：白骨头（每天自动送）+ 狗哥借贷 + 水果机 + 每小时彩票（2+1 倍投）+ 真人赛狗；白骨头可兑换大锅饭 G4A（Gemini 4 Argon）次数。
import { randomInt } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { db, one, all, run, tx } from './db.ts';
import { HttpError } from './util.ts';
import {
  PET_MAX, PET_TRAITS, PET_TRAIT_MAP, TRAIT_DRAMAS, isPetTrait,
  listPets, getPet, createPet, updatePet, deletePet, adminResetPetAvatar,
  petAvatarFilePath, petAvatarUrl, fetchDiscordAvatarBytes, fetchDiscordAttachmentBytes,
  pruneOrphanPetAvatars,
  type Pet, type PetInput, type PetUpdateInput, type PetTraitId, type PetTraitDef,
} from './pet.ts';

export {
  PET_MAX, PET_TRAITS, PET_TRAIT_MAP, TRAIT_DRAMAS, isPetTrait,
  listPets, getPet, petAvatarFilePath, petAvatarUrl,
  fetchDiscordAvatarBytes, fetchDiscordAttachmentBytes, pruneOrphanPetAvatars,
  type Pet, type PetInput, type PetUpdateInput, type PetTraitId, type PetTraitDef,
};

/* —— 经济 —— */
export const DAILY = 20;          // 每人每天自动送的白骨头
/* —— G4A 兑换：大锅饭下线后关闭 —— */
export let G4A_ON = false;
export const G4A_RATE = 5;        // 多少白骨头换 1 次
export const G4A_CAP = 20;        // 每人每天最多换几次
export const G4A_STEPS = [1, 5];  // 界面上的兑换按钮
/* —— 狗哥借贷：借来的是红骨头，只能押注 —— */
export const LOAN_STEP = [10, 30];
export const LOAN_MAX = 0;        // 最多欠多少（含利息），0 = 不设上限
export const LOAN_HEAVY = 105;    // 欠到这么多，狗哥换狼脸
export const LOAN_RATE = 0.10;    // 每小时复利
export const LOAN_DUE = 24;       // 超过多少小时没还清算逾期
/* —— 水果机 —— */
// 图案, 权重, 三连倍数, 两连倍数（0 = 两连不赔）。基础返还约 89.9%，中奖率约 22.6%
export const SYM: [string, number, number, number][] = [['🐾', 8, 4, 0], ['🦴', 7, 7, 0], ['🍖', 5, 15, 2], ['💩', 4, 25, 3], ['🐶', 2, 50, 4]];
export const SLOT_BETS = [1, 2, 5, 10, 20];
/* —— 彩票：2 位号码 + 1 位特码，可倍投 —— */
export const TICKET = 2;          // 每注（×倍数）
export const TICKETS = 5;         // 每人每期最多几注
export const LOT_MULTS = [1, 2, 5, 10];
export const SECOND_PRIZE = 6;
export const SEED = 20;           // 每期保底奖池
export const SP_BACK = 3;         // 特码命中回血（×倍数）
export const LOT_KEEP = 12;       // 保留多少期历史
/* —— 赛狗 —— */
// 编号就是下标：只能往后加，不能改顺序（旧比赛记录里存的是编号）
export const DOGS: [string, string][] = [['🐕', '闪电'], ['🐩', '卷毛'], ['🦮', '金毛'], ['🐕‍🦺', '黑背'], ['🐺', '野狼'],
  ['🐓', '铁爪'], ['🐒', '金刚'], ['🐖', '獠牙'], ['🐢', '玄甲'], ['🦆', '疾风']];
export const FEES = [1, 5, 10, 20];   // 入场费
export const RACE_SIZES = [2, 5];     // 最少 / 最多人数
export const PRIZES: Record<number, number[]> = { 2: [100], 3: [70, 30], 4: [60, 30, 10], 5: [50, 30, 20] }; // 按人数分奖（%）
export const RACE_WAIT = 10 * 60e3;   // 等这么久没发车就解散
export const RACE_KEEP = 2 * 60e3;    // 跑完后在大厅里留多久
export const RACE_LEAD = 3500;          // 发车前倒数
export const RACE_MS = [17500, 21000];  // 冠军用时范围（约 18~21 秒四幕节奏）
export const RACE_GAP = [140, 520];     // 后一名比前一名慢多少
export const RACE_CP = 10;              // 赛程分几段（中途名次变化）
/* —— 实时推送 —— */
export const SSE_PING = 25e3;
export const SSE_MAX = 2000;

db.exec(`
CREATE TABLE IF NOT EXISTS fun_wallet (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bones INTEGER NOT NULL DEFAULT 0,
  red INTEGER NOT NULL DEFAULT 0,
  owed REAL NOT NULL DEFAULT 0,
  owed_t INTEGER NOT NULL DEFAULT 0,
  owed_since INTEGER NOT NULL DEFAULT 0,
  claimed_day TEXT,
  swapped INTEGER NOT NULL DEFAULT 0,
  swap_day TEXT,
  inf INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS fun_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  what TEXT NOT NULL,
  n INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fun_log_user ON fun_log(user_id, id);
CREATE TABLE IF NOT EXISTS fun_daily (day TEXT PRIMARY KEY, given INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fun_issue (
  id INTEGER PRIMARY KEY,
  hour TEXT NOT NULL,
  label TEXT NOT NULL,
  carry INTEGER NOT NULL,
  drawn INTEGER NOT NULL DEFAULT 0,
  res TEXT, sp INTEGER, pot INTEGER, n3 INTEGER, n2 INTEGER, nsp INTEGER, per3 INTEGER, per2 INTEGER, carry_out INTEGER, drawn_at INTEGER
);
CREATE TABLE IF NOT EXISTS fun_ticket (
  id INTEGER PRIMARY KEY,
  issue_id INTEGER NOT NULL REFERENCES fun_issue(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nums TEXT NOT NULL,
  sp INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  hits INTEGER, sp_hit INTEGER, win INTEGER
);
CREATE INDEX IF NOT EXISTS fun_ticket_issue ON fun_ticket(issue_id);
CREATE TABLE IF NOT EXISTS fun_race (
  id INTEGER PRIMARY KEY,
  creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('full','ready')),
  state TEXT NOT NULL DEFAULT 'wait' CHECK (state IN ('wait','run','gone')),
  created_at INTEGER NOT NULL,
  start_at INTEGER, end_at INTEGER, winner INTEGER, order_json TEXT, times_json TEXT
);
CREATE TABLE IF NOT EXISTS fun_seat (
  race_id INTEGER NOT NULL REFERENCES fun_race(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dog INTEGER NOT NULL,
  stake INTEGER NOT NULL,
  paid_red INTEGER NOT NULL DEFAULT 0,
  paid_white INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 0,
  win INTEGER,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (race_id, user_id)
);
`);
const hasCol = (t: string, c: string) => !!db.prepare(`SELECT name FROM pragma_table_info('${t}') WHERE name = ?`).get(c);
if (!hasCol('fun_issue', 'rules')) db.exec('ALTER TABLE fun_issue ADD COLUMN rules INTEGER NOT NULL DEFAULT 1');
db.exec(`CREATE TABLE IF NOT EXISTS fun_slot_boost (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  uses INTEGER NOT NULL, ready INTEGER NOT NULL
)`);

db.exec('CREATE TABLE IF NOT EXISTS fun_boost_excluded (discord_id TEXT PRIMARY KEY)');
if (!hasCol('fun_slot_discovery','reward')) tx(() => {
  const old = hasCol('fun_slot_discovery','id');
  if (old) db.exec('ALTER TABLE fun_slot_discovery RENAME TO fun_slot_discovery_old');
  db.exec(`CREATE TABLE fun_slot_discovery (
    id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 3), user_id INTEGER NOT NULL UNIQUE,
    awarded_at INTEGER NOT NULL, reward INTEGER NOT NULL
  )`);
  if (old) db.exec(`INSERT INTO fun_slot_discovery(id,user_id,awarded_at,reward)
    SELECT id,user_id,awarded_at,500 FROM fun_slot_discovery_old;
    DROP TABLE fun_slot_discovery_old;`);
});
if (!hasCol('fun_slot_boost', 'taps')) db.exec('ALTER TABLE fun_slot_boost ADD COLUMN taps INTEGER NOT NULL DEFAULT 0');
if (!hasCol('fun_slot_boost', 'last_tap')) db.exec('ALTER TABLE fun_slot_boost ADD COLUMN last_tap INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS fun_slot_total (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  net INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fun_slot_total_net ON fun_slot_total(net,user_id);`);
// G4A：已兑换未用完的次数（今天换了几次沿用 swapped / swap_day）
if (!hasCol('fun_wallet', 'argon')) db.exec('ALTER TABLE fun_wallet ADD COLUMN argon INTEGER NOT NULL DEFAULT 0');
// 彩票 2+1：倍数。旧的 3 位票（还没开奖的）作废，按 2🦴/注 退白骨头
if (!hasCol('fun_ticket', 'mult')) {
  db.exec('ALTER TABLE fun_ticket ADD COLUMN mult INTEGER NOT NULL DEFAULT 1');
  tx(() => {
    for (const t of all('SELECT t.id, t.user_id FROM fun_ticket t JOIN fun_issue i ON i.id = t.issue_id WHERE i.drawn = 0 AND json_array_length(t.nums) <> 2')) {
      run('UPDATE fun_wallet SET bones = bones + ? WHERE user_id = ?', TICKET, t.user_id);
      run('INSERT INTO fun_log(user_id, ts, what, n) VALUES(?,?,?,?)', t.user_id, Date.now(), '彩票改版退款', TICKET);
      run('DELETE FROM fun_ticket WHERE id = ?', t.id);
    }
  });
}
// 赛狗重做：入场费按场。旧规则下还没发车的全退，跑完的直接收起
if (!hasCol('fun_race', 'fee')) {
  db.exec('ALTER TABLE fun_race ADD COLUMN fee INTEGER NOT NULL DEFAULT 0');
  tx(() => {
    for (const r of all("SELECT id FROM fun_race WHERE state = 'wait'")) {
      for (const s of all('SELECT * FROM fun_seat WHERE race_id = ?', r.id)) {
        run('UPDATE fun_wallet SET red = red + ?, bones = bones + ? WHERE user_id = ?', s.paid_red, s.paid_white, s.user_id);
        run('INSERT INTO fun_log(user_id, ts, what, n) VALUES(?,?,?,?)', s.user_id, Date.now(), '赛狗改版退款', s.stake);
      }
      run('DELETE FROM fun_seat WHERE race_id = ?', r.id);
    }
    run("UPDATE fun_race SET state = 'gone' WHERE state <> 'gone'");
  });
}
// 房间从哪开的：web = 网页，dc = Discord（只用来互相提示，不影响规则）
if (!hasCol('fun_race', 'src')) db.exec("ALTER TABLE fun_race ADD COLUMN src TEXT NOT NULL DEFAULT 'web'");
// 赛狗意外事件剧本（JSON 数组，旧比赛为 NULL）
if (!hasCol('fun_race', 'events_json')) db.exec('ALTER TABLE fun_race ADD COLUMN events_json TEXT');
// 赛狗玩法（classic = 经典赛，item = 道具赛）与自由折线轨迹/道具箱 JSON
if (!hasCol('fun_race', 'ruleset')) db.exec("ALTER TABLE fun_race ADD COLUMN ruleset TEXT NOT NULL DEFAULT 'classic'");
if (!hasCol('fun_race', 'tracks_json')) db.exec('ALTER TABLE fun_race ADD COLUMN tracks_json TEXT');
// 自定义赛宠快照（NULL = 公共动物，发车时锁定快照避免后续改名换图破坏历史回放）
if (!hasCol('fun_seat', 'pet_id')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_id INTEGER');
if (!hasCol('fun_seat', 'pet_name')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_name TEXT');
if (!hasCol('fun_seat', 'pet_trait')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_trait TEXT');
if (!hasCol('fun_seat', 'pet_emoji')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_emoji TEXT');
if (!hasCol('fun_seat', 'pet_sprite')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_sprite TEXT');
if (!hasCol('fun_seat', 'pet_avatar')) db.exec('ALTER TABLE fun_seat ADD COLUMN pet_avatar TEXT');

const bad = (code: string, msg: string) => new HttpError(400, code, msg);
const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hourKey = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}`;
const nextHour = () => { const d = new Date(); d.setMinutes(60, 0, 0); return d.getTime(); };
const rnd = (n: number) => randomInt(n);
const rf = () => randomInt(1e9) / 1e9;
function weighted(ws: number[]): number { const t = ws.reduce((a, b) => a + b, 0); let r = rf() * t; for (let i = 0; i < ws.length; i++) { r -= ws[i]; if (r < 0) return i; } return 0; }

export type FunUser = { id: number; role: string };
const isAdmin = (u: FunUser) => u.role === 'admin';
/** 只给测试 / 管理用：开关 G4A 兑换。 */
export function setG4A(on: boolean) { G4A_ON = on; }

/* —— 实时推送（SSE）：状态一变就广播一个版本号，客户端收到再来拉 —— */
let ver = 0, pending: Set<number> | null = null;
let fresh: { id: number; src: string; host: string }[] = []; // 这一轮新开的房：推送里带上，网页据此弹提示
const subs = new Set<ServerResponse>();
function bump(race?: number) {
  ver++;
  if (!pending) { pending = new Set(); setImmediate(flush); }
  if (race) pending.add(race);
}
/** 赛狗房间有变化时回调（Discord 那边用来改房间消息）。 */
const raceHooks = new Set<(races: number[]) => void>();
export function onRaceChange(fn: (races: number[]) => void) { raceHooks.add(fn); return () => { raceHooks.delete(fn); }; }
function flush() {
  const races = [...(pending || [])]; pending = null;
  const news = fresh; fresh = [];
  if (races.length) for (const f of raceHooks) { try { f(races); } catch (e) { console.error('[fun] race hook', e); } }
  if (!subs.size) return;
  const msg = `data: ${JSON.stringify({ v: ver, ...(races.length ? { races } : {}), ...(news.length ? { news } : {}) })}\n\n`;
  for (const res of subs) { try { res.write(msg); } catch { subs.delete(res); } }
}
export function stream(req: IncomingMessage, res: ServerResponse) {
  if (subs.size >= SSE_MAX) throw new HttpError(503, 'busy');
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\ndata: ${JSON.stringify({ v: ver, hello: 1 })}\n\n`);
  subs.add(res);
  const bye = () => subs.delete(res);
  req.on('close', bye); res.on('close', bye); res.on('error', bye);
}
export const streamCount = () => subs.size;

/* —— 钱包 —— */
type W = { user_id: number; bones: number; red: number; owed: number; owed_t: number; owed_since: number; claimed_day: string | null; swapped: number; swap_day: string | null; inf: number; argon: number };
function accruedDebt(owed: number, since: number, at: number) {
  return owed > 0 && since > 0 ? owed * Math.pow(1 + LOAN_RATE, Math.max(0, at-since) / 3600e3) : owed;
}
function wallet(uid: number): W {
  let w = one('SELECT * FROM fun_wallet WHERE user_id = ?', uid) as W | undefined;
  if (!w) { run('INSERT INTO fun_wallet(user_id) VALUES(?)', uid); w = one('SELECT * FROM fun_wallet WHERE user_id = ?', uid) as W; }
  // 利滚利：读的时候把利息算进去
  const at = Date.now();
  w.owed = accruedDebt(w.owed, w.owed_t, at);
  w.owed_t = at;
  if (w.swap_day !== dayKey()) { w.swapped = 0; w.swap_day = dayKey(); }
  // 每天第一次碰到钱包就送 DAILY 根；逾期的先扣去抵债
  if (w.claimed_day !== dayKey()) {
    w.claimed_day = dayKey();
    let g = DAILY;
    if (overdue(w)) { const take = Math.min(g, Math.ceil(w.owed)); w.owed -= take; g -= take; log(uid, '狗哥扣走', -take); }
    w.bones += g; log(uid, '每日骨头', DAILY); saveW(w);
  }
  return w;
}
function saveW(w: W) {
  if (w.owed < 0.5) { w.owed = 0; w.owed_since = 0; }
  run('UPDATE fun_wallet SET bones=?, red=?, owed=?, owed_t=?, owed_since=?, claimed_day=?, swapped=?, swap_day=?, inf=?, argon=? WHERE user_id=?',
    w.bones, w.red, w.owed, w.owed_t, w.owed_since, w.claimed_day, w.swapped, w.swap_day, w.inf, w.argon, w.user_id);
}
const infOn = (u: FunUser, w: W) => isAdmin(u) && !!w.inf;
const overdue = (w: W) => w.owed > 0 && !!w.owed_since && Date.now() - w.owed_since > LOAN_DUE * 3600e3;
export function log(uid: number, what: string, n: number) {
  run('INSERT INTO fun_log(user_id, ts, what, n) VALUES(?,?,?,?)', uid, Date.now(), what, n);
  run('DELETE FROM fun_log WHERE user_id = ? AND id NOT IN (SELECT id FROM fun_log WHERE user_id = ? ORDER BY id DESC LIMIT 15)', uid, uid);
}
/** 押注扣钱：先红后白。返回各扣了多少（退款按这个比例退）。调用方在事务里。 */
function charge(u: FunUser, n: number): { red: number; white: number } {
  const w = wallet(u.id);
  if (infOn(u, w)) return { red: 0, white: 0 };
  if (w.red + w.bones < n) throw bad('fun_broke', '骨头不够，找狗哥借点？');
  const r = Math.min(w.red, n);
  w.red -= r; w.bones -= n - r; saveW(w);
  return { red: r, white: n - r };
}
function refund(uid: number, red: number, white: number) {
  const w = wallet(uid); w.red += red; w.bones += white; saveW(w);
}
function credit(uid: number, n: number) { if (n <= 0) return; const w = wallet(uid); w.bones += n; saveW(w); }

export function claim(u: FunUser) {
  const r = tx(() => {
    const w = wallet(u.id);
    if (w.claimed_day === dayKey()) { saveW(w); return { took: 0 }; } // wallet() 已自动送过
    w.claimed_day = dayKey();
    let g = DAILY;
    if (overdue(w)) { const take = Math.min(g, Math.ceil(w.owed)); w.owed -= take; g -= take; saveW(w); log(u.id, '狗哥扣走', -take); }
    w.bones += g; saveW(w); log(u.id, '领骨头', DAILY);
    return { took: DAILY - g };
  });
  bump(); return r;
}
/** 白骨头换 G4A 次数。 */
export function g4a(u: FunUser, n: unknown) {
  if (!G4A_ON) throw new HttpError(403, 'g4a_off', '大锅饭 G4A 暂未开放');
  if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > G4A_CAP) throw bad('fun_bad_amount', '次数不对');
  const k = n as number;
  const r = tx(() => {
    const w = wallet(u.id);
    if (w.owed > 0) throw bad('fun_debt', '先把狗哥的债还了');
    if (w.swapped + k > G4A_CAP) throw bad('fun_g4a_cap', `每天最多换 ${G4A_CAP} 次，今天还能换 ${Math.max(0, G4A_CAP - w.swapped)} 次`);
    const cost = k * G4A_RATE;
    if (!infOn(u, w)) { if (w.bones < cost) throw bad('fun_broke', '白骨头不够'); w.bones -= cost; }
    w.swapped += k; w.argon += k; saveW(w);
    run('INSERT INTO fun_daily(day, given) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET given = given + ?', dayKey(), k, k);
    log(u.id, `换 ${k} 次 G4A`, -cost);
    return { argon: w.argon, left: G4A_CAP - w.swapped };
  });
  bump(); return r;
}
export const VIP_RATE = 20;
export function redeemVip(u: FunUser, n: unknown) {
  const k = Number(n);
  if (!Number.isInteger(k) || k < 1 || k > 50) throw bad('fun_bad_amount', '兑换次数须在 1–50 之间');
  const r = tx(() => {
    const w = wallet(u.id);
    if (w.owed > 0) throw bad('fun_debt', '先把狗哥的债还了');
    const cost = k * VIP_RATE;
    if (!infOn(u, w)) { if (w.bones < cost) throw bad('fun_broke', '白骨头不够'); w.bones -= cost; }
    saveW(w);
    run('UPDATE users SET vip_quota = COALESCE(vip_quota, 0) + ? WHERE id = ?', k, u.id);
    log(u.id, `换 ${k} 次 VIP 节点`, -cost);
    const vq = Number(one('SELECT vip_quota FROM users WHERE id = ?', u.id)?.vip_quota || 0);
    return { vipQuota: vq, bones: w.bones };
  });
  bump(); return r;
}
export function borrow(u: FunUser, n: number) {
  if (!LOAN_STEP.includes(n)) throw bad('fun_bad_amount', '金额不对');
  const r = tx(() => {
    const w = wallet(u.id);
    if (LOAN_MAX && w.owed + n > LOAN_MAX) throw bad('fun_loan_max', `最多欠 ${LOAN_MAX}🦴`);
    if (!w.owed) w.owed_since = Date.now();
    w.owed += n; w.red += n; saveW(w); log(u.id, `向狗哥借 ${n}`, 0);
    return { n, owed: Math.ceil(w.owed) };
  });
  bump(); return r;
}
export function repay(u: FunUser) {
  const r = tx(() => {
    const w = wallet(u.id), o = Math.ceil(w.owed - 0.005); // 刚借完的几毫秒利息不算一根
    if (!o) throw bad('fun_no_debt', '没欠钱');
    // 先把没花掉的红骨头还回去，不够的再扣白骨头
    const r = Math.min(Math.floor(w.red), o);
    const wh = infOn(u, w) ? o - r : Math.min(w.bones, o - r);
    const p = r + wh;
    if (!p) throw bad('fun_broke', '没有骨头还');
    w.red -= r; if (!infOn(u, w)) w.bones -= wh;
    w.owed = Math.max(0, w.owed - p);
    if (w.owed < 0.5) { w.owed = 0; w.red = 0; } // 还清了，零头红骨头一起收回
    saveW(w); log(u.id, '还狗哥', -p);
    return { paid: p, red: r, white: wh, left: Math.ceil(w.owed < 0.5 ? 0 : w.owed) };
  });
  bump(); return r;
}
export function toggleInf(u: FunUser) {
  if (!isAdmin(u)) throw new HttpError(403, 'forbidden');
  const r = tx(() => { const w = wallet(u.id); w.inf = w.inf ? 0 : 1; saveW(w); return { inf: !!w.inf }; });
  bump(); return r;
}

/* —— 水果机 —— */
export function slotPay(a: number, b: number, c: number): number {
  if (a === b && b === c) return SYM[a][2];
  const p = a === b || a === c ? a : b === c ? b : -1;
  return p < 0 ? 0 : SYM[p][3];
}
export function boostSlots(u: FunUser) {
  return tx(() => {
    const now = Date.now();
    const state = one(`INSERT INTO fun_slot_boost(user_id, uses, ready, taps, last_tap) VALUES(?, NOT EXISTS(SELECT 1 FROM fun_boost_excluded e JOIN users u ON u.discord_id=e.discord_id WHERE u.id=?),1,1,?)
      ON CONFLICT(user_id) DO UPDATE SET
        uses=uses+excluded.uses*(ready=0), ready=1, taps=1,
        last_tap=excluded.last_tap RETURNING uses`, u.id, u.id, now)!;
    return { ready: true, golden: false, uses: state.uses, reward: 0, place: 0, counted: false };
  });
}
function luckyPair() {
  const pair = 2 + rnd(2);
  const reels = [pair, pair, pair];
  reels[rnd(3)] = rnd(2);
  return reels;
}
const luckyPairOdds = 14;
function boostedHitChance() {
  const weight = SYM.reduce((s,x)=>s+x[1],0);
  let hits = 0;
  for (const [a,x] of SYM.entries()) for (const [b,y] of SYM.entries()) for (const [c,z] of SYM.entries()) {
    if (slotPay(a,b,c)) hits += x[1]*y[1]*z[1];
  }
  const base = hits / weight**3;
  const first = base + (1-base)/luckyPairOdds;
  return first + (1-first)*base/4;
}
const boostedChance = boostedHitChance();
function spinReels(boosted = false) {
  if (boosted && rnd(luckyPairOdds) === 0) return luckyPair();
  return [0, 0, 0].map(() => weighted(SYM.map((s) => s[1])));
}
export function slots(u: FunUser, bet: number, rig?: number[]) {
  if (!SLOT_BETS.includes(bet)) throw bad('fun_bad_amount', '押注不对');
  const r = tx(() => {
    charge(u, bet);
    const boost = one('SELECT ready,taps FROM fun_slot_boost WHERE user_id=?', u.id);
    const boosted = !!boost?.ready;
    let out = rig || spinReels(!!boosted);
    if (boosted) {
      run('UPDATE fun_slot_boost SET ready=0,taps=0,last_tap=0 WHERE user_id=?', u.id);
      if (!slotPay(out[0], out[1], out[2]) && rnd(4) === 0) out = spinReels();
    }
    const m = slotPay(out[0], out[1], out[2]), win = m * bet;
    credit(u.id, win);
    run(`INSERT INTO fun_slot_total(user_id, net) VALUES(?,?)
      ON CONFLICT(user_id) DO UPDATE SET net=net+excluded.net`, u.id, win - bet);
    log(u.id, `水果机 ${out.map((i) => SYM[i][0]).join('')}`, win - bet);
    return { reels: out, mult: m, win, three: out[0] === out[1] && out[1] === out[2] };
  });
  bump(); return r;
}

/* —— 彩票 —— */
// fun_issue 列复用：n3 = 全中注数，n2 = 中 1 位注数，per3 / per2 = 每 1 倍分到多少
type Issue = { id: number; hour: string; label: string; carry: number; drawn: number; res: string | null; sp: number | null; pot: number | null; n3: number | null; n2: number | null; nsp: number | null; per3: number | null; per2: number | null; carry_out: number | null; drawn_at: number | null };
const potOf = (iss: { id: number; carry: number }) => iss.carry + TICKET * Number(one('SELECT COALESCE(SUM(mult),0) m FROM fun_ticket WHERE issue_id = ?', iss.id)?.m || 0);
function openIssue(): Issue {
  let cur = one('SELECT * FROM fun_issue WHERE drawn = 0 ORDER BY id DESC LIMIT 1') as Issue | undefined;
  if (cur && cur.hour < hourKey()) { settle(cur); cur = undefined; }
  if (!cur) {
    const last = one('SELECT carry_out, hour FROM fun_issue WHERE drawn = 1 ORDER BY id DESC LIMIT 1');
    const h = hourKey(), same = Number(one('SELECT COUNT(*) n FROM fun_issue WHERE hour = ?', h)?.n || 0);
    const label = `${h.slice(4, 6)}${h.slice(6, 8)}-${h.slice(8)}${same ? '·' + (same + 1) : ''}`;
    run('INSERT INTO fun_issue(hour, label, carry) VALUES(?,?,?)', h, label, Math.max(SEED, Number(last?.carry_out || 0)));
    cur = one('SELECT * FROM fun_issue WHERE drawn = 0 ORDER BY id DESC LIMIT 1') as Issue;
  }
  return cur;
}
export type Drawn = { id: number; label: string; tickets: number; res: number[]; sp: number; pot: number; nTop: number; nSub: number; perTop: number; perSub: number; carryOut: number };
/** 每期开奖后回调（Discord 那边用来发开奖公告）。 */
const drawHooks = new Set<(d: Drawn) => void>();
export function onLottoDrawn(fn: (d: Drawn) => void) { drawHooks.add(fn); return () => { drawHooks.delete(fn); }; }
/** 开奖结算。rig 只给测试用：[d,d,sp]。 */
export function settle(iss: Issue, rig?: number[]) {
  const res = rig ? rig.slice(0, 2) : [rnd(10), rnd(10)], sp = rig ? rig[2] : rnd(10);
  const T = all('SELECT * FROM fun_ticket WHERE issue_id = ?', iss.id);
  const pot = potOf(iss);
  const H = T.map((t) => {
    const nums = JSON.parse(t.nums) as number[];
    return { t, m: Number(t.mult) || 1, h: nums.length === 2 ? nums.filter((d, i) => d === res[i]).length : 0, s: t.sp === sp ? 1 : 0 };
  });
  const matches = (x: typeof H[number]) => x.h + x.s;
  const top = H.filter(x => matches(x) === 3);
  const second = H.filter(x => matches(x) === 2);
  const weight = top.reduce((sum, x) => sum + x.m, 0);
  const per2 = weight ? Math.floor(pot / weight) : 0;
  const per1 = SECOND_PRIZE;
  let carryOut = pot;
  const byUser = new Map<number, number>();
  for (const x of H) {
    const jackpot = matches(x) === 3 ? Math.floor(pot * x.m / weight) : 0;
    carryOut -= jackpot;
    const win = matches(x) === 3 ? jackpot : matches(x) === 2 ? SECOND_PRIZE * x.m : x.s ? SP_BACK * x.m : 0;
    run('UPDATE fun_ticket SET hits=?, sp_hit=?, win=? WHERE id=?', x.h, x.s, win, x.t.id);
    if (win) byUser.set(x.t.user_id, (byUser.get(x.t.user_id) || 0) + win);
  }
  for (const [uid, n] of byUser) { credit(uid, n); log(uid, `彩票 ${iss.label} 期`, n); }
  run('UPDATE fun_issue SET drawn=1, rules=2, res=?, sp=?, pot=?, n3=?, n2=?, nsp=?, per3=?, per2=?, carry_out=?, drawn_at=? WHERE id=?',
    JSON.stringify(res), sp, pot, top.length, second.length, H.filter((x) => x.s).length, per2, per1, carryOut, Date.now(), iss.id);
  // 只留最近几期
  const keep = all('SELECT id FROM fun_issue WHERE drawn = 1 ORDER BY id DESC LIMIT ?', LOT_KEEP).map((r) => r.id);
  if (keep.length >= LOT_KEEP) run(`DELETE FROM fun_issue WHERE drawn = 1 AND id < ?`, Math.min(...keep));
  bump();
  const d: Drawn = { id: iss.id, label: iss.label, tickets: T.length, res, sp, pot, nTop: top.length, nSub: second.length, perTop: per2, perSub: per1, carryOut };
  if (drawHooks.size) setImmediate(() => { for (const f of drawHooks) { try { f(d); } catch (e) { console.error('[fun] draw hook', e); } } }); // 等事务提交后再通知
  return { res, sp, pot, nTop: top.length, nSub: second.length, perTop: per2, perSub: per1, carryOut };
}
export function lottoTick() { tx(() => openIssue()); }
export function lottoBuy(u: FunUser, nums: unknown, sp: unknown, mult: unknown = 1) {
  const ok = (d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 9;
  if (!Array.isArray(nums) || nums.length !== 2 || !nums.every(ok) || !ok(sp)) throw bad('fun_bad_nums', '号码不对');
  if (!LOT_MULTS.includes(mult as number)) throw bad('fun_bad_amount', '倍数不对');
  const m = mult as number;
  const r = tx(() => {
    const iss = openIssue();
    const n = Number(one('SELECT COUNT(*) n FROM fun_ticket WHERE issue_id = ? AND user_id = ?', iss.id, u.id)?.n || 0);
    if (n >= TICKETS) throw bad('fun_ticket_cap', `每期最多 ${TICKETS} 注`);
    charge(u, TICKET * m);
    run('INSERT INTO fun_ticket(issue_id, user_id, nums, sp, ts, mult) VALUES(?,?,?,?,?,?)', iss.id, u.id, JSON.stringify(nums), sp, Date.now(), m);
    log(u.id, `彩票 ${(nums as number[]).join('')}+${sp}${m > 1 ? ` ×${m}` : ''}`, -TICKET * m);
  });
  bump(); return r;
}
export function lottoDrawNow(rig?: number[]) { return tx(() => settle(openIssue(), rig)); }
function lottoView(uid: number) {
  const iss = openIssue();
  const T = all('SELECT t.*, u.name FROM fun_ticket t JOIN users u ON u.id = t.user_id WHERE t.issue_id = ? ORDER BY t.id DESC', iss.id);
  const hist = all('SELECT * FROM fun_issue WHERE drawn = 1 ORDER BY id DESC LIMIT ?', LOT_KEEP).map((h: any) => {
    const mine = all('SELECT nums, sp, mult, hits, sp_hit, win FROM fun_ticket WHERE issue_id = ? AND user_id = ?', h.id, uid)
      .map((t: any) => ({ nums: JSON.parse(t.nums), sp: t.sp, mult: t.mult || 1, hits: t.hits, spHit: !!t.sp_hit, win: t.win || 0 }));
    const res = JSON.parse(h.res) as number[];
    const top = res.length === 2 ? 2 : 3;
    const winners = all('SELECT u.name FROM fun_ticket t JOIN users u ON u.id = t.user_id WHERE t.issue_id = ? AND t.hits >= ? AND (? = 1 OR t.sp_hit = 1)', h.id, top, h.rules).map((r) => r.name);
    return { rules: h.rules, label: h.label, res, sp: h.sp, pot: h.pot, nTop: h.n3, nSub: h.n2, nsp: h.nsp, perTop: h.per3, perSub: h.per2, mine, myWin: mine.reduce((a: number, t: any) => a + t.win, 0), winners };
  });
  return {
    label: iss.label, endsAt: nextHour(), carry: iss.carry, pot: potOf(iss), count: T.length,
    mineCount: T.filter((t) => t.user_id === uid).length,
    tickets: T.map((t) => ({ name: t.name, nums: JSON.parse(t.nums), sp: t.sp, mult: t.mult || 1, me: t.user_id === uid })),
    hist,
  };
}

/* —— 赛狗 —— */
function raceTick() {
  // 等太久没发车：解散全退
  for (const r of all("SELECT id FROM fun_race WHERE state = 'wait' AND created_at < ?", Date.now() - RACE_WAIT)) { dissolve(r.id, '赛狗解散'); bump(r.id); }
}
function dissolve(id: number, why: string) {
  for (const s of all('SELECT * FROM fun_seat WHERE race_id = ?', id)) { refund(s.user_id, s.paid_red, s.paid_white); log(s.user_id, why, s.stake); }
  run('DELETE FROM fun_seat WHERE race_id = ?', id);
  run("UPDATE fun_race SET state = 'gone' WHERE id = ?", id);
}
function inWaiting(uid: number) {
  return one("SELECT s.race_id FROM fun_seat s JOIN fun_race r ON r.id = s.race_id WHERE s.user_id = ? AND r.state = 'wait'", uid);
}
const freeDogs = (raceId: number) => { const used = new Set(all('SELECT dog FROM fun_seat WHERE race_id = ?', raceId).map((r) => r.dog)); return DOGS.map((_, i) => i).filter((i) => !used.has(i)); };
/** 入座：交入场费，自动分一条空闲槽位；有自定义宠物且未指定公共狗时优先派第 1 只宠物出战。 */
function sit(u: FunUser, raceId: number, fee: number, petId?: number | null) {
  const f = freeDogs(raceId);
  if (!f.length) throw bad('fun_race_full', '满员了');
  const dog = f[rnd(f.length)];
  let pet: Pet | null = null;
  if (typeof petId === 'number' && Number.isInteger(petId) && petId > 0) {
    pet = getPet(u.id, petId);
    if (!pet) throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');
  } else if (petId === undefined) {
    pet = listPets(u.id)[0] || null;
  }
  const p = charge(u, fee);
  run(
    `INSERT INTO fun_seat(race_id, user_id, dog, stake, paid_red, paid_white, joined_at, pet_id, pet_name, pet_trait, pet_emoji, pet_sprite, pet_avatar)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    raceId, u.id, dog, fee, p.red, p.white, Date.now(),
    pet ? pet.id : null,
    pet ? pet.name : null,
    pet ? pet.trait : null,
    pet ? pet.emoji : null,
    pet ? pet.sprite : null,
    pet ? pet.avatar : null,
  );
  log(u.id, '赛狗入场', -fee);
}
/** 奖金：按名次分奖池，取整，余数给第一名。 */
export function prizeSplit(pot: number, n: number): number[] {
  const pct = PRIZES[n] || [100];
  const a = pct.map((p) => Math.floor((pot * p) / 100));
  a[0] += pot - a.reduce((x, y) => x + y, 0);
  return a;
}
/** 按幸存人数动态归一化分奖池，确保无论淘汰多少人，100% 奖池全部分完不截留。 */
export function prizeSplitForSurvivors(pot: number, totalPlayers: number, aliveCount: number): number[] {
  if (aliveCount <= 0) return [];
  if (aliveCount === 1) return [pot];
  const base = (PRIZES[totalPlayers] || [100]).slice(0, aliveCount);
  const sumPct = base.reduce((a, b) => a + b, 0) || 100;
  const a = base.map((p) => Math.floor((pot * p) / sumPct));
  a[0] += pot - a.reduce((x, y) => x + y, 0);
  return a;
}

/* —— 赛狗随机意外事件库 & 道具赛物理仿真（10 只动物公平零偏向） —— */
export type RaceRuleset = 'classic' | 'item';
export type RaceEventKind =
  | 'boost' | 'stumble' | 'clash' | 'reverse' | 'swap'
  | 'vanish' | 'ko' | 'sweep' | 'void' | 'item';
export type RaceEventFx =
  | 'eaten' | 'flee' | 'fly' | 'drop'
  | 'swap' | 'shuffle' | 'reverse' | 'shield' | 'bomb' | 'bolt' | 'boost' | 'stumble' | 'freeze' | 'magnet';
export type RaceStats = {
  durationMs: number;
  leadChanges: number;
  closeGapMs: number | null;
  comeback: boolean;
  eventCount: number;
};
export type RaceEvent = {
  at: number;          // 距发车时刻（毫秒）
  kind: RaceEventKind; // 事件类型
  actor: number;       // 触发主角的 dog 编号
  targets: number[];   // 受影响的 dog 编号
  title: string;       // 突发快讯短标题
  text: string;        // 通用可读播报正文（带玩家名）
  tpl?: string;        // 含 {a}/{t} 占位符的模板，供 Discord 渲染静默 <@discordId> 高亮
  badge?: string;      // 赛道/票根短状态标签
  icon?: string;       // 淘汰/道具替代图标
  fx?: RaceEventFx;    // 赛道动画演出类型（eaten/flee/fly/drop 触发真消失！）
  item?: string;       // 道具赛道具图标
  out?: boolean;       // true 表示 targets 在此时刻永久淘汰并从赛道消失
  shielded?: boolean;  // true 表示被无敌铁锅盾成功格挡
};
export type RaceBox = {
  dog: number;
  p: number;           // 赛道比例位置（0..1）
  at: number;          // 被撞碎的时刻（ms，<=0 表示未撞到）
  item: string;        // 开出的道具图标
};
export type TrackPayload = {
  tracks: Record<number, [number, number][]>;
  boxes?: RaceBox[];
};
export type RigEvent = {
  kind: 'none' | RaceEventKind;
  actor?: number;
  target?: number;
  item?: string;
};

type DramaItem = { title: string; text: string; badge: string; icon?: string; fx?: RaceEventFx };
type ClassicKind = 'boost' | 'stumble' | 'clash' | 'reverse' | 'swap' | 'vanish' | 'ko' | 'sweep' | 'void';
type DogDrama = Record<ClassicKind, DramaItem>;

// 顺序严格对应 DOGS 下标 0..9（统一用 {a} 指主角、{t} 指目标，自动渲染“谁谁谁的野狼”）
const DOG_DRAMAS: DogDrama[] = [
  { // 0: 🐕 闪电
    boost: { title: '闪电充能！', text: '⚡ {a} 充电完毕，化身一道电光狂飙突进！', badge: '电光冲刺', fx: 'boost' },
    stumble: { title: '闪电漏电！', text: '⚡ {a} 跑太快漏电了，原地抽搐了半秒！', badge: '漏电抽搐', fx: 'stumble' },
    clash: { title: '静电飞溅！', text: '⚡ {a} 静电飞溅，把 {t} 电得浑身炸毛减速！', badge: '被电炸毛', fx: 'bolt' },
    reverse: { title: '过冲折返！', text: '⚡ {a} 刹不住车绕了个大弯，莫名其妙倒着跑回去了！', badge: '过冲倒跑', fx: 'reverse' },
    swap: { title: '电光换位！', text: '⚡ {a} 跑出虫洞效应，啪一声和 {t} 互换了位置！', badge: '闪电换位', fx: 'swap' },
    vanish: { title: '冲出轨道！', text: '🚀 {a} 超速失控刹车失灵，一头冲出地球轨道彻底消失了！', badge: '冲出轨道', icon: '⚡', fx: 'fly' },
    ko: { title: '天降落雷！', text: '⚡ {a} 歪嘴一笑引来天雷，一道闪光把 {t} 劈得原地蒸发了！', badge: '被劈没了', icon: '⚡', fx: 'eaten' },
    sweep: { title: '雷神降世！', text: '⚡ {a} 召唤旱天雷，把 {t} 全劈得原地蒸发！独吞全场奖池！', badge: '被劈没了', icon: '⚡', fx: 'eaten' },
    void: { title: '赛道短路！', text: '🚨 {a} 跑出高压电把计时系统劈炸了，比赛作废，入场费已原路退回！', badge: '计时炸了', icon: '⚡', fx: 'bolt' },
  },
  { // 1: 🐩 卷毛
    boost: { title: '丝滑顺毛！', text: '💨 {a} 甩开长毛进入流线型，速度飙升！', badge: '流线飙车', fx: 'boost' },
    stumble: { title: '踩到刘海！', text: '🎀 {a} 踩到自己刘海，原地滚了两圈！', badge: '踩毛翻滚', fx: 'stumble' },
    clash: { title: '浮毛攻击！', text: '🧶 {a} 甩出一团浮毛糊住了 {t} 的眼睛！', badge: '糊住眼睛', fx: 'stumble' },
    reverse: { title: '刘海遮眼！', text: '🎀 {a} 长毛挡住眼睛辨不清方向，调头往起点跑了回去！', badge: '遮眼跑反', fx: 'reverse' },
    swap: { title: '毛球缠绕！', text: '🧶 {a} 和 {t} 滚成一团毛球弹开后，两人位置神奇互换了！', badge: '滚团换位', fx: 'swap' },
    vanish: { title: '迷路失踪！', text: '💨 {a} 刘海太长彻底看偏路，一头拐进观众席迷路消失了！', badge: '迷路消失', icon: '🧶', fx: 'flee' },
    ko: { title: '巨型毛球！', text: '🧶 {a} 甩出巨型毛球，把 {t} 裹成蚕宝宝滚出场地没影了！', badge: '滚没影了', icon: '🧶', fx: 'drop' },
    sweep: { title: '静电核爆！', text: '🧶 {a} 炸毛引发静电核爆，把 {t} 全卷成毛球吸没了！独吞全场奖池！', badge: '被吸没了', icon: '🧶', fx: 'drop' },
    void: { title: '毛絮堵道！', text: '🚨 {a} 掉毛太多把整条跑道堵死了，比赛作废，入场费已原路退回！', badge: '毛絮堵路', icon: '🧶', fx: 'stumble' },
  },
  { // 2: 🦮 金毛
    boost: { title: '闻香冲刺！', text: '🍖 {a} 闻到终点烤肉香，狂流口水全速冲刺！', badge: '闻香暴走', fx: 'boost' },
    stumble: { title: '沉迷网球！', text: '🎾 {a} 半路看见一颗网球，忍不住叼了一会！', badge: '去叼网球', fx: 'stumble' },
    clash: { title: '热情贴贴！', text: '🐾 {a} 热情扑上去和 {t} 贴贴，把对方绊住了！', badge: '被缠住了', fx: 'stumble' },
    reverse: { title: '回去捡球！', text: '🎾 {a} 想起刚才路过一颗网球，突然掉头往回跑去捡！', badge: '回头捡球', fx: 'reverse' },
    swap: { title: '礼貌让道！', text: '🦮 {a} 热情给 {t} 让路，结果两人莫名其妙互换了位置！', badge: '热情换位', fx: 'swap' },
    vanish: { title: '溜去吃串！', text: '🍢 {a} 闻到场外烧烤摊香味，直接翻过护栏溜去吃串消失了！', badge: '溜去吃串', icon: '🍖', fx: 'flee' },
    ko: { title: '骨头诱拐！', text: '🍖 {a} 朝场外扔出大肉骨头，把 {t} 诱拐出赛道彻底没影了！', badge: '被拐跑了', icon: '🍖', fx: 'flee' },
    sweep: { title: '萌神降临！', text: '😍 {a} 歪头卖萌发动群体魅惑，把 {t} 全拐出场外消失了！独吞全场奖池！', badge: '萌晕退场', icon: '😍', fx: 'flee' },
    void: { title: '全员抢骨头！', text: '🚨 {a} 半路挖出一根绝世大骨头，全员扑上去抢骨头弃赛，入场费已原路退回！', badge: '去抢骨头', icon: '🦴', fx: 'stumble' },
  },
  { // 3: 🐕‍🦺 黑背
    boost: { title: '警犬追捕！', text: '🚨 {a} 开启警犬追捕模式，锁定终点全速狂奔！', badge: '全速追捕', fx: 'boost' },
    stumble: { title: '例行安检！', text: '👮 {a} 停下来检查赛道消防栓是否合规，耽误了半秒！', badge: '停步安检', fx: 'stumble' },
    clash: { title: '超速警告！', text: '🚨 {a} 对 {t} 狂吠警告超速，吓得对方急刹车！', badge: '吓到急刹', fx: 'stumble' },
    reverse: { title: '回头巡逻！', text: '👮 {a} 怀疑身后有可疑人员，掉头往回巡逻了一截！', badge: '回头巡逻', fx: 'reverse' },
    swap: { title: '临时换岗！', text: '🚓 {a} 拍了拍 {t} 示意换岗，两只直接互换了赛道位置！', badge: '临时换岗', fx: 'swap' },
    vanish: { title: '紧急出警！', text: '🚓 {a} 半路接到紧急出警电话，掉头狂奔回警局消失不见了！', badge: '出警走了', icon: '🚓', fx: 'flee' },
    ko: { title: '当场拷走！', text: '🚓 {a} 查出 {t} 涉嫌偷吃兴奋剂，直接拷进警车拉走了！', badge: '被拷走了', icon: '🚓', fx: 'flee' },
    sweep: { title: '警犬清场！', text: '🚓 {a} 亮出警犬证，把 {t} 全拷上警车拉走了！独吞全场奖池！', badge: '被拷走了', icon: '🚓', fx: 'flee' },
    void: { title: '黑背查封！', text: '🚨 {a} 亮出稽查证查封非法赛狗现场，本场作废，入场费已原路退回！', badge: '现场查封', icon: '🚓', fx: 'bolt' },
  },
  { // 4: 🐺 野狼
    boost: { title: '月下猎杀！', text: '🌕 {a} 仰天长啸进入猎杀状态，速度飙升！', badge: '猎杀时刻', fx: 'boost' },
    stumble: { title: '路边啃骨！', text: '🦴 {a} 半路啃了口路边骨头，差点忘了在比赛！', badge: '停步啃骨', fx: 'stumble' },
    clash: { title: '血脉压制！', text: '🐺 {a} 凶狠瞪了 {t} 一眼，把对方吓得腿软减速！', badge: '吓到腿软', fx: 'stumble' },
    reverse: { title: '折返觅食！', text: '🐺 {a} 觉得后面那只更香，掉头往回追了几步才想起在比赛！', badge: '回头觅食', fx: 'reverse' },
    swap: { title: '暗影突袭！', text: '🐺 {a} 化作一道残影扑过去，瞬间和 {t} 互换了身位！', badge: '暗影换位', fx: 'swap' },
    vanish: { title: '跑回深山！', text: '🌕 {a} 突然想起老家炉子没关火，掉头奔回深山老林消失了！', badge: '跑回深山', icon: '💨', fx: 'flee' },
    ko: { title: '野狼加餐！', text: '🐺 {a} 突然发狂，啊呜一口把 {t} 吃得连渣都不剩，直接没了！', badge: '被吃没了', icon: '💨', fx: 'eaten' },
    sweep: { title: '野狼发狂！', text: '🐺 {a} 野性大发彻底失控，一口气把 {t} 全吃没了！独吞全场奖池！', badge: '被吃没了', icon: '💨', fx: 'eaten' },
    void: { title: '吓跑裁判！', text: '🚨 {a} 对着终点裁判龇牙咧嘴，裁判吓跑了，比赛作废，入场费已原路退回！', badge: '裁判跑了', icon: '🚨', fx: 'flee' },
  },
  { // 5: 🐓 铁爪
    boost: { title: '扑棱起飞！', text: '🔥 {a} 原地扑棱翅膀低空滑翔，速度暴涨！', badge: '低空滑翔', fx: 'boost' },
    stumble: { title: '半路下蛋！', text: '🥚 {a} 跑着跑着突然原地生了个蛋，停步喘气！', badge: '原地生蛋', fx: 'stumble' },
    clash: { title: '铁爪蹬腿！', text: '🪶 {a} 一爪蹬在 {t} 屁股上，借力蹿了出去！', badge: '屁股挨踹', fx: 'stumble' },
    reverse: { title: '护蛋折返！', text: '🥚 {a} 生完蛋舍不得走，掉头往回跑回去孵了两秒！', badge: '回去孵蛋', fx: 'reverse' },
    swap: { title: '空中换乘！', text: '🪶 {a} 起飞掠过赛道，顺手把 {t} 拎起来互换了位置！', badge: '空中换位', fx: 'swap' },
    vanish: { title: '飞出球场！', text: '🪶 {a} 扑棱翅膀起飞太高，乘着上升气流飞出体育场彻底没影了！', badge: '飞没影了', icon: '🪶', fx: 'fly' },
    ko: { title: '无影鸡脚！', text: '🪶 {a} 使出失传无影脚，一脚把 {t} 踹飞到天边彻底没影了！', badge: '被踹没影', icon: '🪶', fx: 'fly' },
    sweep: { title: '降龙铁爪！', text: '🪶 {a} 施展降龙铁爪，漫天鸡毛把 {t} 全扇飞出场地没影了！独吞全场奖池！', badge: '被扇没影', icon: '🪶', fx: 'fly' },
    void: { title: '鸡飞狗跳！', text: '🚨 {a} 一嗓子打鸣把全场震成鸡飞狗跳，裁判宣布作废，入场费已原路退回！', badge: '鸡飞狗跳', icon: '🪶', fx: 'stumble' },
  },
  { // 6: 🐒 金刚
    boost: { title: '秘制香蕉！', text: '🍌 {a} 一口吞下秘制香蕉，狂拍胸口极速冲刺！', badge: '香蕉狂飙', fx: 'boost' },
    stumble: { title: '自踩蕉皮！', text: '🍌 {a} 踩到自己随手扔的香蕉皮，原地打滑！', badge: '自踩蕉皮', fx: 'stumble' },
    clash: { title: '飞来蕉皮！', text: '🍌 {a} 顺手往 {t} 脚下丢了块香蕉皮，对方滑得七荤八素！', badge: '滑倒了', fx: 'stumble' },
    reverse: { title: '太空漫步！', text: '🐒 {a} 踩到蕉皮炫起太空步，丝滑倒退了一大截！', badge: '倒滑退步', fx: 'reverse' },
    swap: { title: '藤蔓互换！', text: '🐒 {a} 抓起藤蔓一把拉住 {t}，双人空中转体互换了位置！', badge: '藤蔓换位', fx: 'swap' },
    vanish: { title: '荡出场地！', text: '🐒 {a} 爬上灯光架荡秋千玩嗨了，一甩手荡出体育场消失不见！', badge: '荡没影了', icon: '💫', fx: 'fly' },
    ko: { title: '一拳上天！', text: '💫 {a} 顺手把 {t} 当铅球扔上了天，化作一颗流星消失了！', badge: '扔上天了', icon: '💫', fx: 'fly' },
    sweep: { title: '金刚砸地！', text: '💫 {a} 暴走一拳砸塌跑道，把 {t} 全震飞没影了！独吞全场奖池！', badge: '被震飞了', icon: '💫', fx: 'fly' },
    void: { title: '拆了终点！', text: '🚨 {a} 冲上去把终点计时器拆了当玩具，没法判名次，入场费已原路退回！', badge: '计时被拆', icon: '🚨', fx: 'stumble' },
  },
  { // 7: 🐖 獠牙
    boost: { title: '野猪冲锋！', text: '💨 {a} 低头亮出大獠牙，重装坦克全速冲锋！', badge: '重装冲锋', fx: 'boost' },
    stumble: { title: '原地打滚！', text: '💤 {a} 跑累了原地打了个滚，差点当场睡着！', badge: '偷懒打滚', fx: 'stumble' },
    clash: { title: '野猪顶撞！', text: '💥 {a} 一记铁头功把 {t} 拱得东倒西歪！', badge: '被拱歪了', fx: 'stumble' },
    reverse: { title: '撞墙反弹！', text: '💥 {a} 低头冲太猛撞上护栏，像弹珠一样倒弹了回去！', badge: '撞栏反弹', fx: 'reverse' },
    swap: { title: '铁头换道！', text: '🐖 {a} 和 {t} 对撞出一道火花，弹开后两人直接互换位置！', badge: '对撞换位', fx: 'swap' },
    vanish: { title: '钻坑失联！', text: '🕳️ {a} 闷头冲刺不看路，一头拱穿围栏钻进泥坑彻底失联了！', badge: '钻坑消失', icon: '🕳️', fx: 'drop' },
    ko: { title: '拱出护栏！', text: '🎳 {a} 低头加速，一头把 {t} 拱飞出了体育场彻底消失！', badge: '被拱没影', icon: '🎳', fx: 'fly' },
    sweep: { title: '保龄球清场！', text: '🎳 {a} 重装野猪冲锋，把 {t} 当保龄球全撞飞消失！独吞全场奖池！', badge: '被撞没影', icon: '🎳', fx: 'fly' },
    void: { title: '拱塌终点！', text: '🚨 {a} 一头把终点门框拱塌了，赛道报废，入场费已原路退回！', badge: '终点塌了', icon: '🚨', fx: 'stumble' },
  },
  { // 8: 🐢 玄甲
    boost: { title: '喷气龟壳！', text: '🚀 {a} 缩进龟壳开启喷气加速，化作流星滑行！', badge: '龟壳喷气', fx: 'boost' },
    stumble: { title: '思考龟生！', text: '🪨 {a} 突然缩进龟壳思考龟生，停在原地发呆！', badge: '缩壳发呆', fx: 'stumble' },
    clash: { title: '硬壳反弹！', text: '🐢 {a} 顺势一顶，硬壳把冲过来的 {t} 弹了回去！', badge: '被壳弹开', fx: 'stumble' },
    reverse: { title: '龟壳打转！', text: '🌀 {a} 缩壳转晕了头，分不清南北倒着滑回去一大截！', badge: '转晕倒滑', fx: 'reverse' },
    swap: { title: '玄武移形！', text: '🐢 {a} 龟壳闪过一道八卦阵，凭空和 {t} 移形换位！', badge: '八卦换位', fx: 'swap' },
    vanish: { title: '滚进下水道！', text: '🕳️ {a} 缩进龟壳不小心滚偏，咕噜咕噜滚进下水道彻底失联了！', badge: '滚进下水道', icon: '🕳️', fx: 'drop' },
    ko: { title: '龟壳炮弹！', text: '🌀 {a} 缩壳弹射，一发把 {t} 撞飞出跑道彻底没影了！', badge: '被弹没影', icon: '🌀', fx: 'fly' },
    sweep: { title: '玄武陀螺阵！', text: '🌀 {a} 化身无敌龟壳陀螺，把 {t} 全弹飞消失！独吞全场奖池！', badge: '被弹没影', icon: '🌀', fx: 'fly' },
    void: { title: '集体躺平！', text: '🚨 {a} 慢悠悠带坏全队节奏，大家集体在跑道躺平，入场费已原路退回！', badge: '集体躺平', icon: '🪨', fx: 'stumble' },
  },
  { // 9: 🦆 疾风
    boost: { title: '御风飞行！', text: '🌪️ {a} 顺着妖风贴地飞行，瞬间拉开差距！', badge: '御风疾驰', fx: 'boost' },
    stumble: { title: '水坑戏水！', text: '💧 {a} 看见路边小水坑，忍不住停下扑腾了两下！', badge: '路边戏水', fx: 'stumble' },
    clash: { title: '扇风捣乱！', text: '💨 {a} 猛扇翅膀刮起逆风，把 {t} 吹得踉跄减速！', badge: '逆风减速', fx: 'stumble' },
    reverse: { title: '遭遇妖风！', text: '🌪️ 一阵怪风迎面吹来，{a} 张开翅膀直接被吹退了一大截！', badge: '被风吹退', fx: 'reverse' },
    swap: { title: '旋风换位！', text: '🌪️ {a} 刮起龙卷把 {t} 卷到半空，落地时两人互换了位置！', badge: '旋风换位', fx: 'swap' },
    vanish: { title: '跟着南飞！', text: '🦆 {a} 顺风起飞入戏太深，跟着路过的野生大雁群南飞消失了！', badge: '跟着南飞', icon: '💨', fx: 'fly' },
    ko: { title: '龙卷风退场！', text: '🌪️ {a} 卷起一股小龙卷，直接把 {t} 吹上九霄云外彻底消失！', badge: '吹上天了', icon: '🌪️', fx: 'fly' },
    sweep: { title: '十二级妖风！', text: '🌪️ {a} 刮起十二级妖风，把 {t} 全吹得无影无踪！独吞全场奖池！', badge: '被吹没影', icon: '🌪️', fx: 'fly' },
    void: { title: '全员跑偏！', text: '🚨 {a} 带头飞出场地外，大家跟着跑丢了，比赛作废，入场费已原路退回！', badge: '全员跑丢', icon: '🌪️', fx: 'fly' },
  },
];

export type SeatMeta = {
  owner: string;
  petName?: string | null;
  petTrait?: PetTraitId | null;
  petEmoji?: string | null;
};
export type RaceOwners = Record<number, string | SeatMeta>;

const dogName = (d: number) => (DOGS[d]?.[1] || '选手');
const metaOf = (d: number, owners?: RaceOwners): SeatMeta | null => {
  const raw = owners?.[d];
  if (!raw) return null;
  if (typeof raw === 'string') return { owner: raw };
  return raw;
};
const traitOf = (d: number, owners?: RaceOwners): PetTraitId | null => {
  const tr = metaOf(d, owners)?.petTrait;
  return tr && isPetTrait(tr) ? tr : null;
};
const dogOwnerLabel = (d: number, owners?: RaceOwners) => {
  const m = metaOf(d, owners);
  const who = m?.owner?.trim() || '';
  const pet = m?.petName?.trim() || '';
  if (pet) return who ? `${who}的「${pet}」` : `${m?.petEmoji || '🐶'}「${pet}」`;
  const n = dogName(d);
  return who ? `${who}的${n}` : `${DOGS[d]?.[0] || ''}${n}`;
};
function fillTpl(tpl: string, actor: number, targets: number[], owners?: RaceOwners): string {
  const aLabel = dogOwnerLabel(actor, owners);
  const tLabel = targets.length ? targets.map((d) => dogOwnerLabel(d, owners)).join('、') : '其他小动物';
  return tpl.replace(/\{a\}/g, aLabel).replace(/\{t\}/g, tLabel);
}
function dogDrama(dog: number, kind: ClassicKind, targets: number[] = [], owners?: RaceOwners): DramaItem & { tpl: string } {
  const tr = traitOf(dog, owners);
  const base = tr ? TRAIT_DRAMAS[tr][kind] : (DOG_DRAMAS[dog] || DOG_DRAMAS[0])[kind];
  return { ...base, tpl: base.text, text: fillTpl(base.text, dog, targets, owners) };
}

/** 构造单条狗累计分段时间（毫秒）。 */
function buildCum(s: number[], total: number): number[] {
  const sum = s.reduce((a, b) => a + b, 0);
  let acc = 0;
  return s.map((x) => Math.round((acc += x) * total / sum));
}

/** 从传统 10 段累计时间数组转成自由折线关键帧 [t, p][]。 */
function planToTrack(cp: number[]): [number, number][] {
  const out: [number, number][] = [[0, 0]];
  const K = cp.length;
  for (let i = 0; i < K; i++) out.push([cp[i], Number(((i + 1) / K).toFixed(4))]);
  return out;
}

/** 从自由折线关键帧反推近似 10 段累计时间（兼容旧字段与读取方）。 */
function trackToPlan(track: [number, number][], fallbackEnd: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= RACE_CP; k++) {
    const target = k / RACE_CP;
    let found = fallbackEnd;
    for (let i = 1; i < track.length; i++) {
      const [t0, p0] = track[i - 1], [t1, p1] = track[i];
      if (p1 >= target && p1 > p0) {
        found = Math.round(t0 + ((target - p0) / (p1 - p0)) * (t1 - t0));
        break;
      }
    }
    const prev = out.length ? out[out.length - 1] : 0;
    out.push(Math.max(prev + 10, found));
  }
  return out;
}

/** 统一采样函数：支持自由折线轨迹（倒跑/瞬移/停滞）并兼容旧 10 段累计时间 plan。 */
export function samplePos(track: [number, number][] | undefined, cp: number[] | undefined, t: number): number {
  if (track && track.length) {
    if (t <= track[0][0]) return track[0][1];
    const last = track[track.length - 1];
    if (t >= last[0]) return last[1];
    let k = 1;
    while (k < track.length && track[k][0] <= t) k++;
    const [t0, p0] = track[k - 1], [t1, p1] = track[k];
    if (t1 <= t0) return p1;
    return p0 + ((t - t0) / (t1 - t0)) * (p1 - p0);
  }
  const arr = cp || [];
  const K = arr.length;
  if (!K || t <= 0) return 0;
  if (t >= arr[K - 1]) return 1;
  let k = 0; while (arr[k] <= t) k++;
  const a = k ? arr[k - 1] : 0;
  return (k + (t - a) / (arr[k] - a)) / K;
}

type PlanResult = {
  order: number[];
  plan: Record<number, number[]>;
  tracks: Record<number, [number, number][]>;
  boxes: RaceBox[];
  events: RaceEvent[];
  endMs: number;
  voided: boolean;
  swept: boolean;
};

/** 计算单场比赛的高光统计（纯函数，旧记录也可直接推导，无需改表）。 */
export function raceStats(
  tracks: Record<string, [number, number][]> | Record<number, [number, number][]> | null | undefined,
  plan: Record<string, number[]> | Record<number, number[]> | null | undefined,
  order: number[] | null | undefined,
  events: RaceEvent[] = [],
  endMs = 0,
): RaceStats {
  const voidEv = events.find((e) => e.kind === 'void');
  const outAt = new Map<number, number>();
  for (const ev of events) {
    if (ev.out || ev.kind === 'ko' || ev.kind === 'sweep' || ev.kind === 'vanish') {
      for (const td of ev.targets) {
        const prev = outAt.get(td);
        if (prev == null || ev.at < prev) outAt.set(td, ev.at);
      }
    }
  }
  const dogs = order && order.length
    ? order.slice()
    : Object.keys(tracks || plan || {}).map(Number).filter((n) => Number.isFinite(n));
  const trOf = (d: number) => (tracks as Record<number, [number, number][]> | undefined)?.[d];
  const cpOf = (d: number) => (plan as Record<number, number[]> | undefined)?.[d];
  const finOf = (d: number) => {
    const tr = trOf(d);
    if (tr?.length) return tr[tr.length - 1][0];
    const cp = cpOf(d);
    return cp?.length ? cp[cp.length - 1] : endMs;
  };
  const aliveOrder = (order || []).filter((d) => !outAt.has(d));
  const winner = !voidEv && aliveOrder.length ? aliveOrder[0] : -1;
  const sampleEnd = voidEv ? voidEv.at : (winner >= 0 ? finOf(winner) : endMs);

  let leadChanges = 0;
  let prevLeader = -1;
  let comeback = false;
  if (dogs.length >= 2 && sampleEnd > 800) {
    for (let t = 600; t < sampleEnd; t += 200) {
      const alive: { d: number; p: number }[] = [];
      for (const d of dogs) {
        const oa = outAt.get(d);
        if (oa != null && t >= oa) continue;
        alive.push({ d, p: samplePos(trOf(d), cpOf(d), t) });
      }
      if (alive.length < 2) break;
      alive.sort((a, b) => b.p - a.p);
      if (alive[0].p - alive[1].p >= 0.004) {
        if (prevLeader !== -1 && alive[0].d !== prevLeader) leadChanges++;
        prevLeader = alive[0].d;
      }
      if (winner >= 0 && t >= sampleEnd * 0.28 && t <= sampleEnd * 0.86) {
        const wi = alive.findIndex((x) => x.d === winner);
        if (wi > 0) {
          const behind = alive[0].p - alive[wi].p;
          if ((alive.length === 2 && behind >= 0.055) || (wi >= Math.ceil(alive.length / 2) && behind >= 0.07)) {
            comeback = true;
          }
        }
      }
    }
  }
  const closeGapMs = !voidEv && aliveOrder.length >= 2
    ? Math.max(0, Math.round(finOf(aliveOrder[1]) - finOf(aliveOrder[0])))
    : null;
  const durationMs = Math.max(0, Math.round(voidEv ? voidEv.at : (winner >= 0 ? finOf(winner) : endMs)));
  return { durationMs, leadChanges, closeGapMs, comeback, eventCount: events.length };
}

/* —— 通用赛狗物理：体能波浪 + 软尾流追赶（对动物编号与所有性格严格期望公平） —— */
type SimDog = {
  dog: number;
  trait: PetTraitId | null;
  p: number;
  baseV: number;
  pace: number;
  paceAt: number;
  boostUntil: number;
  slowUntil: number;
  stunUntil: number;
  reverseUntil: number;
  shieldUntil: number;
  frenzy: boolean;
  eliminated: boolean;
  finAt: number;
  nextBox: number;
  frames: [number, number][];
};

/** 性格步频曲线：各性格波动形态迥异，但数学期望严格对齐默认基准（1.0228），零数值偏向。 */
function drawPace(trait?: PetTraitId | null): number {
  const r = rf();
  if (trait === 'sprint') {
    // 暴走冲锋：过山车节奏，爆发猛但也爱喘大气（0.32*1.46 + 0.32*0.58 + 0.36*1.027 = 1.0225）
    if (r < 0.32) return 1.36 + rf() * 0.20;
    if (r < 0.64) return 0.48 + rf() * 0.20;
    return 0.927 + rf() * 0.20;
  }
  if (trait === 'steady') {
    // 佛系稳健：步调平稳极少暴走或掉链子（0.10*1.18 + 0.10*0.86 + 0.80*1.0235 = 1.0228）
    if (r < 0.10) return 1.12 + rf() * 0.12;
    if (r < 0.20) return 0.80 + rf() * 0.12;
    return 0.9635 + rf() * 0.12;
  }
  if (trait === 'glutton') {
    // 干饭吃货：明显顿挫，闻香猛蹿 + 刹停啃食（0.26*1.44 + 0.24*0.60 + 0.50*1.0088 = 1.0228）
    if (r < 0.26) return 1.34 + rf() * 0.20;
    if (r < 0.50) return 0.50 + rf() * 0.20;
    return 0.9088 + rf() * 0.20;
  }
  if (r < 0.22) return 1.24 + rf() * 0.22; // 小爆发追击
  if (r < 0.42) return 0.60 + rf() * 0.20; // 短暂喘气给反超窗口
  return 0.86 + rf() * 0.30;               // 常规拉锯巡航
}

/** 性格状态时长对称缩放系数：steady 轻微减震（×0.94），sprint 轻微过载（×1.04），兼顾手感差异与绝对公平。 */
function traitDurScale(trait?: PetTraitId | null): number {
  if (trait === 'steady') return 0.94;
  if (trait === 'sprint') return 1.04;
  return 1;
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pushSimFrame(s: SimDog, t: number) {
  const last = s.frames[s.frames.length - 1];
  const pv = Number(s.p.toFixed(4));
  if (last && last[0] === t) { last[1] = pv; return; }
  s.frames.push([t, pv]);
}

/** 步进一帧物理（100ms）：使用步前快照计算对称风阻/尾流，线性插值精确到 1ms 冲线避免同帧偏置。 */
function stepPhysics(states: SimDog[], step: number, t: number, DT: number) {
  const active = states.filter((s) => !s.eliminated && !s.finAt);
  if (!active.length) return;
  const snap = active.map((s) => ({ s, p: s.p })).sort((a, b) => b.p - a.p);
  const leadP = snap[0].p;
  const secondP = snap.length > 1 ? snap[1].p : leadP;

  for (const { s, p: prevP } of snap) {
    if (step >= s.paceAt) {
      s.pace = drawPace(s.trait);
      s.paceAt = step + 10 + rnd(9); // 每 1.0~1.8s 变一次节奏波段
    }
    let mult = s.pace;
    if (t < s.stunUntil) {
      mult = 0;
    } else if (t < s.reverseUntil) {
      mult = -0.78;
    } else {
      // 软尾流与领跑风阻（仅在前 86% 赛程生效，最后 14% 彻底放开自由冲刺）
      if (snap.length >= 2 && prevP < 0.86 && !s.frenzy) {
        if (prevP >= leadP - 1e-6 && leadP - secondP > 0.055) {
          mult *= Math.max(0.78, 1 - (leadP - secondP - 0.055) * 1.35);
        } else if (leadP - prevP > 0.07) {
          mult *= Math.min(1.30, 1 + (leadP - prevP - 0.07) * 1.10);
        }
      }
      if (t < s.boostUntil) mult *= 1.92;
      if (t < s.slowUntil) mult *= 0.45;
      if (s.frenzy) mult = Math.max(mult, 1.88);
    }

    const rawNext = prevP + s.baseV * mult;
    if (rawNext >= 1) {
      const frac = (1 - prevP) / Math.max(1e-6, rawNext - prevP);
      s.p = 1;
      s.finAt = Math.max(t - DT + 1, Math.round(t - DT + frac * DT));
      pushSimFrame(s, s.finAt);
    } else {
      s.p = Math.max(0.02, rawNext);
      if (step % 3 === 0 || t < s.stunUntil || t < s.reverseUntil || t < s.boostUntil || t < s.slowUntil || s.frenzy) {
        pushSimFrame(s, t);
      }
    }
  }
}

/* —— 道具赛 12 大道具与 100ms 物理时间步仿真 —— */
export const ITEM_BOX_POS = [0.16, 0.38, 0.62, 0.82];
type ItemId =
  | 'rocket' | 'shield' | 'banana' | 'missile' | 'bolt' | 'portal'
  | 'freeze' | 'magnet' | 'mushroom' | 'blackhole' | 'blueshell' | 'roulette';

const ITEM_ICON: Record<ItemId, string> = {
  rocket: '🚀', shield: '🛡️', banana: '🍌', missile: '💣', bolt: '⚡',
  portal: '🌀', freeze: '🧊', magnet: '🧲', mushroom: '🍄', blackhole: '🕳️',
  blueshell: '🧨', roulette: '🎲',
};

/** 道具赛物理仿真：沿赛道布置 4 排 ❓ 道具箱，20~25s 高密乱斗，含护盾弹反、蓝龟核弹、命运洗牌与黑洞消失。 */
function runItemRace(dogs: number[], rigEvent?: RigEvent, owners?: RaceOwners): PlanResult {
  const DT = 100;
  const states: SimDog[] = dogs.map((d) => ({
    dog: d, trait: traitOf(d, owners), p: 0,
    baseV: 0.0043 + rf() * 0.0005,
    pace: 0.92 + rf() * 0.16,
    paceAt: 8 + rnd(8),
    boostUntil: 0, slowUntil: 0, stunUntil: 0, reverseUntil: 0, shieldUntil: 0,
    frenzy: false, eliminated: false, finAt: 0, nextBox: 0, frames: [[0, 0]],
  }));
  const boxes: RaceBox[] = [];
  for (const d of dogs) {
    for (const bp of ITEM_BOX_POS) boxes.push({ dog: d, p: bp, at: 0, item: '❓' });
  }
  const events: RaceEvent[] = [];
  let blackholeUsed = false;
  let rouletteUsed = false;
  let lastMajorAt = -9999;
  let rigConsumed = false;

  const pushEv = (ev: Omit<RaceEvent, 'text'> & { tpl: string }) => {
    events.push({ ...ev, text: fillTpl(ev.tpl, ev.actor, ev.targets, owners) });
  };
  const aliveUnfinished = () => states.filter((s) => !s.eliminated && !s.finAt);
  const aliveAll = () => states.filter((s) => !s.eliminated);
  const rankOf = (s: SimDog) => {
    const alive = shuffleInPlace(aliveAll().slice()).sort((a, b) => (a.finAt && b.finAt ? a.finAt - b.finAt : b.p - a.p));
    return alive.indexOf(s);
  };
  const pickWeightedItem = (rank: number, aliveCnt: number, t: number, p: number, trait?: PetTraitId | null): ItemId => {
    const leading = rank === 0;
    const canBh = aliveCnt >= 2 && !blackholeUsed && t >= 7500;
    const canRoulette = aliveUnfinished().length >= 3 && !rouletteUsed && p >= 0.35 && p <= 0.85;
    const pool: [ItemId, number][] = leading
      ? [
          ['shield', 25], ['banana', 23], ['freeze', 15], ['bolt', 11],
          ['mushroom', 12], ['rocket', 8], ['blackhole', canBh ? 6 : 0],
        ]
      : [
          ['rocket', 18], ['missile', 15], ['portal', 14], ['magnet', 13],
          ['blueshell', 11], ['mushroom', 11], ['freeze', 9], ['bolt', 9],
          ['shield', 8], ['banana', 7], ['roulette', canRoulette ? 8 : 0], ['blackhole', canBh ? 8 : 0],
        ];
    // 性格道具风格偏好（保持各性格自加速位移总权重平衡，严格保证长期胜率绝对均等）
    const bias: Partial<Record<ItemId, number>> | null =
      trait === 'sprint' ? { rocket: 4, mushroom: 5, magnet: -4, banana: -3, shield: -2 }
      : trait === 'steady' ? { shield: 5, freeze: 4, rocket: 3, banana: -4, missile: -4, mushroom: -4 }
      : trait === 'trickster' ? { portal: 6, roulette: 5, banana: 4, mushroom: 4, missile: -5, freeze: -5, shield: -4, bolt: -5 }
      : trait === 'glutton' ? { banana: 5, magnet: 4, freeze: -5, bolt: -4 }
      : trait === 'lucky' ? { shield: 4, magnet: 4, bolt: 5, rocket: -2, banana: -4, missile: -4, freeze: -3 }
      : trait === 'boss' ? { missile: 7, blueshell: 6, blackhole: 4, banana: -6, freeze: -6, portal: -5 }
      : null;
    if (bias) {
      for (const entry of pool) {
        if (entry[1] <= 0) continue;
        const delta = bias[entry[0]] || 0;
        if (delta) entry[1] = Math.max(2, entry[1] + delta);
      }
    }
    const idx = weighted(pool.map((x) => x[1]));
    return pool[idx][0];
  };

  const syncBoxIdx = (s: SimDog) => {
    while (s.nextBox < ITEM_BOX_POS.length && s.p >= ITEM_BOX_POS[s.nextBox] - 0.01) s.nextBox++;
  };

  const triggerItem = (actor: SimDog, item: ItemId, t: number, forcedTargetDog?: number) => {
    const others = aliveUnfinished().filter((x) => x.dog !== actor.dog);
    const pickTarget = (preferLeader = false): SimDog | null => {
      if (!others.length) return null;
      if (forcedTargetDog != null) {
        const ft = others.find((x) => x.dog === forcedTargetDog);
        if (ft) return ft;
      }
      if (preferLeader) return shuffleInPlace(others.slice()).sort((a, b) => b.p - a.p)[0];
      return others[rnd(others.length)];
    };
    const tryShield = (tgt: SimDog, what: string, icon: string): boolean => {
      if (t < tgt.shieldUntil) {
        tgt.shieldUntil = 0;
        pushEv({
          at: t, kind: 'item', actor: tgt.dog, targets: [actor.dog],
          title: '铁锅盾格挡！',
          tpl: `🛡️ {a} 举起铁锅盾「铛」一声弹开了 {t} 的${what}！`,
          badge: '盾挡成功', icon: '🛡️', fx: 'shield', item: icon, shielded: true,
        });
        return true;
      }
      return false;
    };

    if (item === 'rocket') {
      actor.boostUntil = Math.max(actor.boostUntil, t + Math.round(2200 * traitDurScale(actor.trait)));
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: '超级火箭！', tpl: '🚀 {a} 捡到超级火箭，尾气喷火疯狂超车！',
        badge: '火箭狂飙', icon: '🚀', fx: 'boost', item: '🚀',
      });
    } else if (item === 'shield') {
      actor.shieldUntil = Math.max(actor.shieldUntil, t + 6500);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: '无敌铁锅盾！', tpl: '🛡️ {a} 戴上无敌铁锅盾，接下来一次攻击免疫！',
        badge: '铁锅护体', icon: '🛡️', fx: 'shield', item: '🛡️',
      });
    } else if (item === 'banana') {
      const tgt = pickTarget(false);
      if (!tgt) return;
      if (tryShield(tgt, '香蕉皮', '🍌')) return;
      tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(1800 * traitDurScale(tgt.trait)));
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '巨型香蕉皮！', tpl: '🍌 {a} 甩出巨型香蕉皮，{t} 原地打滑转圈！',
        badge: '踩蕉打滑', icon: '🍌', fx: 'stumble', item: '🍌',
      });
    } else if (item === 'missile') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      if (tryShield(tgt, '追踪红导弹', '💣')) return;
      tgt.p = Math.max(0.04, tgt.p - 0.09);
      tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(1600 * traitDurScale(tgt.trait)));
      pushSimFrame(tgt, t);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '追踪红导弹！', tpl: '💣 {a} 发射追踪红导弹，精准把领跑的 {t} 炸飞退后！',
        badge: '挨炸倒退', icon: '💣', fx: 'bomb', item: '💣',
      });
    } else if (item === 'blueshell') {
      const tgt = pickTarget(true);
      if (!tgt) { triggerItem(actor, 'rocket', t); return; }
      if (tryShield(tgt, '蓝龟核弹', '🧨')) return;
      const hitPos = tgt.p;
      tgt.p = Math.max(0.04, tgt.p - 0.11);
      tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(1900 * traitDurScale(tgt.trait)));
      pushSimFrame(tgt, t);
      const splash: number[] = [tgt.dog];
      for (const o of others) {
        if (o.dog === tgt.dog) continue;
        if (Math.abs(o.p - hitPos) <= 0.075 && t >= o.shieldUntil) {
          o.slowUntil = Math.max(o.slowUntil, t + Math.round(1500 * traitDurScale(o.trait)));
          splash.push(o.dog);
        }
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: splash,
        title: '蓝龟核弹！',
        tpl: splash.length > 1
          ? '🧨 {a} 召唤蓝龟核弹轰炸头名，气浪把 {t} 全震得人仰马翻！'
          : '🧨 {a} 召唤蓝龟核弹精准锁头，把领跑的 {t} 当场炸翻退后！',
        badge: '核弹重击', icon: '🧨', fx: 'bomb', item: '🧨',
      });
    } else if (item === 'bolt') {
      if (!others.length) return;
      const hit: number[] = [];
      for (const o of others) {
        if (t < o.shieldUntil) { o.shieldUntil = 0; continue; }
        o.slowUntil = Math.max(o.slowUntil, t + Math.round(2400 * traitDurScale(o.trait)));
        hit.push(o.dog);
      }
      if (!hit.length) {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [],
          title: '缩小闪电被挡！', tpl: '🛡️ {a} 释放缩小闪电，结果全被铁锅盾弹开了！',
          badge: '盾挡闪电', icon: '🛡️', fx: 'shield', item: '⚡', shielded: true,
        });
        return;
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: hit,
        title: '缩小闪电！', tpl: '⚡ {a} 发动缩小闪电，把 {t} 全劈成迷你号慢吞吞爬行！',
        badge: '被劈缩小', icon: '⚡', fx: 'bolt', item: '⚡',
      });
    } else if (item === 'portal') {
      const candidates = others.filter((o) => o.p < 0.94);
      const tgt = forcedTargetDog != null
        ? candidates.find((o) => o.dog === forcedTargetDog) || candidates[0]
        : shuffleInPlace(candidates.slice()).sort((a, b) => Math.abs(b.p - actor.p) - Math.abs(a.p - actor.p))[0];
      if (!tgt) { triggerItem(actor, 'rocket', t); return; }
      if (tryShield(tgt, '空间传送门', '🌀')) return;
      pushSimFrame(actor, t); pushSimFrame(tgt, t);
      const tmp = actor.p; actor.p = tgt.p; tgt.p = tmp;
      pushSimFrame(actor, t + 180); pushSimFrame(tgt, t + 180);
      syncBoxIdx(actor); syncBoxIdx(tgt);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '空间传送门！', tpl: '🌀 {a} 开启空间传送门，刷一声和 {t} 互换了位置！',
        badge: '位置互换', icon: '🌀', fx: 'swap', item: '🌀',
      });
    } else if (item === 'roulette') {
      const group = aliveUnfinished().filter((o) => o.p < 0.93 && (o.dog === actor.dog || t >= o.shieldUntil));
      if (group.length < 2) { triggerItem(actor, 'portal', t); return; }
      rouletteUsed = true;
      const ordered = shuffleInPlace(group.slice()).sort((a, b) => b.p - a.p);
      const oldPs = ordered.map((s) => s.p);
      // 整体循环错排（原第 1 名变垫底，其余整体前移一档，节目效果拉满）
      const shift = 1 + rnd(Math.max(1, ordered.length - 1));
      for (const s of ordered) pushSimFrame(s, t);
      ordered.forEach((s, idx) => {
        s.p = oldPs[(idx + shift) % ordered.length];
        pushSimFrame(s, t + 200);
        syncBoxIdx(s);
      });
      const tgts = ordered.filter((s) => s.dog !== actor.dog).map((s) => s.dog);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: tgts,
        title: '命运大轮盘！', tpl: '🎲 {a} 摇响命运大轮盘，和 {t} 全员位置乾坤大挪移！',
        badge: '位置洗牌', icon: '🎲', fx: 'shuffle', item: '🎲',
      });
    } else if (item === 'freeze') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      if (tryShield(tgt, '急冻冰块', '🧊')) return;
      tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(2000 * traitDurScale(tgt.trait)));
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '急冻冰块！', tpl: '🧊 {a} 扔出急冻冰块，把 {t} 冻成冰雕动弹不得！',
        badge: '冻成冰雕', icon: '🧊', fx: 'freeze', item: '🧊',
      });
    } else if (item === 'magnet') {
      const tgt = pickTarget(true);
      actor.boostUntil = Math.max(actor.boostUntil, t + Math.round(2000 * traitDurScale(actor.trait)));
      if (tgt && t >= tgt.shieldUntil) tgt.slowUntil = Math.max(tgt.slowUntil, t + Math.round(1400 * traitDurScale(tgt.trait)));
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: tgt ? [tgt.dog] : [],
        title: '超级吸铁石！', tpl: tgt ? '🧲 {a} 掏出超级吸铁石，吸住前方的 {t} 疯狂拉近！' : '🧲 {a} 掏出超级吸铁石，一路磁力喷射狂飙！',
        badge: '磁力反超', icon: '🧲', fx: 'magnet', item: '🧲',
      });
    } else if (item === 'mushroom') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      if (tryShield(tgt, '反向毒蘑菇', '🍄')) return;
      tgt.reverseUntil = Math.max(tgt.reverseUntil, t + Math.round(1850 * traitDurScale(tgt.trait)));
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '反向毒蘑菇！', tpl: '🍄 {a} 给 {t} 喂了反向毒蘑菇，害它晕头转向往回狂跑！',
        badge: '中毒倒跑', icon: '🍄', fx: 'reverse', item: '🍄',
      });
    } else if (item === 'blackhole') {
      const tgt = pickTarget(false);
      if (!tgt || aliveAll().length <= 1) { triggerItem(actor, 'rocket', t); return; }
      blackholeUsed = true;
      if (tryShield(tgt, '终极黑洞', '🕳️')) return;
      tgt.eliminated = true;
      pushSimFrame(tgt, t);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: '终极黑洞！', tpl: '🕳️ {a} 召唤出终极黑洞，一口把 {t} 吸进异次元彻底没了！',
        badge: '吸入黑洞', icon: '🕳️', fx: 'drop', item: '🕳️', out: true,
      });
    }
  };

  let finalT = 0;
  for (let step = 1; step <= 450; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length) break;

    stepPhysics(states, step, t, DT);

    const hitters = states.filter((s) => !s.eliminated && !s.finAt && s.nextBox < ITEM_BOX_POS.length && s.p >= ITEM_BOX_POS[s.nextBox]);
    shuffleInPlace(hitters);
    for (const s of hitters) {
      const bi = s.nextBox++;
      const box = boxes.find((b) => b.dog === s.dog && b.p === ITEM_BOX_POS[bi]);
      if (rigEvent && !rigConsumed && (rigEvent.actor == null || rigEvent.actor === s.dog)) {
        rigConsumed = true;
        const itemId = (rigEvent.item as ItemId) || 'rocket';
        if (box) { box.at = t; box.item = ITEM_ICON[itemId] || '🎁'; }
        triggerItem(s, itemId, t, rigEvent.target);
        lastMajorAt = t;
        continue;
      }
      const gap = bi >= ITEM_BOX_POS.length - 1 ? 850 : 1350;
      if (events.length < 10 && t - lastMajorAt >= gap) {
        const itemId = pickWeightedItem(rankOf(s), aliveAll().length, t, s.p, s.trait);
        if (box) { box.at = t; box.item = ITEM_ICON[itemId]; }
        triggerItem(s, itemId, t);
        lastMajorAt = t;
      } else {
        s.boostUntil = Math.max(s.boostUntil, t + Math.round(900 * traitDurScale(s.trait)));
        if (box) { box.at = t; box.item = '✨'; }
      }
    }

    if (aliveUnfinished().length === 0) break;
  }

  for (const s of states) {
    if (!s.eliminated && !s.finAt) {
      s.p = 1;
      s.finAt = finalT + 200;
      pushSimFrame(s, s.finAt);
    }
  }

  const survivors = shuffleInPlace(states.filter((s) => !s.eliminated)).sort((a, b) => a.finAt - b.finAt);
  const fallen = states.filter((s) => s.eliminated);
  const order = [...survivors.map((s) => s.dog), ...fallen.map((s) => s.dog)];
  const endMs = Math.max(
    ...survivors.map((s) => s.finAt),
    ...(events.length ? [events[events.length - 1].at + 1600] : [0]),
    3000,
  );
  const tracks: Record<number, [number, number][]> = {};
  const plan: Record<number, number[]> = {};
  for (const s of states) {
    tracks[s.dog] = s.frames;
    plan[s.dog] = trackToPlan(s.frames, s.finAt || endMs);
  }
  const swept = survivors.length === 1 && fallen.length > 0;
  return { order, plan, tracks, boxes, events, endMs, voided: false, swept };
}

type ClassicAct = {
  atP: number;
  mode: 'mid' | 'finale' | 'vanish' | 'ko' | 'sweep' | 'void';
  forcedKind?: ClassicKind;
  actor?: number;
  target?: number;
};

/**
 * 经典赛多幕物理导演引擎：18~22s 四幕连环反转（起步抢位 → 中盘拉锯 → 高潮变数 → 终局绝杀）。
 * 智能导演仅按实时排位选人、同分随机洗牌，对所有动物严格对称公平。
 */
function runClassicSim(
  dogs: number[],
  acts: ClassicAct[],
  owners?: RaceOwners,
): PlanResult {
  const DT = 100;
  const states: SimDog[] = dogs.map((d) => ({
    dog: d, trait: traitOf(d, owners), p: 0,
    baseV: 0.0046 + rf() * 0.0005,
    pace: 0.92 + rf() * 0.16,
    paceAt: 8 + rnd(8),
    boostUntil: 0, slowUntil: 0, stunUntil: 0, reverseUntil: 0, shieldUntil: 0,
    frenzy: false, eliminated: false, finAt: 0, nextBox: 0, frames: [[0, 0]],
  }));
  const byDog = new Map<number, SimDog>(states.map((s) => [s.dog, s]));
  const fired = new Set<number>();
  const usedPairs = new Set<string>();
  const events: RaceEvent[] = [];
  let voidedAt: number | null = null;
  let lastEvAt = -9999;

  const aliveUnfinished = () => states.filter((s) => !s.eliminated && !s.finAt);
  const aliveAll = () => states.filter((s) => !s.eliminated);
  const rankedActive = () => shuffleInPlace(aliveUnfinished()).sort((a, b) => b.p - a.p);

  const pickActorFrom = (pool: SimDog[], kind: ClassicKind): SimDog => {
    const fresh = pool.filter((s) => !usedPairs.has(`${s.dog}:${kind}`));
    const list = fresh.length ? fresh : pool;
    return list[rnd(list.length)];
  };

  const applyClassicEvent = (kind: ClassicKind, actor: SimDog, tgt: SimDog | undefined, t: number): boolean => {
    if (kind === 'boost') {
      actor.boostUntil = Math.max(actor.boostUntil, t + Math.round(2100 * traitDurScale(actor.trait)));
      const info = dogDrama(actor.dog, 'boost', [], owners);
      events.push({ at: t, kind: 'boost', actor: actor.dog, targets: [], ...info });
      usedPairs.add(`${actor.dog}:boost`);
      return true;
    }
    if (kind === 'stumble') {
      actor.stunUntil = Math.max(actor.stunUntil, t + Math.round(1700 * traitDurScale(actor.trait)));
      const info = dogDrama(actor.dog, 'stumble', [], owners);
      events.push({ at: t, kind: 'stumble', actor: actor.dog, targets: [], ...info });
      usedPairs.add(`${actor.dog}:stumble`);
      return true;
    }
    if (kind === 'clash' && tgt && !tgt.eliminated && !tgt.finAt && tgt.dog !== actor.dog) {
      tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(1650 * traitDurScale(tgt.trait)));
      actor.boostUntil = Math.max(actor.boostUntil, t + Math.round(1200 * traitDurScale(actor.trait)));
      const info = dogDrama(actor.dog, 'clash', [tgt.dog], owners);
      events.push({ at: t, kind: 'clash', actor: actor.dog, targets: [tgt.dog], ...info });
      usedPairs.add(`${actor.dog}:clash`);
      return true;
    }
    if (kind === 'reverse') {
      actor.reverseUntil = Math.max(actor.reverseUntil, t + Math.round(1650 * traitDurScale(actor.trait)));
      pushSimFrame(actor, t);
      const info = dogDrama(actor.dog, 'reverse', [], owners);
      events.push({ at: t, kind: 'reverse', actor: actor.dog, targets: [], ...info });
      usedPairs.add(`${actor.dog}:reverse`);
      return true;
    }
    if (kind === 'swap' && tgt && !tgt.eliminated && !tgt.finAt && tgt.dog !== actor.dog && tgt.p < 0.95 && actor.p < 0.95) {
      pushSimFrame(actor, t); pushSimFrame(tgt, t);
      const tmp = actor.p; actor.p = tgt.p; tgt.p = tmp;
      pushSimFrame(actor, t + 180); pushSimFrame(tgt, t + 180);
      const info = dogDrama(actor.dog, 'swap', [tgt.dog], owners);
      events.push({ at: t, kind: 'swap', actor: actor.dog, targets: [tgt.dog], ...info });
      usedPairs.add(`${actor.dog}:swap`);
      return true;
    }
    if (kind === 'vanish' && aliveAll().length >= 2) {
      actor.eliminated = true;
      pushSimFrame(actor, t);
      const info = dogDrama(actor.dog, 'vanish', [actor.dog], owners);
      events.push({ at: t, kind: 'vanish', actor: actor.dog, targets: [actor.dog], ...info, out: true });
      return true;
    }
    if (kind === 'ko' && tgt && !tgt.eliminated && !tgt.finAt && tgt.dog !== actor.dog && aliveAll().length >= 2) {
      tgt.eliminated = true;
      pushSimFrame(tgt, t);
      const info = dogDrama(actor.dog, 'ko', [tgt.dog], owners);
      events.push({ at: t, kind: 'ko', actor: actor.dog, targets: [tgt.dog], ...info, out: true });
      return true;
    }
    if (kind === 'sweep') {
      const others = states.filter((s) => s.dog !== actor.dog && !s.eliminated);
      if (!others.length) return false;
      for (const o of others) { o.eliminated = true; o.finAt = 0; pushSimFrame(o, t); }
      actor.frenzy = true;
      actor.stunUntil = 0;
      actor.reverseUntil = 0;
      actor.slowUntil = 0;
      const info = dogDrama(actor.dog, 'sweep', others.map((o) => o.dog), owners);
      events.push({ at: t, kind: 'sweep', actor: actor.dog, targets: others.map((o) => o.dog), ...info, out: true });
      return true;
    }
    if (kind === 'void') {
      const info = dogDrama(actor.dog, 'void', [], owners);
      events.push({ at: t, kind: 'void', actor: actor.dog, targets: dogs.slice(), ...info });
      for (const s of states) pushSimFrame(s, t);
      voidedAt = t;
      return true;
    }
    return false;
  };

  let finalT = 0;
  for (let step = 1; step <= 420; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length || voidedAt != null) break;

    stepPhysics(states, step, t, DT);

    const ranked = rankedActive();
    if (!ranked.length) break;
    const leadP = ranked[0].p;

    for (let i = 0; i < acts.length; i++) {
      if (fired.has(i) || voidedAt != null) continue;
      const act = acts[i];
      if (leadP < act.atP) continue;
      // 非强制单测事件时，保持至少 2.4 秒的呼吸间距，让观众看清每一波反转
      if (act.actor == null && lastEvAt > 0 && t - lastEvAt < 2400) continue;

      const cur = rankedActive();
      if (!cur.length) break;

      // 1) 强制单测指定事件（rigEvent）
      if (act.forcedKind) {
        const actor = act.actor != null ? byDog.get(act.actor) : cur[rnd(cur.length)];
        if (!actor || actor.eliminated || actor.finAt) { fired.add(i); continue; }
        const others = cur.filter((s) => s.dog !== actor.dog);
        const tgt = act.target != null
          ? byDog.get(act.target)
          : (others.length ? others[rnd(others.length)] : undefined);
        fired.add(i);
        if (applyClassicEvent(act.forcedKind, actor, tgt, t)) lastEvAt = t;
        continue;
      }

      // 2) 常规多幕动态导演（只看实时排位，严格对称公平）
      fired.add(i);
      if (act.mode === 'void') {
        const actor = cur[rnd(cur.length)];
        if (applyClassicEvent('void', actor, undefined, t)) lastEvAt = t;
        break;
      }
      if (act.mode === 'sweep') {
        const actor = cur[rnd(cur.length)];
        if (applyClassicEvent('sweep', actor, undefined, t)) lastEvAt = t;
        break;
      }
      if (act.mode === 'vanish') {
        if (cur.length >= 2) {
          const actor = cur[rnd(cur.length)];
          if (applyClassicEvent('vanish', actor, undefined, t)) lastEvAt = t;
        }
        continue;
      }
      if (act.mode === 'ko') {
        if (cur.length >= 3) {
          const actor = cur[rnd(cur.length)];
          const others = cur.filter((s) => s.dog !== actor.dog);
          const tgt = others[rnd(others.length)];
          if (applyClassicEvent('ko', actor, tgt, t)) lastEvAt = t;
        }
        continue;
      }

      // 中盘 / 终局反转事件（mid / finale）
      if (cur.length < 2) continue;
      const isFinale = act.mode === 'finale';
      const midPool: [ClassicKind, number][] = isFinale
        ? [['boost', 28], ['stumble', 22], ['swap', 22], ['clash', 16], ['reverse', 12]]
        : act.atP < 0.30
          ? [['boost', 30], ['stumble', 26], ['clash', 26], ['reverse', 18]]
          : [['swap', 26], ['reverse', 22], ['clash', 20], ['boost', 18], ['stumble', 14]];
      const kind = midPool[weighted(midPool.map((x) => x[1]))][0];

      const half = Math.max(1, Math.ceil(cur.length / 2));
      const front = cur.slice(0, half);
      const back = cur.slice(cur.length - half);

      let actor: SimDog;
      let tgt: SimDog | undefined;
      if (kind === 'boost') {
        // 优先让中后段落后者暴走追击（约 80% 落后方，20% 任意制造悬念）
        actor = pickActorFrom(rf() < 0.80 ? back : cur, kind);
      } else if (kind === 'stumble' || kind === 'reverse') {
        // 优先让领跑方踩坑或迷糊倒跑（约 78% 领跑方）
        actor = pickActorFrom(rf() < 0.78 ? front : cur, kind);
      } else if (kind === 'swap') {
        // 后排挑 1 只直接和领跑者互换位置！
        const swapBack = cur.slice(1);
        actor = pickActorFrom(swapBack.length ? swapBack : cur, kind);
        tgt = cur[0].dog !== actor.dog ? cur[0] : cur[cur.length - 1];
      } else {
        // clash：后方追兵暗算领跑，或领跑阴紧追者
        if (rf() < 0.72) {
          const chasers = cur.slice(1);
          actor = pickActorFrom(chasers, 'clash');
          tgt = cur[0];
        } else {
          actor = cur[0];
          tgt = cur[1];
        }
      }
      if (applyClassicEvent(kind, actor, tgt, t)) lastEvAt = t;
    }

    if (voidedAt != null || aliveUnfinished().length === 0) break;
  }

  if (voidedAt != null) {
    const endMs = voidedAt + 2400;
    const tracks: Record<number, [number, number][]> = {};
    const plan: Record<number, number[]> = {};
    for (const s of states) {
      tracks[s.dog] = s.frames;
      plan[s.dog] = trackToPlan(s.frames, endMs);
    }
    return { order: [], plan, tracks, boxes: [], events, endMs, voided: true, swept: false };
  }

  for (const s of states) {
    if (!s.eliminated && !s.finAt) {
      s.p = 1;
      s.finAt = finalT + 200;
      pushSimFrame(s, s.finAt);
    }
  }
  const survivors = shuffleInPlace(states.filter((s) => !s.eliminated)).sort((a, b) => a.finAt - b.finAt);
  const fallen = states.filter((s) => s.eliminated);
  const order = [...survivors.map((s) => s.dog), ...fallen.map((s) => s.dog)];
  const endMs = Math.max(
    ...survivors.map((s) => s.finAt),
    ...(events.length ? [events[events.length - 1].at + 1600] : [0]),
    3000,
  );
  const tracks: Record<number, [number, number][]> = {};
  const plan: Record<number, number[]> = {};
  for (const s of states) {
    tracks[s.dog] = s.frames;
    plan[s.dog] = trackToPlan(s.frames, s.finAt || endMs);
  }
  const swept = survivors.length === 1 && fallen.length > 0;
  return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept };
}

/**
 * 每条狗的分段用时（累计毫秒）、自由折线轨迹、道具箱与本场随机意外事件。
 * 所有参赛动物在任何事件/道具中被抽为主角或目标的概率严格均等，确保长期期望完全公平。
 */
export function runPlan(
  dogs: number[],
  rigOrder?: number[],
  rigEvent?: RigEvent,
  ruleset: RaceRuleset = 'classic',
  owners?: RaceOwners,
): PlanResult {
  if (ruleset === 'item' && dogs.length >= 2) {
    return runItemRace(dogs, rigEvent, owners);
  }

  const pickOne = <T,>(arr: T[]) => arr[rnd(arr.length)];
  const pickOther = (actor: number, preferred?: number) => {
    const others = dogs.filter((d) => d !== actor);
    if (!others.length) return actor;
    return preferred != null && others.includes(preferred) ? preferred : pickOne(others);
  };
  const resolveActor = (preferred?: number) => (preferred != null && dogs.includes(preferred) ? preferred : pickOne(dogs));

  // 1) 单测指定单一事件（rigEvent）时走精确单事件仿真
  if (rigEvent && dogs.length >= 2) {
    if (rigEvent.kind === 'none') {
      return runClassicSim(dogs, [], owners);
    }
    const actor = resolveActor(rigEvent.actor);
    if (rigEvent.kind === 'void') {
      return runClassicSim(dogs, [{ atP: 0.50, mode: 'void', forcedKind: 'void', actor }], owners);
    }
    if (rigEvent.kind === 'sweep') {
      return runClassicSim(dogs, [{ atP: 0.46, mode: 'sweep', forcedKind: 'sweep', actor }], owners);
    }
    if (rigEvent.kind === 'ko' && dogs.length < 3) {
      return runClassicSim(dogs, [{ atP: 0.46, mode: 'sweep', forcedKind: 'sweep', actor }], owners);
    }
    const needTarget = rigEvent.kind === 'clash' || rigEvent.kind === 'swap' || rigEvent.kind === 'ko';
    const target = needTarget ? pickOther(actor, rigEvent.target) : undefined;
    if (!rigOrder) {
      return runClassicSim(dogs, [{
        atP: 0.40,
        mode: rigEvent.kind === 'vanish' ? 'vanish' : rigEvent.kind === 'ko' ? 'ko' : 'mid',
        forcedKind: rigEvent.kind as ClassicKind,
        actor,
        target,
      }], owners);
    }
  }

  // 2) 正常线上经典赛（未传 rigOrder）：四幕跌宕起伏动态导演系统
  if (!rigOrder && dogs.length >= 2) {
    const r = rf();
    const isMulti = dogs.length >= 3;
    // 5% 纯血贴身肉搏竞速（0 事件，全靠体力波浪+尾流交替领跑）
    if (r < 0.05) {
      return runClassicSim(dogs, [], owners);
    }
    const acts: ClassicAct[] = [];
    // 第 1 幕：起步抢位（16%~24%）
    acts.push({ atP: 0.16 + rf() * 0.08, mode: 'mid' });
    // 第 2 幕：中盘拉锯大变奏（40%~50%）
    acts.push({ atP: 0.40 + rf() * 0.10, mode: 'mid' });

    if (isMulti) {
      if (r < 0.48) {
        // 多幕纯反转大戏：第 3 幕拉扯 + 第 4 幕终局绝杀
        acts.push({ atP: 0.62 + rf() * 0.10, mode: 'mid' });
        if (rf() < 0.80) acts.push({ atP: 0.82 + rf() * 0.07, mode: 'finale' });
      } else if (r < 0.64) {
        // 迷路消失 + 幸存者终局决战
        acts.push({ atP: 0.58 + rf() * 0.12, mode: 'vanish' });
        if (rf() < 0.78) acts.push({ atP: 0.81 + rf() * 0.07, mode: 'finale' });
      } else if (r < 0.80) {
        // 单人淘汰暗算 + 幸存者终局决战
        acts.push({ atP: 0.58 + rf() * 0.12, mode: 'ko' });
        if (rf() < 0.78) acts.push({ atP: 0.81 + rf() * 0.07, mode: 'finale' });
      } else if (r < 0.94) {
        // 先抑后扬 · 中后段发狂清场独吞
        acts.push({ atP: 0.64 + rf() * 0.10, mode: 'sweep' });
      } else {
        // 高潮神反转 · 眼看冲线突然查封/作废退费
        acts.push({ atP: 0.68 + rf() * 0.10, mode: 'void' });
      }
    } else {
      // 2 人局专属节奏（更紧凑的双雄反复反超）
      if (r < 0.52) {
        acts.push({ atP: 0.63 + rf() * 0.09, mode: 'mid' });
        if (rf() < 0.78) acts.push({ atP: 0.82 + rf() * 0.07, mode: 'finale' });
      } else if (r < 0.68) {
        acts.push({ atP: 0.62 + rf() * 0.12, mode: 'vanish' });
      } else if (r < 0.94) {
        acts.push({ atP: 0.65 + rf() * 0.10, mode: 'sweep' });
      } else {
        acts.push({ atP: 0.68 + rf() * 0.10, mode: 'void' });
      }
    }
    return runClassicSim(dogs, acts, owners);
  }

  // 3) 带 rigOrder 的确定性测试局（或单人兜底）
  const segs = dogs.map(() => Array.from({ length: RACE_CP }, () => 0.7 + rf() * 0.6));
  const events: RaceEvent[] = [];
  if (rigOrder && rigEvent?.kind === 'ko' && dogs.length >= 3) {
    const actor = resolveActor(rigEvent.actor);
    const target = pickOther(actor, rigEvent.target);
    const cpIdx = 4 + rnd(2);
    const survOrder = rigOrder.filter((d) => d !== target);
    const fin: Record<number, number> = {};
    let t = RACE_MS[0] + rnd(RACE_MS[1] - RACE_MS[0] + 1);
    survOrder.forEach((d, k) => { if (k) t += RACE_GAP[0] + rnd(RACE_GAP[1] - RACE_GAP[0] + 1); fin[d] = t; });
    fin[target] = RACE_MS[0] + rnd(RACE_MS[1] - RACE_MS[0] + 1);
    const plan: Record<number, number[]> = {};
    const tracks: Record<number, [number, number][]> = {};
    dogs.forEach((d, i) => { plan[d] = buildCum(segs[i], fin[d]); tracks[d] = planToTrack(plan[d]); });
    const rawAt = plan[actor][cpIdx - 1];
    const at = Math.min(rawAt, Math.max(2000, plan[target][RACE_CP - 1] - 2000));
    const info = dogDrama(actor, 'ko', [target], owners);
    events.push({ at, kind: 'ko', actor, targets: [target], ...info, out: true });
    const order = [...survOrder, target];
    const endMs = Math.max(...survOrder.map((d) => plan[d][RACE_CP - 1]));
    return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept: false };
  }

  const tot = segs.map((s) => s.reduce((a, b) => a + b, 0));
  const order = rigOrder ? rigOrder.slice() : dogs.map((d, i) => ({ d, t: tot[i] })).sort((a, b) => a.t - b.t).map((x) => x.d);
  const fin: Record<number, number> = {};
  let t = RACE_MS[0] + rnd(RACE_MS[1] - RACE_MS[0] + 1);
  order.forEach((d, k) => { if (k) t += RACE_GAP[0] + rnd(RACE_GAP[1] - RACE_GAP[0] + 1); fin[d] = t; });
  const plan: Record<number, number[]> = {};
  dogs.forEach((d, i) => { plan[d] = buildCum(segs[i], fin[d]); });
  const mid = Math.floor(RACE_CP / 2) - 1, w = order[0];
  if (dogs.length > 1 && dogs.every((d) => plan[d][mid] >= plan[w][mid]) && rf() < 0.7) {
    const i = dogs.indexOf(w); plan[w] = buildCum(segs[i].slice().sort((a, b) => b - a), fin[w]);
  }
  const tracks: Record<number, [number, number][]> = {};
  dogs.forEach((d) => { tracks[d] = planToTrack(plan[d]); });
  const endMs = Math.max(...Object.values(plan).map((p) => p[p.length - 1]));
  return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept: false };
}

/** 条件满足就发车：锁定宠物最新快照、生成名次/自由折线轨迹/道具箱与随机意外事件并立即结算。 */
export function maybeLaunch(id: number, rigOrder?: number[], rigEvent?: RigEvent) {
  const r = one("SELECT * FROM fun_race WHERE id = ? AND state = 'wait'", id);
  if (!r) return false;
  let S = all('SELECT s.*, u.name FROM fun_seat s JOIN users u ON u.id = s.user_id WHERE s.race_id = ?', id);
  const go = r.mode === 'full' ? S.length >= r.size : S.length >= RACE_SIZES[0] && S.every((s) => s.ready);
  if (!go) return false;
  // 发车瞬间刷新一次已选宠物的最新名/性格/头像快照
  for (const s of S) {
    if (s.pet_id != null) {
      const p = getPet(Number(s.user_id), Number(s.pet_id));
      if (p) {
        run(
          'UPDATE fun_seat SET pet_name=?, pet_trait=?, pet_emoji=?, pet_sprite=?, pet_avatar=? WHERE race_id=? AND user_id=?',
          p.name, p.trait, p.emoji, p.sprite, p.avatar, id, s.user_id,
        );
      }
    }
  }
  S = all('SELECT s.*, u.name FROM fun_seat s JOIN users u ON u.id = s.user_id WHERE s.race_id = ?', id);
  const ruleset: RaceRuleset = r.ruleset === 'item' ? 'item' : 'classic';
  const owners: RaceOwners = {};
  for (const s of S) {
    owners[s.dog] = s.pet_name
      ? {
          owner: String(s.name || ''),
          petName: String(s.pet_name),
          petTrait: isPetTrait(s.pet_trait) ? s.pet_trait : null,
          petEmoji: String(s.pet_emoji || '🐶'),
        }
      : String(s.name || '');
  }
  const { order, plan, tracks, boxes, events, endMs, voided, swept } = runPlan(
    S.map((s) => s.dog),
    rigOrder?.map((uid) => S.find((s) => s.user_id === uid)?.dog ?? -1).filter((d) => d >= 0),
    rigEvent,
    ruleset,
    owners,
  );
  const start = Date.now() + RACE_LEAD, end = start + endMs;
  const winner = voided ? -1 : (order[0] ?? -1);
  const trackPayload: TrackPayload = { tracks, ...(boxes.length ? { boxes } : {}) };
  run(
    "UPDATE fun_race SET state='run', start_at=?, end_at=?, winner=?, order_json=?, times_json=?, events_json=?, tracks_json=? WHERE id=?",
    start, end, winner, JSON.stringify(order), JSON.stringify(plan), JSON.stringify(events), JSON.stringify(trackPayload), id,
  );
  const pot = r.fee * S.length;
  if (voided) {
    const title = events.find((e) => e.kind === 'void')?.title?.replace(/[！!]+$/, '') || '赛事作废';
    for (const s of S) {
      run('UPDATE fun_seat SET win = 0 WHERE race_id = ? AND user_id = ?', id, s.user_id);
      refund(s.user_id, s.paid_red, s.paid_white);
      log(s.user_id, `赛狗退费（${title}）`, s.stake);
    }
    return true;
  }
  const outByDog = new Map<number, RaceEvent>();
  for (const ev of events) {
    if (ev.out || ev.kind === 'ko' || ev.kind === 'sweep' || ev.kind === 'vanish') {
      for (const td of ev.targets) outByDog.set(td, ev);
    }
  }
  const aliveDogs = order.filter((d) => !outByDog.has(d));
  const prize = prizeSplitForSurvivors(pot, S.length, aliveDogs.length);
  const sweepEv = swept ? events.find((e) => e.kind === 'sweep' || e.out) : null;
  const sweepTitle = sweepEv ? sweepEv.title.replace(/[！!]+$/, '') : '独吞';
  let aliveRank = 0;
  order.forEach((d) => {
    const s = S.find((x) => x.dog === d); if (!s) return;
    const outEv = outByDog.get(d);
    if (outEv) {
      run('UPDATE fun_seat SET win = 0 WHERE race_id = ? AND user_id = ?', id, s.user_id);
      log(s.user_id, `赛狗淘汰（${outEv.badge || '消失'}）`, 0);
      return;
    }
    const win = prize[aliveRank] || 0;
    run('UPDATE fun_seat SET win = ? WHERE race_id = ? AND user_id = ?', win, id, s.user_id);
    credit(s.user_id, win);
    if (swept && aliveRank === 0) log(s.user_id, `赛狗独吞（${sweepTitle}）`, win);
    else log(s.user_id, `赛狗第 ${aliveRank + 1} 名`, win);
    aliveRank++;
  });
  return true;
}
export function raceCreate(u: FunUser, b: any, src: 'web' | 'dc' = 'web') {
  const size = Number(b?.size), mode = b?.mode, fee = b?.fee;
  const ruleset: RaceRuleset = b?.ruleset === 'item' ? 'item' : b?.ruleset == null || b?.ruleset === 'classic' ? 'classic' : (() => { throw bad('fun_bad_mode', '玩法不对'); })();
  if (!Number.isInteger(size) || size < RACE_SIZES[0] || size > RACE_SIZES[1]) throw bad('fun_bad_size', '人数不对');
  if (mode !== 'full' && mode !== 'ready') throw bad('fun_bad_mode', '发车方式不对');
  if (!FEES.includes(fee)) throw bad('fun_bad_amount', '入场费不对');
  const petId = b?.petId === null ? null : (b?.petId != null ? Number(b.petId) : undefined);
  const out = tx(() => {
    raceTick();
    if (inWaiting(u.id)) throw bad('fun_in_race', '你已经在一场比赛里了');
    const id = Number(run('INSERT INTO fun_race(creator_id, size, mode, created_at, fee, src, ruleset) VALUES(?,?,?,?,?,?,?)', u.id, size, mode, Date.now(), fee, src, ruleset).lastInsertRowid);
    sit(u, id, fee, petId);
    return { id };
  });
  fresh.push({ id: out.id, src, host: String(one('SELECT name FROM users WHERE id = ?', u.id)?.name || '') });
  bump(out.id); return out;
}
export function raceJoin(u: FunUser, id: number, rigOrder?: number[], rigEvent?: RigEvent, petId?: number | null) {
  const out = tx(() => {
    raceTick();
    const r = one('SELECT * FROM fun_race WHERE id = ?', id);
    if (!r || r.state !== 'wait') throw bad('fun_race_closed', '这场已经发车或解散了');
    if (inWaiting(u.id)) throw bad('fun_in_race', '你已经在一场比赛里了');
    const n = Number(one('SELECT COUNT(*) n FROM fun_seat WHERE race_id = ?', id)?.n || 0);
    if (n >= r.size) throw bad('fun_race_full', '满员了');
    sit(u, id, r.fee, petId);
    maybeLaunch(id, rigOrder, rigEvent);
    return { id };
  });
  bump(id); return out;
}
/** 切换到公共动物：若目标槽位正被使用自定义宠物的玩家借用，则无感帮对方挪到空闲槽位，互不冲突。 */
export function raceDog(u: FunUser, id: number, dog: unknown) {
  if (!Number.isInteger(dog) || (dog as number) < 0 || (dog as number) >= DOGS.length) throw bad('fun_bad_dog', '选一条狗');
  const targetDog = dog as number;
  const out = tx(() => {
    const r = one("SELECT * FROM fun_race WHERE id = ? AND state = 'wait'", id);
    const s = r && one('SELECT * FROM fun_seat WHERE race_id = ? AND user_id = ?', id, u.id);
    if (!r || !s) throw bad('fun_race_closed', '已经发车了');
    if (s.dog === targetDog && s.pet_id == null) return { dog: targetDog, petId: null };
    const holder = one('SELECT * FROM fun_seat WHERE race_id = ? AND dog = ? AND user_id <> ?', id, targetDog, u.id);
    if (holder) {
      if (holder.pet_id == null) throw bad('fun_dog_taken', '这条狗有主了');
      const free = freeDogs(id);
      if (!free.length) throw bad('fun_dog_taken', '这条狗有主了');
      run('UPDATE fun_seat SET dog = ? WHERE race_id = ? AND user_id = ?', free[0], id, holder.user_id);
    }
    run(
      'UPDATE fun_seat SET dog = ?, pet_id = NULL, pet_name = NULL, pet_trait = NULL, pet_emoji = NULL, pet_sprite = NULL, pet_avatar = NULL WHERE race_id = ? AND user_id = ?',
      targetDog, id, u.id,
    );
    return { dog: targetDog, petId: null };
  });
  bump(id); return out;
}
/** 切换使用自己的某只赛宠（传 null 则切回当前槽位对应的公共动物）。 */
export function racePet(u: FunUser, id: number, petId: number | null) {
  const out = tx(() => {
    const r = one("SELECT * FROM fun_race WHERE id = ? AND state = 'wait'", id);
    const s = r && one('SELECT * FROM fun_seat WHERE race_id = ? AND user_id = ?', id, u.id);
    if (!r || !s) throw bad('fun_race_closed', '已经发车了');
    if (petId === null) {
      run(
        'UPDATE fun_seat SET pet_id = NULL, pet_name = NULL, pet_trait = NULL, pet_emoji = NULL, pet_sprite = NULL, pet_avatar = NULL WHERE race_id = ? AND user_id = ?',
        id, u.id,
      );
      return { dog: s.dog, petId: null };
    }
    const pet = getPet(u.id, petId);
    if (!pet) throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');
    run(
      'UPDATE fun_seat SET pet_id = ?, pet_name = ?, pet_trait = ?, pet_emoji = ?, pet_sprite = ?, pet_avatar = ? WHERE race_id = ? AND user_id = ?',
      pet.id, pet.name, pet.trait, pet.emoji, pet.sprite, pet.avatar, id, u.id,
    );
    return { dog: s.dog, petId: pet.id };
  });
  bump(id); return out;
}
/** 带 SSE/Discord 实时刷新的宠物管理封装。 */
export async function petCreate(u: FunUser, input: PetInput): Promise<Pet> {
  const pet = await createPet(u.id, input);
  bump();
  return pet;
}
export async function petUpdate(u: FunUser, petId: number, input: PetUpdateInput): Promise<Pet> {
  const pet = await updatePet(u.id, petId, input);
  const w = inWaiting(u.id);
  bump(w ? Number(w.race_id) : undefined);
  return pet;
}
export function petDelete(u: FunUser, petId: number): { deleted: number } {
  const res = tx(() => deletePet(u.id, petId));
  if (res.touchedRaces.length) for (const rid of res.touchedRaces) bump(rid);
  else bump();
  return { deleted: res.deleted };
}
export function petAdminResetAvatar(u: FunUser, petId: number): Pet {
  if (!isAdmin(u)) throw new HttpError(403, 'forbidden');
  const pet = tx(() => adminResetPetAvatar(petId));
  const waiting = all("SELECT DISTINCT s.race_id FROM fun_seat s JOIN fun_race r ON r.id = s.race_id WHERE s.pet_id = ? AND r.state = 'wait'", petId);
  if (waiting.length) for (const r of waiting) bump(Number(r.race_id));
  else bump();
  return pet;
}
export function raceLeave(u: FunUser, id: number) {
  tx(() => {
    const r = one("SELECT * FROM fun_race WHERE id = ? AND state = 'wait'", id);
    const s = r && one('SELECT * FROM fun_seat WHERE race_id = ? AND user_id = ?', id, u.id);
    if (!r || !s) throw bad('fun_race_closed', '已经发车了');
    refund(u.id, s.paid_red, s.paid_white); log(u.id, '赛狗退出', s.stake);
    run('DELETE FROM fun_seat WHERE race_id = ? AND user_id = ?', id, u.id);
    const left = one('SELECT user_id FROM fun_seat WHERE race_id = ? ORDER BY joined_at LIMIT 1', id);
    if (!left) run("UPDATE fun_race SET state = 'gone' WHERE id = ?", id);
    else { if (r.creator_id === u.id) run('UPDATE fun_race SET creator_id = ? WHERE id = ?', left.user_id, id); maybeLaunch(id); }
  });
  bump(id);
}
export function raceReady(u: FunUser, id: number, rigOrder?: number[], rigEvent?: RigEvent) {
  tx(() => {
    const r = one("SELECT * FROM fun_race WHERE id = ? AND state = 'wait'", id);
    const s = r && one('SELECT * FROM fun_seat WHERE race_id = ? AND user_id = ?', id, u.id);
    if (!r || !s) throw bad('fun_race_closed', '已经发车了');
    run('UPDATE fun_seat SET ready = ? WHERE race_id = ? AND user_id = ?', s.ready ? 0 : 1, id, u.id);
    maybeLaunch(id, rigOrder, rigEvent);
  });
  bump(id);
}
function raceView(r: any, uid: number) {
  const S = all('SELECT s.*, u.name, u.discord_id FROM fun_seat s JOIN users u ON u.id = s.user_id WHERE s.race_id = ? ORDER BY s.dog', r.id);
  const creator = one('SELECT name FROM users WHERE id = ?', r.creator_id)?.name || '';
  const phase = r.state === 'wait' ? 'wait' : r.state === 'gone' ? 'gone' : Date.now() < r.end_at ? 'run' : 'done';
  const ruleset: RaceRuleset = r.ruleset === 'item' ? 'item' : 'classic';
  const order: number[] | null = r.state === 'run' && r.order_json ? JSON.parse(r.order_json) : null;
  const events: RaceEvent[] = r.state === 'run' && r.events_json ? JSON.parse(r.events_json) : [];
  const tp: TrackPayload | null = r.state === 'run' && r.tracks_json ? JSON.parse(r.tracks_json) : null;
  const voided = events.some((e) => e.kind === 'void');
  const outByDog = new Map<number, { badge: string; icon: string; at: number; fx?: RaceEventFx }>();
  for (const ev of events) {
    if (ev.out || ev.kind === 'ko' || ev.kind === 'sweep' || ev.kind === 'vanish') {
      for (const td of ev.targets) outByDog.set(td, { badge: ev.badge || '消失', icon: ev.icon || '💨', at: ev.at, fx: ev.fx });
    }
  }
  const aliveCount = order ? order.filter((d) => !outByDog.has(d)).length : S.length;
  const swept = !voided && aliveCount === 1 && outByDog.size > 0;
  const plan: Record<number, number[]> | null = r.state === 'run' && r.times_json ? JSON.parse(r.times_json) : null;
  const stats = r.state === 'run' && r.start_at != null && r.end_at != null
    ? raceStats(tp?.tracks, plan, order, events, Number(r.end_at) - Number(r.start_at))
    : null;
  return {
    id: r.id, creator, size: r.size, mode: r.mode, ruleset, fee: r.fee, pot: r.fee * S.length, phase, createdAt: r.created_at, startAt: r.start_at, endAt: r.end_at,
    order, plan,
    tracks: tp?.tracks || null, boxes: tp?.boxes || [],
    events, voided, swept, stats,
    prizes: prizeSplit(r.fee * Math.max(S.length, RACE_SIZES[0]), Math.max(S.length, RACE_SIZES[0])),
    seats: S.map((s) => {
      const out = outByDog.get(s.dog) || null;
      const petAvatar = String(s.pet_avatar || '');
      return {
        name: s.name, discordId: String(s.discord_id || ''), dog: s.dog, ready: !!s.ready, me: s.user_id === uid, host: s.user_id === r.creator_id,
        petId: s.pet_id != null ? Number(s.pet_id) : null,
        petName: String(s.pet_name || ''),
        petTrait: String(s.pet_trait || ''),
        petEmoji: String(s.pet_emoji || ''),
        petSprite: String(s.pet_sprite || ''),
        petAvatar,
        petAvatarUrl: petAvatarUrl(petAvatar),
        place: order && !voided && !out ? order.indexOf(s.dog) + 1 : null,
        win: order ? s.win : null,
        out,
      };
    }),
    mine: S.some((s) => s.user_id === uid),
  };
}
export function raceGet(uid: number, id: number) {
  tx(() => raceTick());
  const r = one('SELECT * FROM fun_race WHERE id = ?', id);
  if (!r) throw new HttpError(404, 'not_found');
  return raceView(r, uid);
}
function lobby(uid: number) {
  return all("SELECT * FROM fun_race WHERE state = 'wait' OR (state = 'run' AND end_at > ?) ORDER BY id DESC LIMIT 30", Date.now() - RACE_KEEP).map((r) => raceView(r, uid));
}

/* —— 大锅饭 G4A：每次扣 1 次已兑换的次数，失败退回 —— */
export function argonCharge(uid: number, admin: boolean): 'paid' | 'free' | 'none' | 'off' {
  return tx(() => {
    const w = wallet(uid);
    if (admin && w.inf) { saveW(w); return 'free'; } // 管理员开着无限：没开放也能测
    if (!G4A_ON) { saveW(w); return 'off'; }
    if (w.argon < 1) { saveW(w); return 'none'; }
    w.argon -= 1; saveW(w); return 'paid';
  });
}
export function argonRefund(uid: number) { tx(() => { const w = wallet(uid); w.argon += 1; saveW(w); }); }
export function peekWallet(uid: number) { const w = tx(() => wallet(uid)); const isAdm = one('SELECT role FROM users WHERE id = ?', uid)?.role === 'admin'; return { bones: Number(w.bones || 0), owed: Number(w.owed || 0), inf: isAdm && !!w.inf }; }

/* —— 总览 —— */
function walletBoards(uid: number) {
  const at = Date.now();
  const players = all(`SELECT u.id,u.name,w.bones,w.red,w.owed,w.owed_t,t.net,b.uses,e.discord_id AS excluded
    FROM fun_wallet w JOIN users u ON u.id=w.user_id
    LEFT JOIN fun_slot_total t ON t.user_id=w.user_id
    LEFT JOIN fun_slot_boost b ON b.user_id=w.user_id
    LEFT JOIN fun_boost_excluded e ON e.discord_id=u.discord_id`).map(r => {
    const debt = accruedDebt(r.owed, r.owed_t, at);
    const balance = r.bones + r.red;
    return { id: r.id, name: r.name, white: r.bones, red: r.red, balance, debt,
      assets: balance - debt, excluded: !!r.excluded, net: r.net, uses: Number(r.uses || 0) };
  });
  const wealth = [...players].sort((a,b) => b.assets-a.assets || a.id-b.id)
    .map((p,i) => ({ name:p.name, white:p.white, red:p.red, balance:p.balance, debt:p.debt,
      assets:p.assets, rank:i+1, me:p.id===uid }));
  const debtors = wealth.filter(p=>p.debt>0).sort((a,b)=>b.debt-a.debt || a.rank-b.rank)
    .map((p,i)=>({...p, rank:i+1}));
  const discovererId = one('SELECT user_id FROM fun_slot_discovery WHERE id=1')?.user_id;
  function slotList(kind: 'wins'|'losses'|'peach') {
    const score = (p: typeof players[number]) => kind==='peach' ? p.uses : (p.net || 0)*(kind==='wins'?1:-1);
    const sorted = players.filter(p=>kind!=='peach' || !p.excluded).sort((a,b) => score(b)-score(a) || Number(b.net!=null)-Number(a.net!=null) || a.id-b.id);
    return sorted.slice(0,5)
      .map(p=>({name:p.name, net:p.net, uses:p.uses, discoverer:p.id===discovererId}));
  }
  return { wealth:{leaders:wealth.slice(0,20), mine:wealth.find(p=>p.me), debtors:debtors.slice(0,20), myDebt:debtors.find(p=>p.me)},
    wins:slotList('wins'), losses:slotList('losses'), peach:slotList('peach') };
}
export function overview(u: FunUser) {
  return tx(() => {
    raceTick();
    const w = wallet(u.id); saveW(w);
    const boost = one('SELECT ready,taps,uses FROM fun_slot_boost WHERE user_id=?', u.id);
    const boards = walletBoards(u.id);
    const myRace = inWaiting(u.id)?.race_id ?? null;
    return {
      now: Date.now(), admin: isAdmin(u), v: ver,
      wallet: { bones: w.bones, red: w.red, owed: w.owed, owedAt: w.owed_t, since: w.owed_since, overdue: overdue(w), inf: infOn(u, w),
        ...(G4A_ON ? { argon: w.argon, g4aToday: w.swapped } : {}), vipQuota: Number(one('SELECT vip_quota FROM users WHERE id = ?', u.id)?.vip_quota || 0), vipRate: VIP_RATE },
      cfg: { DAILY, VIP_RATE, G4A_ON, G4A_RATE, G4A_CAP, G4A_STEPS, LOAN_STEP, LOAN_MAX, LOAN_HEAVY, LOAN_RATE, LOAN_DUE, SYM, SLOT_BETS, TICKET, TICKETS, LOT_MULTS, SECOND_PRIZE, SEED, SP_BACK, DOGS, FEES, RACE_SIZES, PRIZES, RACE_CP, PET_MAX, PET_TRAITS },
      pets: listPets(u.id),
      slotRanks: {
        mine: Number(one('SELECT net FROM fun_slot_total WHERE user_id=?', u.id)?.net || 0),
        wins: boards.wins, losses: boards.losses,
      },
      wealth: boards.wealth,
      slotBoost: {
        chance: boostedChance,
        ready: !!boost?.ready, golden: false,
        uses: Number(boost?.uses || 0),
        leaders: boards.peach,
      },
      lotto: lottoView(u.id),
      races: lobby(u.id), myRace,
      log: all('SELECT ts, what, n FROM fun_log WHERE user_id = ? ORDER BY id DESC LIMIT 15', u.id),
    };
  });
}

export function startFun() {
  setInterval(() => { try { lottoTick(); tx(() => raceTick()); } catch (e) { console.error('[fun]', e); } }, 15e3).unref();
  setInterval(() => { for (const res of subs) { try { res.write(': ping\n\n'); } catch { subs.delete(res); } } }, SSE_PING).unref();
  setInterval(() => { try { pruneOrphanPetAvatars(); } catch (e) { console.error('[fun] prune avatars', e); } }, 6 * 3600e3).unref();
}
