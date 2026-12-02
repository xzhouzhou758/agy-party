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

/* —— 赛狗全模式物理仿真、6 大随机天气、24 大道具与私宠特性觉醒引擎（全角色/全性格数学期望严格均等） —— */
export type RaceRuleset = 'classic' | 'item' | 'royale' | 'bomb';
export const RACE_RULESETS: readonly { id: RaceRuleset; name: string; emoji: string; desc: string }[] = [
  { id: 'classic', name: '经典赛', emoji: '🐕', desc: '随机赛场天气 · 群戏连环反转 · 私宠特性觉醒' },
  { id: 'item', name: '道具赛', emoji: '🎁', desc: '24 种疯狂神装 · 黄金盲盒 · 实体陷阱连环反杀' },
  { id: 'royale', name: '大逃杀', emoji: '☠️', desc: '血红死神线末位处决 · 唯一吃鸡独吞 100% 奖池' },
  { id: 'bomb', name: '炸弹传花', emoji: '💣', desc: '定时死神炸弹读秒甩锅 · 擦肩传染极限爆破' },
] as const;
export function isRaceRuleset(v: unknown): v is RaceRuleset {
  return v === 'classic' || v === 'item' || v === 'royale' || v === 'bomb';
}

export type RaceWeatherId = 'sunny' | 'ice' | 'storm' | 'wind' | 'lava' | 'neon';
export type RaceWeatherDef = {
  id: RaceWeatherId;
  name: string;
  emoji: string;
  tag: string;
  desc: string;
};
export const RACE_WEATHERS: readonly RaceWeatherDef[] = [
  { id: 'sunny', name: '晴空高速', emoji: '☀️', tag: '尾流拉扯', desc: '视野绝佳的高速红土场，中后段尾流追击极强，反复易主。' },
  { id: 'ice', name: '极地冰面', emoji: '❄️', tag: '高滑惯性', desc: '冰蓝滑溜赛道，冲刺飙更远、打滑刹不住、碰撞退更狠！' },
  { id: 'storm', name: '雷暴泥泞', emoji: '⚡', tag: '落雷水滑', desc: '暴雨湿泥赛道，随时天降落雷劈领跑，踩中水坑也会猛滑加速。' },
  { id: 'wind', name: '妖风峡谷', emoji: '🌪️', tag: '风向骤变', desc: '前半程顶风贴身肉搏，后半程突转十二级顺风全员火箭狂飙！' },
  { id: 'lava', name: '熔岩裂谷', emoji: '🌋', tag: '地火喷发', desc: '炙热火山跑道，中盘地火喷泉随机爆发，烫屁股暴走或震晕！' },
  { id: 'neon', name: '暗夜霓虹', emoji: '🌙', tag: '狂热超频', desc: '赛博夜场狂热局，冲刺倍率提升、事件节奏加密、终盘全员暴走！' },
] as const;
export const RACE_WEATHER_MAP: Record<RaceWeatherId, RaceWeatherDef> = Object.fromEntries(
  RACE_WEATHERS.map((w) => [w.id, w]),
) as Record<RaceWeatherId, RaceWeatherDef>;
export function isRaceWeather(v: unknown): v is RaceWeatherId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RACE_WEATHER_MAP, v);
}

export type RaceEventKind =
  | 'boost' | 'stumble' | 'clash' | 'reverse' | 'swap'
  | 'vanish' | 'ko' | 'sweep' | 'void' | 'item'
  | 'trait' | 'weather' | 'royale' | 'bomb';
export type RaceEventFx =
  | 'eaten' | 'flee' | 'fly' | 'drop'
  | 'swap' | 'shuffle' | 'reverse' | 'shield' | 'mirror' | 'bomb' | 'bolt' | 'boost' | 'stumble' | 'freeze' | 'magnet'
  | 'rewind' | 'chain' | 'ghost' | 'star' | 'tornado' | 'vampire' | 'ufo' | 'equalize' | 'trait' | 'weather' | 'hotpotato';
export type RaceStats = {
  durationMs: number;
  leadChanges: number;
  closeGapMs: number | null;
  comeback: boolean;
  eventCount: number;
  traitCount: number;
  weather?: RaceWeatherId;
};
export type RaceEvent = {
  at: number;          // 距发车时刻（毫秒）
  kind: RaceEventKind; // 事件类型
  actor: number;       // 触发主角的 dog 编号（全局事件为 -1 或主触发者）
  targets: number[];   // 受影响的 dog 编号
  title: string;       // 突发快讯短标题
  text: string;        // 通用可读播报正文（带玩家名）
  tpl?: string;        // 含 {a}/{t} 占位符的模板，供 Discord 渲染静默 <@discordId> 高亮
  badge?: string;      // 赛道/票根短状态标签
  icon?: string;       // 淘汰/道具替代图标
  fx?: RaceEventFx;    // 赛道动画演出类型（eaten/flee/fly/drop 触发真消失！）
  item?: string;       // 道具赛道具图标
  out?: boolean;       // true 表示 targets 在此时刻永久淘汰并从赛道消失
  shielded?: boolean;  // true 表示被无敌铁锅盾/反射魔镜/禅定金钟成功格挡或弹反
  trait?: PetTraitId;  // 私宠特性觉醒标记（渲染专属黑金光效）
  weather?: RaceWeatherId; // 赛场天气事件标记
  golden?: boolean;    // 紫金超级盲盒开出标记
};
export type RaceBox = {
  dog: number;
  p: number;           // 赛道比例位置（0..1）
  at: number;          // 被撞碎的时刻（ms，<=0 表示未撞到）
  item: string;        // 开出的道具图标
  golden?: boolean;    // true = 紫金超级盲盒（必出 S 级神装）
};
export type RaceTrap = {
  id: number;
  dog: number;         // 落点所在泳道的 dog 编号
  p: number;           // 赛道比例位置（0..1）
  kind: 'banana' | 'icemine';
  owner: number;       // 抛投者 dog 编号
  at: number;          // 铺设时刻（ms）
  hitAt?: number;      // 被踩中/撞碎时刻（ms）
  broken?: boolean;    // true = 被无敌星/霸王震波/吃货吞噬化解
};
export type RaceKillGate = {
  p: number;           // 血红死神线比例位置
  warnAt: number;      // 警戒闪烁开始时刻（ms）
  at: number;          // 处决落刀时刻（ms）
  victim: number;      // 被处决选手 dog 编号（-1 = 未触发）
};
export type RaceBombSpan = {
  holder: number;      // 持弹选手 dog 编号
  from: number;        // 开始持弹时刻（ms）
  to: number;          // 结束持弹时刻（传走或引爆，ms）
  explodeAt: number;   // 本轮炸弹归零引爆时刻（ms）
  exploded?: boolean;  // true 表示这一段结束时当场爆炸
  kind: 'mode' | 'item';
};
export type TrackPayload = {
  tracks: Record<number, [number, number][]>;
  boxes?: RaceBox[];
  weather?: RaceWeatherId;
  traps?: RaceTrap[];
  gates?: RaceKillGate[];
  lava?: [number, number][];
  bombLog?: RaceBombSpan[];
};
export type RigEvent = {
  kind: 'none' | RaceEventKind;
  actor?: number;
  target?: number;
  item?: string;
  weather?: RaceWeatherId;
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
  weather: RaceWeatherId;
  traps?: RaceTrap[];
  gates?: RaceKillGate[];
  lava?: [number, number][];
  bombLog?: RaceBombSpan[];
};

/** 计算单场比赛的高光统计（纯函数，旧记录也可直接推导，无需改表）。 */
export function raceStats(
  tracks: Record<string, [number, number][]> | Record<number, [number, number][]> | null | undefined,
  plan: Record<string, number[]> | Record<number, number[]> | null | undefined,
  order: number[] | null | undefined,
  events: RaceEvent[] = [],
  endMs = 0,
  weather?: RaceWeatherId,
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
  const traitCount = events.filter((e) => e.kind === 'trait' || !!e.trait).length;
  return { durationMs, leadChanges, closeGapMs, comeback, eventCount: events.length, traitCount, ...(weather ? { weather } : {}) };
}

/* —— 通用赛狗物理：体能波浪 + 6 大天气手感 + 私宠特性觉醒 + 对称尾流追赶（严格数学公平） —— */
type SimDog = {
  dog: number;
  trait: PetTraitId | null;
  p: number;
  baseV: number;
  pace: number;
  paceAt: number;
  boostUntil: number;
  boostMult: number;
  delayedBoostFrom: number;
  delayedBoostUntil: number;
  delayedBoostMult: number;
  slowUntil: number;
  slowMult: number;
  stunUntil: number;
  reverseUntil: number;
  shieldUntil: number;
  mirrorUntil: number;
  ghostUntil: number;
  starUntil: number;
  bossWaveUntil: number;
  bossHitAt: Record<number, number>;
  starHitAt: Record<number, number>;
  overheatFrom: number;
  overheatUntil: number;
  chainTarget: number;
  chainUntil: number;
  skillUsed: boolean;
  skillAtP: number;
  frenzy: boolean;
  eliminated: boolean;
  finAt: number;
  nextBox: number;
  frames: [number, number][];
};

function makeSimDog(d: number, baseV: number, owners?: RaceOwners): SimDog {
  return {
    dog: d,
    trait: traitOf(d, owners),
    p: 0,
    baseV,
    pace: 0.92 + rf() * 0.16,
    paceAt: 8 + rnd(8),
    boostUntil: 0,
    boostMult: 1.92,
    delayedBoostFrom: 0,
    delayedBoostUntil: 0,
    delayedBoostMult: 1.92,
    slowUntil: 0,
    slowMult: 0.45,
    stunUntil: 0,
    reverseUntil: 0,
    shieldUntil: 0,
    mirrorUntil: 0,
    ghostUntil: 0,
    starUntil: 0,
    bossWaveUntil: 0,
    bossHitAt: {},
    starHitAt: {},
    overheatFrom: 0,
    overheatUntil: 0,
    chainTarget: -1,
    chainUntil: 0,
    skillUsed: false,
    skillAtP: 0.32 + rf() * 0.36,
    frenzy: false,
    eliminated: false,
    finAt: 0,
    nextBox: 0,
    frames: [[0, 0]],
  };
}

function setBoost(s: SimDog, until: number, mult = 1.92) {
  if (until > s.boostUntil) {
    s.boostUntil = until;
    s.boostMult = mult;
  } else {
    s.boostMult = Math.max(s.boostMult, mult);
  }
}

function setSlow(s: SimDog, until: number, mult = 0.45) {
  if (until > s.slowUntil) {
    s.slowUntil = until;
    s.slowMult = mult;
  } else {
    s.slowMult = Math.min(s.slowMult, mult);
  }
}

function pickWeather(rigEvent?: RigEvent): RaceWeatherId {
  if (rigEvent?.weather && isRaceWeather(rigEvent.weather)) return rigEvent.weather;
  if (rigEvent) return 'sunny';
  return RACE_WEATHERS[rnd(RACE_WEATHERS.length)].id;
}

/** 性格步频曲线：各性格波动形态迥异，但数学期望严格对齐默认基准（1.0228），零数值偏向。 */
function drawPace(trait?: PetTraitId | null): number {
  const r = rf();
  if (trait === 'sprint') {
    if (r < 0.32) return 1.36 + rf() * 0.20;
    if (r < 0.64) return 0.48 + rf() * 0.20;
    return 0.927 + rf() * 0.20;
  }
  if (trait === 'steady') {
    if (r < 0.10) return 1.12 + rf() * 0.12;
    if (r < 0.20) return 0.80 + rf() * 0.12;
    return 0.9635 + rf() * 0.12;
  }
  if (trait === 'glutton') {
    if (r < 0.26) return 1.34 + rf() * 0.20;
    if (r < 0.50) return 0.50 + rf() * 0.20;
    return 0.9088 + rf() * 0.20;
  }
  if (r < 0.22) return 1.24 + rf() * 0.22;
  if (r < 0.42) return 0.60 + rf() * 0.20;
  return 0.86 + rf() * 0.30;
}

/** 性格状态时长对称缩放系数：steady 轻微减震，sprint 轻微过载，兼顾手感与公平。 */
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

type PushEvFn = (ev: Omit<RaceEvent, 'text'> & { tpl: string }) => void;

/**
 * 统一防御 / 弹反 / 私宠被动特性拦截器：
 * 优先级：幽灵/彩虹星霸体免控 -> 反射魔镜反弹给施法者 -> 铁锅盾格挡 -> 私宠被动特性（稳健禅定金钟 / 吃货暴食反吃 / 欧皇欧气哑弹）。
 */
function defendAttack(
  attacker: SimDog | null,
  tgt: SimDog,
  what: string,
  icon: string,
  t: number,
  pushEv: PushEvFn,
  opts: { allowTrait?: boolean; edible?: boolean; lockOn?: boolean; allowReflect?: boolean } = {},
): 'hit' | 'blocked' | 'reflect' {
  if (t < tgt.ghostUntil || t < tgt.starUntil) {
    const isStar = t < tgt.starUntil;
    pushEv({
      at: t, kind: 'item', actor: tgt.dog, targets: attacker && attacker.dog !== tgt.dog ? [attacker.dog] : [],
      title: isStar ? '彩虹霸体！' : '幽灵穿透！',
      tpl: isStar
        ? `🌈 {a} 沐浴彩虹无敌星霸体护身，直接无视了${attacker && attacker.dog !== tgt.dog ? ' {t} 的' : ''}${what}！`
        : `👻 {a} 处于幽灵虚化状态，${what}直接穿身而过完全没打中！`,
      badge: isStar ? '彩虹霸体' : '幽灵穿透', icon: isStar ? '🌈' : '👻', fx: isStar ? 'star' : 'ghost', item: icon, shielded: true,
    });
    return 'blocked';
  }
  if (opts.allowReflect !== false && t < tgt.mirrorUntil && attacker && attacker.dog !== tgt.dog && !attacker.eliminated && !attacker.finAt) {
    tgt.mirrorUntil = 0;
    pushEv({
      at: t, kind: 'item', actor: tgt.dog, targets: [attacker.dog],
      title: '魔镜弹反！',
      tpl: `🪞 {a} 亮出反射魔镜「嗡」一声，把 {t} 的${what}原封不动弹回对方脸上！`,
      badge: '魔镜弹反', icon: '🪞', fx: 'mirror', item: icon, shielded: true,
    });
    return 'reflect';
  }
  if (t < tgt.shieldUntil) {
    tgt.shieldUntil = 0;
    pushEv({
      at: t, kind: 'item', actor: tgt.dog, targets: attacker && attacker.dog !== tgt.dog ? [attacker.dog] : [],
      title: '铁锅盾格挡！',
      tpl: attacker && attacker.dog !== tgt.dog
        ? `🛡️ {a} 举起铁锅盾「铛」一声弹开了 {t} 的${what}！`
        : `🛡️ {a} 举起铁锅盾「铛」一声硬扛下了${what}！`,
      badge: '盾挡成功', icon: '🛡️', fx: 'shield', item: icon, shielded: true,
    });
    return 'blocked';
  }
  if (opts.allowTrait !== false && !tgt.skillUsed) {
    if (tgt.trait === 'steady') {
      tgt.skillUsed = true;
      setBoost(tgt, t + 750, 1.36);
      pushEv({
        at: t, kind: 'trait', actor: tgt.dog, targets: attacker && attacker.dog !== tgt.dog ? [attacker.dog] : [],
        title: '特性·禅定金钟！',
        tpl: `🐢 【禅定金钟】{a} 心如止水闪出金色护心罩，轻松化解${what}稳健提速！`,
        badge: '禅定免控', icon: '🐢', fx: 'trait', trait: 'steady', shielded: true,
      });
      return 'blocked';
    }
    if (tgt.trait === 'glutton' && opts.edible) {
      tgt.skillUsed = true;
      setBoost(tgt, t + 1050, 1.54);
      pushEv({
        at: t, kind: 'trait', actor: tgt.dog, targets: attacker && attacker.dog !== tgt.dog ? [attacker.dog] : [],
        title: '特性·暴食反吃！',
        tpl: `🍖 【暴食反吃】{a} 眼冒金光，一口把飞来的${what}生吞进肚，嘎嘣嚼完狂暴冲刺！`,
        badge: '生吞反冲', icon: '🍖', fx: 'trait', trait: 'glutton', shielded: true,
      });
      return 'blocked';
    }
    if (tgt.trait === 'lucky' && opts.lockOn) {
      tgt.skillUsed = true;
      setBoost(tgt, t + 850, 1.42);
      pushEv({
        at: t, kind: 'trait', actor: tgt.dog, targets: attacker && attacker.dog !== tgt.dog ? [attacker.dog] : [],
        title: '特性·欧气哑弹！',
        tpl: `🍀 【欧皇附体】{a} 锦鲤护体！${what}竟当场哑火冒青烟，反手踩中顺风疾驰！`,
        badge: '欧气闪避', icon: '🍀', fx: 'trait', trait: 'lucky', shielded: true,
      });
      return 'blocked';
    }
  }
  return 'hit';
}

/**
 * 赛中主动私宠特性觉醒（全模式通用！公共狗也有对称静默本能爆发保证与私宠 1:1 绝对公平）。
 */
function tickTraitSkills(
  states: SimDog[],
  t: number,
  pushEv: PushEvFn,
  allowTrait: boolean,
  traps?: RaceTrap[],
) {
  if (!allowTrait) return;
  const active = states.filter((s) => !s.eliminated && !s.finAt);
  if (active.length < 2) return;
  const hasAnyPet = states.some((s) => s.trait != null);
  const byRank = shuffleInPlace(active.slice()).sort((a, b) => b.p - a.p);

  for (const s of shuffleInPlace(active.slice())) {
    if (s.skillUsed) continue;
    // 所有性格统一使用对称的 skillAtP（0.32~0.68），杜绝前后程风阻偏置
    if (s.p < s.skillAtP || s.p > 0.87) continue;
    if (t < s.stunUntil || t < s.reverseUntil) continue;

    s.skillUsed = true;
    if (!s.trait) {
      if (hasAnyPet) setBoost(s, t + 1650, 1.66);
      continue;
    }

    if (s.trait === 'sprint') {
      setBoost(s, t + 2150, 1.98);
      s.overheatFrom = t + 2150;
      s.overheatUntil = t + 3450;
      pushEv({
        at: t, kind: 'trait', actor: s.dog, targets: [],
        title: '特性·氮气过载！',
        tpl: '⚡ 【氮气过载】{a} 火箭脾气彻底燃爆，尾部喷出蓝橙氮气火焰疯狂飙车！',
        badge: '氮气过载', icon: '⚡', fx: 'trait', trait: 'sprint',
      });
    } else if (s.trait === 'steady') {
      setBoost(s, t + 1680, 1.68);
      pushEv({
        at: t, kind: 'trait', actor: s.dog, targets: [],
        title: '特性·禅定金钟！',
        tpl: '🐢 【禅定金钟】{a} 闭目凝神周身泛起金色禅光，稳如泰山悄然提速反超！',
        badge: '禅定巡航', icon: '🐢', fx: 'trait', trait: 'steady',
      });
    } else if (s.trait === 'trickster') {
      const others = active.filter((o) => o.dog !== s.dog);
      const buffOwner = others.find((o) => t < o.boostUntil || t < o.shieldUntil || t < o.mirrorUntil || t < o.starUntil);
      if (buffOwner) {
        let stolen = '加速状态';
        if (t < buffOwner.mirrorUntil) {
          buffOwner.mirrorUntil = 0; s.mirrorUntil = Math.max(s.mirrorUntil, t + 6000); setBoost(s, t + 1150, 1.55); stolen = '反射魔镜';
        } else if (t < buffOwner.shieldUntil) {
          buffOwner.shieldUntil = 0; s.shieldUntil = Math.max(s.shieldUntil, t + 6000); setBoost(s, t + 1150, 1.55); stolen = '铁锅护盾';
        } else {
          buffOwner.boostUntil = 0; setBoost(s, t + 1700, 1.76); stolen = '狂飙加速';
        }
        pushEv({
          at: t, kind: 'trait', actor: s.dog, targets: [buffOwner.dog],
          title: '特性·顺手牵羊！',
          tpl: `🎭 【顺手牵羊】{a} 戏精附体闪电出手，把 {t} 身上的${stolen}直接顺到自己身上！`,
          badge: '顺手牵羊', icon: '🎭', fx: 'trait', trait: 'trickster',
        });
      } else {
        const tgt = byRank.find((o) => o.dog !== s.dog && o.p >= s.p) || others[rnd(others.length)];
        if (tgt) {
          const def = defendAttack(s, tgt, '影帝假摔碰瓷', '🎭', t, pushEv, { allowTrait: false, allowReflect: false });
          if (def === 'hit') tgt.stunUntil = Math.max(tgt.stunUntil, t + 950);
          setBoost(s, t + 1550, 1.68);
          pushEv({
            at: t, kind: 'trait', actor: s.dog, targets: [tgt.dog],
            title: '特性·影帝碰瓷！',
            tpl: '🎭 【顺手牵羊】{a} 突然戏精上身假摔碰瓷，把 {t} 唬得急刹自己趁机溜走！',
            badge: '影帝碰瓷', icon: '🎭', fx: 'trait', trait: 'trickster',
          });
        }
      }
    } else if (s.trait === 'glutton') {
      s.stunUntil = Math.max(s.stunUntil, t + 760);
      s.delayedBoostFrom = t + 760;
      s.delayedBoostUntil = t + 2660;
      s.delayedBoostMult = 1.80;
      pushEv({
        at: t, kind: 'trait', actor: s.dog, targets: [],
        title: '特性·闻香暴走！',
        tpl: '🍖 【暴食反吃】{a} 猛嗅到终点烤肉大餐香气，先流了半秒口水随即暴走狂冲！',
        badge: '闻香暴走', icon: '🍖', fx: 'trait', trait: 'glutton',
      });
    } else if (s.trait === 'lucky') {
      setBoost(s, t + 1550, 1.62);
      pushEv({
        at: t, kind: 'trait', actor: s.dog, targets: [],
        title: '特性·欧皇附体！',
        tpl: '🍀 【欧皇附体】{a} 脚下凭空刮起金色彩虹顺风带，欧气爆棚轻松甩开大部队！',
        badge: '欧皇顺风', icon: '🍀', fx: 'trait', trait: 'lucky',
      });
    } else if (s.trait === 'boss') {
      s.bossWaveUntil = t + 2050;
      setBoost(s, t + 1120, 1.44);
      if (traps) {
        for (const tr of traps) {
          if (!tr.hitAt && tr.dog === s.dog && tr.p >= s.p && tr.p <= s.p + 0.14) {
            tr.hitAt = t;
            tr.broken = true;
          }
        }
      }
      pushEv({
        at: t, kind: 'trait', actor: s.dog, targets: [],
        title: '特性·霸王震波！',
        tpl: '🔥 【霸王震波】{a} 开启重装拆家红焰领域，横冲直撞凡是贴身者统统震飞！',
        badge: '霸王震波', icon: '🔥', fx: 'trait', trait: 'boss',
      });
    }
  }

  for (const s of active) {
    const isStar = t < s.starUntil;
    const isBoss = t < s.bossWaveUntil;
    if (!isStar && !isBoss) continue;
    for (const o of active) {
      if (o.dog === s.dog) continue;
      if (Math.abs(o.p - s.p) <= (isBoss ? 0.040 : 0.036)) {
        const hitMap = isStar ? s.starHitAt : s.bossHitAt;
        if (hitMap[o.dog] && t - hitMap[o.dog] < 2400) continue;
        hitMap[o.dog] = t;
        const def = defendAttack(s, o, isStar ? '彩虹霸体撞击' : '霸王震波', isStar ? '🌈' : '🔥', t, pushEv, { allowTrait: true, allowReflect: false });
        if (def === 'hit') {
          o.p = Math.max(0.03, o.p - (isStar ? 0.045 : 0.032));
          o.stunUntil = Math.max(o.stunUntil, t + (isStar ? 1000 : 750));
          pushSimFrame(o, t);
          pushEv({
            at: t, kind: isStar ? 'item' : 'trait', actor: s.dog, targets: [o.dog],
            title: isStar ? '彩虹撞飞！' : '霸王震退！',
            tpl: isStar
              ? '🌈 {a} 顶着彩虹无敌星擦肩掠过，顺手把 {t} 撞得七荤八素！'
              : '🔥 【霸王震波】{a} 红焰气浪横扫，把贴身的 {t} 直接震退打滑！',
            badge: isStar ? '被星撞飞' : '被震退了', icon: isStar ? '🌈' : '🔥',
            fx: isStar ? 'star' : 'trait', ...(isStar ? { item: '🌈' } : { trait: 'boss' }),
          });
        }
      }
    }
  }
}

/** 步进一帧物理（100ms）：集成 6 大赛场天气手感、尾流风阻、命运锁链、过热/延迟加速，1ms 精准冲线插值。 */
function stepPhysics(
  states: SimDog[],
  step: number,
  t: number,
  DT: number,
  weather: RaceWeatherId = 'sunny',
  bombHolderDog = -1,
  uniformPace = false,
) {
  const active = states.filter((s) => !s.eliminated && !s.finAt);
  if (!active.length) return;
  const snap = active.map((s) => ({ s, p: s.p })).sort((a, b) => b.p - a.p);
  const leadP = snap[0].p;
  const secondP = snap.length > 1 ? snap[1].p : leadP;
  const byDog = new Map<number, SimDog>(states.map((s) => [s.dog, s]));

  for (const { s, p: prevP } of snap) {
    if (s.delayedBoostFrom && t >= s.delayedBoostFrom && t < s.delayedBoostUntil) {
      setBoost(s, s.delayedBoostUntil, s.delayedBoostMult);
      s.delayedBoostFrom = 0;
    }

    if (step >= s.paceAt) {
      const nextPace = drawPace(uniformPace ? null : s.trait);
      s.pace = weather === 'ice' ? (s.pace * 0.35 + (1 + (nextPace - 1) * 1.32) * 0.65) : nextPace;
      s.paceAt = step + (weather === 'ice' ? 12 + rnd(9) : 10 + rnd(9));
    }

    let mult = s.pace;
    if (t < s.stunUntil) {
      mult = weather === 'ice' ? 0.14 : 0;
    } else if (t < s.reverseUntil) {
      mult = weather === 'ice' ? -0.96 : -0.78;
    } else {
      if (snap.length >= 2 && prevP < 0.86 && !s.frenzy) {
        const catchBonus = weather === 'sunny' ? 1.24 : 1.12;
        if (prevP >= leadP - 1e-6 && leadP - secondP > 0.052) {
          mult *= Math.max(0.76, 1 - (leadP - secondP - 0.052) * 1.40);
        } else if (leadP - prevP > 0.065) {
          mult *= Math.min(1.34, 1 + (leadP - prevP - 0.065) * catchBonus);
        }
      }
      if (weather === 'wind') {
        mult *= leadP < 0.46 ? 0.88 : 1.22;
      } else if (weather === 'neon' && leadP >= 0.74) {
        mult *= 1.16;
      }
      if (t < s.starUntil) {
        mult = Math.max(mult, 1.0) * 2.02;
      } else if (t < s.boostUntil) {
        mult *= s.boostMult * (weather === 'neon' ? 1.08 : weather === 'ice' ? 1.10 : 1);
      }
      if (t < s.slowUntil) {
        mult *= s.slowMult;
      }
      if (s.overheatFrom && t >= s.overheatFrom && t < s.overheatUntil) {
        mult *= 0.46;
      }
      if (s.dog === bombHolderDog) {
        const others = snap.filter((x) => x.s.dog !== s.dog);
        const anyAhead = others.some((x) => x.p >= prevP - 0.015);
        const closestBehind = others.reduce((m, x) => Math.max(m, x.p), 0);
        if (anyAhead) mult *= 1.34;
        else if (prevP - closestBehind > 0.065) mult *= 0.84;
        else mult *= 1.15;
      }
      if (s.frenzy) mult = Math.max(mult, 1.92);
    }

    let rawNext = prevP + s.baseV * mult;

    if (s.chainTarget >= 0 && t < s.chainUntil) {
      const ct = byDog.get(s.chainTarget);
      if (ct && !ct.eliminated && !ct.finAt && ct.p > rawNext) {
        rawNext += Math.min(0.028, (ct.p - rawNext) * 0.36);
      }
    }

    if (rawNext >= 1) {
      const frac = (1 - prevP) / Math.max(1e-6, rawNext - prevP);
      s.p = 1;
      s.finAt = Math.max(t - DT + 1, Math.round(t - DT + frac * DT));
      pushSimFrame(s, s.finAt);
    } else {
      s.p = Math.max(0.02, rawNext);
      const hotState = t < s.stunUntil || t < s.reverseUntil || t < s.boostUntil || t < s.slowUntil
        || t < s.starUntil || t < s.bossWaveUntil || t < s.chainUntil || s.frenzy || s.dog === bombHolderDog;
      if (step % 3 === 0 || hotState) {
        pushSimFrame(s, t);
      }
    }
  }
}

/** 中盘赛场天气奇观突发事件（经典/道具/大逃杀/传花通用，彻底改变每局环境体感）。 */
function triggerWeatherEvent(
  weather: RaceWeatherId,
  states: SimDog[],
  t: number,
  pushEv: PushEvFn,
  allowTrait: boolean,
) {
  const active = shuffleInPlace(states.filter((s) => !s.eliminated && !s.finAt)).sort((a, b) => b.p - a.p);
  if (active.length < 2) return;
  const lead = active[0];
  const back = active.slice(Math.max(1, Math.floor(active.length / 2)));

  if (weather === 'storm') {
    const def = defendAttack(null, lead, '天降落雷', '⚡', t, pushEv, { allowTrait, lockOn: true, allowReflect: false });
    if (def === 'hit') {
      lead.stunUntil = Math.max(lead.stunUntil, t + 1350);
    }
    const luckyBack = back[rnd(back.length)];
    if (luckyBack) setBoost(luckyBack, t + 1500, 1.75);
    pushEv({
      at: t, kind: 'weather', actor: lead.dog, targets: luckyBack ? [lead.dog, luckyBack.dog] : [lead.dog],
      title: '雷暴天降落雷！',
      tpl: luckyBack
        ? '⚡ 【雷暴泥泞】一道惊雷劈向领跑的 {a}，后排趁机踩中水滑带疯狂追击！'
        : '⚡ 【雷暴泥泞】一道惊雷劈在赛道中央，领跑的 {a} 吓得原地打滑！',
      badge: '雷暴落雷', icon: '⚡', fx: 'weather', weather: 'storm',
    });
  } else if (weather === 'ice') {
    const victims = active.slice(0, Math.min(2, active.length));
    for (const v of victims) {
      if (defendAttack(null, v, '极地冰面打滑', '❄️', t, pushEv, { allowTrait, allowReflect: false }) === 'hit') {
        v.p = Math.max(0.04, v.p - 0.045);
        setSlow(v, t + 1400, 0.48);
        pushSimFrame(v, t);
      }
    }
    pushEv({
      at: t, kind: 'weather', actor: victims[0].dog, targets: victims.map((x) => x.dog),
      title: '极地镜面结冰！',
      tpl: '❄️ 【极地冰面】寒流骤降整条赛道结成镜面滑冰场，前排 {t} 刹不住车连环打滑！',
      badge: '冰面打滑', icon: '❄️', fx: 'weather', weather: 'ice',
    });
  } else if (weather === 'wind') {
    for (const s of active) setBoost(s, t + 1450, 1.55);
    pushEv({
      at: t, kind: 'weather', actor: active[active.length - 1].dog, targets: active.map((x) => x.dog),
      title: '十二级顺风来袭！',
      tpl: '🌪️ 【妖风峡谷】风向轰然逆转成十二级大顺风，全场贴地起飞疯狂超车！',
      badge: '十二级顺风', icon: '🌪️', fx: 'weather', weather: 'wind',
    });
  } else if (weather === 'lava') {
    const tgt = active[rnd(active.length)];
    if (rf() < 0.55) {
      setBoost(tgt, t + 1900, 2.02);
      pushEv({
        at: t, kind: 'weather', actor: tgt.dog, targets: [],
        title: '熔岩喷泉烫屁股！',
        tpl: '🌋 【熔岩裂谷】地火喷泉刚好在 {a} 脚下喷发，烫得它嗷嗷狂叫弹射狂飙！',
        badge: '烫脚狂飙', icon: '🌋', fx: 'weather', weather: 'lava',
      });
    } else {
      const def = defendAttack(null, tgt, '熔岩冲击波', '🌋', t, pushEv, { allowTrait, allowReflect: false });
      if (def === 'hit') {
        tgt.p = Math.max(0.04, tgt.p - 0.05);
        tgt.stunUntil = Math.max(tgt.stunUntil, t + 1200);
        pushSimFrame(tgt, t);
      }
      pushEv({
        at: t, kind: 'weather', actor: tgt.dog, targets: [tgt.dog],
        title: '熔岩震荡爆发！',
        tpl: '🌋 【熔岩裂谷】跑道中央裂开熔岩喷泉，把 {a} 震得人仰马翻！',
        badge: '熔岩震飞', icon: '🌋', fx: 'weather', weather: 'lava',
      });
    }
  } else if (weather === 'neon') {
    for (const s of back) setBoost(s, t + 1650, 1.72);
    pushEv({
      at: t, kind: 'weather', actor: back[0].dog, targets: back.map((x) => x.dog),
      title: '霓虹超频狂潮！',
      tpl: '🌙 【暗夜霓虹】赛博霓虹灯光全开进入超频时刻，后排追兵集体氮气觉醒！',
      badge: '霓虹超频', icon: '🌙', fx: 'weather', weather: 'neon',
    });
  } else {
    const chaser = back[rnd(back.length)];
    if (chaser) {
      setBoost(chaser, t + 1600, 1.74);
      pushEv({
        at: t, kind: 'weather', actor: chaser.dog, targets: [],
        title: '晴空尾流爆发！',
        tpl: '☀️ 【晴空高速】{a} 吃满前方高速尾流气旋，顺势一脚油门直插前排！',
        badge: '尾流追击', icon: '☀️', fx: 'weather', weather: 'sunny',
      });
    }
  }
}

/* —— 道具赛：24 种疯狂神装 + 紫金超级盲盒 + 赛道实体陷阱 + 100ms 物理仿真 —— */
export const ITEM_BOX_POS = [0.15, 0.36, 0.58, 0.79];
export type ItemId =
  | 'rocket' | 'shield' | 'banana' | 'missile' | 'bolt' | 'portal'
  | 'freeze' | 'magnet' | 'mushroom' | 'blackhole' | 'blueshell' | 'roulette'
  | 'mirror' | 'rewind' | 'hotpotato' | 'chain' | 'ghost' | 'star'
  | 'icemine' | 'tornado' | 'vampire' | 'doublebox' | 'ufo' | 'equalize';

export const ITEM_ICON: Record<ItemId, string> = {
  rocket: '🚀', shield: '🛡️', banana: '🍌', missile: '💣', bolt: '⚡',
  portal: '🌀', freeze: '🧊', magnet: '🧲', mushroom: '🍄', blackhole: '🕳️',
  blueshell: '🧨', roulette: '🎲',
  mirror: '🪞', rewind: '⏱️', hotpotato: '🔥', chain: '🔗', ghost: '👻',
  star: '🌈', icemine: '❄️', tornado: '🌪️', vampire: '🩸', doublebox: '🎭',
  ufo: '🛸', equalize: '⚖️',
};

/** 道具赛物理仿真：4 排发光箱（含紫金超级盲盒）+ 24 种疯狂道具 + 实体陷阱 + 私宠特性 + 6 大天气。 */
function runItemRace(dogs: number[], rigEvent?: RigEvent, owners?: RaceOwners): PlanResult {
  const DT = 100;
  const weather = pickWeather(rigEvent);
  const allowTrait = !rigEvent;
  const states: SimDog[] = dogs.map((d) => makeSimDog(d, 0.0043 + rf() * 0.0005, owners));
  const boxes: RaceBox[] = [];
  const goldenRow = rigEvent ? -1 : (1 + rnd(3));
  for (const d of dogs) {
    ITEM_BOX_POS.forEach((bp, bi) => {
      const golden = !rigEvent && (bi === goldenRow || rf() < 0.16);
      boxes.push({ dog: d, p: bp, at: 0, item: golden ? '💎' : '❓', ...(golden ? { golden: true } : {}) });
    });
  }
  const traps: RaceTrap[] = [];
  const bombLog: RaceBombSpan[] = [];
  let trapSeq = 1;
  let activePotato: { holder: number; from: number; explodeAt: number; lastPassAt: number } | null = null;
  const events: RaceEvent[] = [];
  let blackholeUsed = false;
  let rouletteUsed = false;
  let rewindUsed = false;
  let equalizeUsed = false;
  let weatherFired = false;
  let lastMajorAt = -9999;
  let rigConsumed = false;

  const pushEv: PushEvFn = (ev) => {
    events.push({ ...ev, text: fillTpl(ev.tpl, ev.actor, ev.targets, owners) });
  };
  const aliveUnfinished = () => states.filter((s) => !s.eliminated && !s.finAt);
  const aliveAll = () => states.filter((s) => !s.eliminated);
  const rankOf = (s: SimDog) => {
    const alive = shuffleInPlace(aliveAll().slice()).sort((a, b) => (a.finAt && b.finAt ? a.finAt - b.finAt : b.p - a.p));
    return alive.indexOf(s);
  };

  const pickWeightedItem = (rank: number, aliveCnt: number, t: number, p: number, trait?: PetTraitId | null, golden = false): ItemId => {
    const leading = rank === 0;
    const canBh = aliveCnt >= 2 && !blackholeUsed && t >= 6500;
    const canRoulette = aliveUnfinished().length >= 3 && !rouletteUsed && p >= 0.30 && p <= 0.86;
    const canRewind = aliveUnfinished().length >= 2 && !rewindUsed && t >= 6000 && p >= 0.45 && p <= 0.94;
    const canEqualize = aliveUnfinished().length >= 2 && !equalizeUsed && p >= 0.35 && p <= 0.86;
    const canPotato = !activePotato && aliveUnfinished().length >= 2 && p <= 0.82;

    let pool: [ItemId, number][];
    if (golden) {
      pool = [
        ['mirror', 14], ['star', 14], ['ufo', leading ? 4 : 14], ['tornado', 12],
        ['chain', leading ? 3 : 13], ['doublebox', 13], ['blueshell', leading ? 3 : 13],
        ['hotpotato', canPotato ? 12 : 0], ['rewind', canRewind ? 12 : 0],
        ['equalize', canEqualize ? 11 : 0], ['roulette', canRoulette ? 11 : 0],
        ['blackhole', canBh ? 10 : 0],
      ];
    } else if (leading) {
      pool = [
        ['shield', 16], ['mirror', 14], ['banana', 14], ['icemine', 13],
        ['freeze', 10], ['bolt', 9], ['mushroom', 9], ['ghost', 9],
        ['rocket', 7], ['tornado', 6], ['vampire', 6], ['doublebox', 6],
        ['hotpotato', canPotato ? 8 : 0], ['star', 5],
        ['blackhole', canBh ? 5 : 0], ['rewind', canRewind ? 4 : 0],
      ];
    } else {
      pool = [
        ['rocket', 12], ['missile', 11], ['portal', 11], ['magnet', 10],
        ['blueshell', 10], ['chain', 10], ['ufo', 9], ['vampire', 9],
        ['star', 9], ['ghost', 8], ['mirror', 8], ['tornado', 8],
        ['mushroom', 8], ['freeze', 7], ['bolt', 7], ['shield', 7],
        ['banana', 7], ['icemine', 7], ['doublebox', 8],
        ['hotpotato', canPotato ? 8 : 0],
        ['rewind', canRewind ? 8 : 0],
        ['equalize', canEqualize ? 8 : 0],
        ['roulette', canRoulette ? 8 : 0],
        ['blackhole', canBh ? 7 : 0],
      ];
    }

    const bias: Partial<Record<ItemId, number>> | null =
      trait === 'sprint' ? { rocket: 5, star: 4, magnet: 3, vampire: 3, banana: -3, icemine: -3, shield: -3 }
      : trait === 'steady' ? { shield: 6, mirror: 6, rocket: 5, star: 4, magnet: 3, banana: -4, missile: -4, mushroom: -4, icemine: -4 }
      : trait === 'trickster' ? { portal: 12, roulette: 10, banana: 10, mushroom: 10, mirror: 5, doublebox: 5, ghost: 4, missile: -5, freeze: -5, shield: -4, bolt: -4 }
      : trait === 'glutton' ? { banana: 6, magnet: 5, vampire: 5, chain: 4, freeze: -4, bolt: -4 }
      : trait === 'lucky' ? { shield: 4, mirror: 4, ghost: 4, doublebox: 3, rocket: -3, star: -2, banana: -3, missile: -3 }
      : trait === 'boss' ? { missile: 10, blueshell: 10, blackhole: 8, ufo: 5, tornado: 5, hotpotato: 4, banana: -5, freeze: -5, portal: -4 }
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

  const triggerItem = (actor: SimDog, item: ItemId, t: number, forcedTargetDog?: number, depth = 0, golden = false) => {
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

    const gTag = golden ? '💎黄金盲盒·' : '';

    if (item === 'rocket') {
      setBoost(actor, t + Math.round(2200 * traitDurScale(actor.trait)), 1.96);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: `${gTag}超级火箭！`, tpl: '🚀 {a} 捡到超级火箭，尾气喷火疯狂超车！',
        badge: '火箭狂飙', icon: '🚀', fx: 'boost', item: '🚀', golden,
      });
    } else if (item === 'shield') {
      actor.shieldUntil = Math.max(actor.shieldUntil, t + 6800);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: `${gTag}无敌铁锅盾！`, tpl: '🛡️ {a} 戴上无敌铁锅盾，接下来一次攻击免疫！',
        badge: '铁锅护体', icon: '🛡️', fx: 'shield', item: '🛡️', golden,
      });
    } else if (item === 'mirror') {
      actor.mirrorUntil = Math.max(actor.mirrorUntil, t + 7200);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: `${gTag}反射魔镜！`, tpl: '🪞 {a} 祭出反射魔镜！下次敢打它的大招将被原封不动弹回脸上！',
        badge: '魔镜护体', icon: '🪞', fx: 'mirror', item: '🪞', golden,
      });
    } else if (item === 'star') {
      actor.starUntil = Math.max(actor.starUntil, t + Math.round(2700 * traitDurScale(actor.trait)));
      actor.stunUntil = 0; actor.slowUntil = 0; actor.reverseUntil = 0;
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: `${gTag}彩虹无敌星！`, tpl: '🌈 {a} 吞下彩虹无敌星全身流光溢彩，无视一切控制见谁撞谁！',
        badge: '彩虹霸体', icon: '🌈', fx: 'star', item: '🌈', golden,
      });
    } else if (item === 'ghost') {
      actor.ghostUntil = Math.max(actor.ghostUntil, t + 3000);
      actor.stunUntil = 0; actor.slowUntil = 0; actor.reverseUntil = 0;
      const leader = pickTarget(true);
      let stole = '';
      if (leader) {
        if (t < leader.mirrorUntil) { leader.mirrorUntil = 0; actor.mirrorUntil = Math.max(actor.mirrorUntil, t + 6000); stole = '反射魔镜'; }
        else if (t < leader.shieldUntil) { leader.shieldUntil = 0; actor.shieldUntil = Math.max(actor.shieldUntil, t + 6000); stole = '铁锅护盾'; }
        else if (t < leader.boostUntil) { leader.boostUntil = 0; setBoost(actor, t + 1800, 1.85); stole = '加速冲刺'; }
        else { setBoost(actor, t + 1350, 1.62); }
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: leader && stole ? [leader.dog] : [],
        title: `${gTag}幽灵奇袭！`,
        tpl: stole
          ? `👻 {a} 化身幽灵免疫一切，顺手把领跑 {t} 的${stole}直接顺走！`
          : '👻 {a} 化身半透明幽灵穿墙提速，一切陷阱与攻击全部免疫！',
        badge: '幽灵隐身', icon: '👻', fx: 'ghost', item: '👻', golden,
      });
    } else if (item === 'banana') {
      const tgt = pickTarget(false);
      if (!tgt) return;
      if (tgt.p < 0.84 && !rigEvent) {
        const tp = Math.min(0.93, tgt.p + 0.075 + rf() * 0.03);
        traps.push({ id: trapSeq++, dog: tgt.dog, p: tp, kind: 'banana', owner: actor.dog, at: t });
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}飞扔香蕉皮！`, tpl: '🍌 {a} 精准朝 {t} 的跑道前方扔出一块巨型香蕉皮陷阱！',
          badge: '前方蕉皮', icon: '🍌', fx: 'stumble', item: '🍌', golden,
        });
        return;
      }
      const def = defendAttack(actor, tgt, '巨型香蕉皮', '🍌', t, pushEv, { allowTrait, edible: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.stunUntil = Math.max(victim.stunUntil, t + Math.round(1750 * traitDurScale(victim.trait)));
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}巨型香蕉皮！`, tpl: '🍌 {a} 甩出巨型香蕉皮，{t} 原地打滑转圈！',
          badge: '踩蕉打滑', icon: '🍌', fx: 'stumble', item: '🍌', golden,
        });
      }
    } else if (item === 'icemine') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      if (tgt.p < 0.84 && !rigEvent) {
        const tp = Math.min(0.93, tgt.p + 0.075 + rf() * 0.03);
        traps.push({ id: trapSeq++, dog: tgt.dog, p: tp, kind: 'icemine', owner: actor.dog, at: t });
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}冰霜地雷！`, tpl: '❄️ {a} 在 {t} 的跑道前方埋下一颗闪光冰霜地雷！',
          badge: '前方冰雷', icon: '❄️', fx: 'freeze', item: '❄️', golden,
        });
        return;
      }
      const def = defendAttack(actor, tgt, '冰霜地雷', '❄️', t, pushEv, { allowTrait, edible: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.stunUntil = Math.max(victim.stunUntil, t + Math.round(1950 * traitDurScale(victim.trait)));
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}冰霜地雷！`, tpl: '❄️ {a} 扔出冰霜地雷，轰一声把 {t} 冰封在原地！',
          badge: '踩中冰雷', icon: '❄️', fx: 'freeze', item: '❄️', golden,
        });
      }
    } else if (item === 'missile') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      const def = defendAttack(actor, tgt, '追踪红导弹', '💣', t, pushEv, { allowTrait, lockOn: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.p = Math.max(0.04, victim.p - (weather === 'ice' ? 0.11 : 0.09));
      victim.stunUntil = Math.max(victim.stunUntil, t + Math.round(1550 * traitDurScale(victim.trait)));
      pushSimFrame(victim, t);
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}追踪红导弹！`, tpl: '💣 {a} 发射追踪红导弹，精准把领跑的 {t} 炸飞退后！',
          badge: '挨炸倒退', icon: '💣', fx: 'bomb', item: '💣', golden,
        });
      }
    } else if (item === 'blueshell') {
      const tgt = pickTarget(true);
      if (!tgt) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      const def = defendAttack(actor, tgt, '蓝龟核弹', '🧨', t, pushEv, { allowTrait, lockOn: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      const hitPos = victim.p;
      victim.p = Math.max(0.04, victim.p - (weather === 'ice' ? 0.13 : 0.11));
      victim.stunUntil = Math.max(victim.stunUntil, t + Math.round(1850 * traitDurScale(victim.trait)));
      pushSimFrame(victim, t);
      const splash: number[] = [victim.dog];
      for (const o of aliveUnfinished()) {
        if (o.dog === victim.dog || (def === 'hit' && o.dog === actor.dog)) continue;
        if (Math.abs(o.p - hitPos) <= 0.075 && t >= o.shieldUntil && t >= o.ghostUntil && t >= o.starUntil) {
          setSlow(o, t + Math.round(1450 * traitDurScale(o.trait)), 0.45);
          splash.push(o.dog);
        }
      }
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: splash,
          title: `${gTag}蓝龟核弹！`,
          tpl: splash.length > 1
            ? '🧨 {a} 召唤蓝龟核弹轰炸头名，气浪把 {t} 全震得人仰马翻！'
            : '🧨 {a} 召唤蓝龟核弹精准锁头，把领跑的 {t} 当场炸翻退后！',
          badge: '核弹重击', icon: '🧨', fx: 'bomb', item: '🧨', golden,
        });
      }
    } else if (item === 'tornado') {
      const top2 = shuffleInPlace(others.slice()).sort((a, b) => b.p - a.p).slice(0, 2);
      if (!top2.length) return;
      const hit: number[] = [];
      for (const o of top2) {
        const def = defendAttack(actor, o, '反向龙卷风', '🌪️', t, pushEv, { allowTrait, allowReflect: false });
        if (def === 'hit') {
          o.p = Math.max(0.04, o.p - 0.08);
          o.stunUntil = Math.max(o.stunUntil, t + Math.round(1250 * traitDurScale(o.trait)));
          pushSimFrame(o, t);
          hit.push(o.dog);
        }
      }
      if (hit.length) {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: hit,
          title: `${gTag}反向龙卷风！`, tpl: '🌪️ {a} 召唤狂暴龙卷风横扫前排，把 {t} 一起吹退甩晕！',
          badge: '龙卷吹退', icon: '🌪️', fx: 'tornado', item: '🌪️', golden,
        });
      }
    } else if (item === 'vampire') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      const def = defendAttack(actor, tgt, '速度吸血鬼', '🩸', t, pushEv, { allowTrait });
      if (def === 'reflect') {
        setSlow(actor, t + 2100, 0.44);
        setBoost(tgt, t + 2100, 1.92);
        return;
      }
      if (def === 'blocked') return;
      setSlow(tgt, t + Math.round(2300 * traitDurScale(tgt.trait)), 0.44);
      setBoost(actor, t + Math.round(2300 * traitDurScale(actor.trait)), 1.96);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: `${gTag}速度吸血鬼！`, tpl: '🩸 {a} 放出速度吸血鬼缠住 {t}，狂吸对方体能自己越跑越快！',
        badge: '吸血狂飙', icon: '🩸', fx: 'vampire', item: '🩸', golden,
      });
    } else if (item === 'chain') {
      const tgt = pickTarget(true);
      if (!tgt || tgt.p <= actor.p + 0.03) { triggerItem(actor, 'magnet', t, undefined, depth + 1, golden); return; }
      actor.chainTarget = tgt.dog;
      actor.chainUntil = t + 2500;
      setBoost(actor, t + 1600, 1.72);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: `${gTag}命运锁链！`, tpl: '🔗 {a} 甩出红光命运锁链死死栓住领跑的 {t}，强行拖拉并肩狂奔！',
        badge: '命运绑定', icon: '🔗', fx: 'chain', item: '🔗', golden,
      });
    } else if (item === 'ufo') {
      const tgt = pickTarget(true);
      if (!tgt || others.length < 1) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      const def = defendAttack(actor, tgt, 'UFO 外星绑架', '🛸', t, pushEv, { allowTrait, lockOn: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      const minP = Math.min(...aliveUnfinished().map((x) => x.p));
      pushSimFrame(victim, t);
      victim.p = Math.max(0.03, Math.min(victim.p - 0.12, minP - 0.025));
      victim.stunUntil = Math.max(victim.stunUntil, t + 1100);
      pushSimFrame(victim, t + 220);
      syncBoxIdx(victim);
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}UFO 外星绑架！`, tpl: '🛸 {a} 呼叫外星飞碟吊起头名 {t}，直接空运扔回全场倒数第一身后！',
          badge: '飞碟甩尾', icon: '🛸', fx: 'ufo', item: '🛸', golden,
        });
      }
    } else if (item === 'rewind') {
      const group = aliveUnfinished();
      if (group.length < 2 || rewindUsed) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      rewindUsed = true;
      for (const s of group) {
        pushSimFrame(s, t);
        const backP = Math.max(0.04, samplePos(s.frames, undefined, Math.max(0, t - 2500)));
        s.p = Math.min(s.p, backP);
        pushSimFrame(s, t + 200);
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: group.filter((x) => x.dog !== actor.dog).map((x) => x.dog),
        title: `${gTag}时光倒流！`, tpl: '⏱️ {a} 敲响时光倒流怀表，全场所有选手瞬间回溯到 2.5 秒前的位置！',
        badge: '时光倒流', icon: '⏱️', fx: 'rewind', item: '⏱️', golden,
      });
    } else if (item === 'equalize') {
      const group = aliveUnfinished();
      if (group.length < 2 || equalizeUsed) { triggerItem(actor, 'magnet', t, undefined, depth + 1, golden); return; }
      equalizeUsed = true;
      const avgP = Math.max(0.08, Math.min(0.88, group.reduce((sum, s) => sum + s.p, 0) / group.length));
      for (const s of group) {
        pushSimFrame(s, t);
        s.p = avgP + (rf() - 0.5) * 0.014;
        pushSimFrame(s, t + 200);
        syncBoxIdx(s);
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: group.filter((x) => x.dog !== actor.dog).map((x) => x.dog),
        title: `${gTag}大均贫富！`, tpl: '⚖️ {a} 挥出共产平均尺，强行把全场选手拉齐到同一起跑线肉搏决胜！',
        badge: '全员拉齐', icon: '⚖️', fx: 'equalize', item: '⚖️', golden,
      });
    } else if (item === 'hotpotato') {
      const tgt = pickTarget(true);
      if (!tgt || activePotato) { triggerItem(actor, 'missile', t, undefined, depth + 1, golden); return; }
      const def = defendAttack(actor, tgt, '定时热山芋', '🔥', t, pushEv, { allowTrait });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      activePotato = { holder: victim.dog, from: t, explodeAt: t + 3600, lastPassAt: t };
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}定时热山芋！`, tpl: '🔥 {a} 把一颗 3.6 秒定时炸弹甩到 {t} 头顶！快擦肩甩给别人！',
          badge: '头顶炸弹', icon: '🔥', fx: 'hotpotato', item: '🔥', golden,
        });
      }
    } else if (item === 'doublebox') {
      if (depth >= 1) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      const subPool: ItemId[] = ['rocket', 'shield', 'mirror', 'missile', 'freeze', 'magnet', 'vampire', 'tornado', 'ghost', 'star', 'bolt', 'banana'];
      const i1 = subPool[rnd(subPool.length)];
      let i2 = subPool[rnd(subPool.length)];
      if (i2 === i1) i2 = subPool[(subPool.indexOf(i1) + 1) % subPool.length];
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [],
        title: `${gTag}盲盒双连爆！`, tpl: `🎭 {a} 触发超级盲盒双连，一口气同时爆出 ${ITEM_ICON[i1]} + ${ITEM_ICON[i2]} 连招！`,
        badge: '双连爆发', icon: '🎭', fx: 'boost', item: '🎭', golden,
      });
      triggerItem(actor, i1, t + 100, undefined, depth + 1, false);
      triggerItem(actor, i2, t + 200, undefined, depth + 1, false);
    } else if (item === 'bolt') {
      if (!others.length) return;
      const hit: number[] = [];
      for (const o of others) {
        if (t < o.ghostUntil || t < o.starUntil) continue;
        if (t < o.shieldUntil) { o.shieldUntil = 0; continue; }
        setSlow(o, t + Math.round(2300 * traitDurScale(o.trait)), 0.45);
        hit.push(o.dog);
      }
      if (!hit.length) {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [],
          title: '缩小闪电被挡！', tpl: '🛡️ {a} 释放缩小闪电，结果全被护盾和无敌挡开了！',
          badge: '盾挡闪电', icon: '🛡️', fx: 'shield', item: '⚡', shielded: true,
        });
        return;
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: hit,
        title: `${gTag}缩小闪电！`, tpl: '⚡ {a} 发动缩小闪电，把 {t} 全劈成迷你号慢吞吞爬行！',
        badge: '被劈缩小', icon: '⚡', fx: 'bolt', item: '⚡', golden,
      });
    } else if (item === 'portal') {
      const candidates = others.filter((o) => o.p < 0.94);
      const tgt = forcedTargetDog != null
        ? candidates.find((o) => o.dog === forcedTargetDog) || candidates[0]
        : shuffleInPlace(candidates.slice()).sort((a, b) => Math.abs(b.p - actor.p) - Math.abs(a.p - actor.p))[0];
      if (!tgt) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      const def = defendAttack(actor, tgt, '空间传送门', '🌀', t, pushEv, { allowTrait, allowReflect: false });
      if (def !== 'hit') return;
      pushSimFrame(actor, t); pushSimFrame(tgt, t);
      const tmp = actor.p; actor.p = tgt.p; tgt.p = tmp;
      pushSimFrame(actor, t + 180); pushSimFrame(tgt, t + 180);
      syncBoxIdx(actor); syncBoxIdx(tgt);
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
        title: `${gTag}空间传送门！`, tpl: '🌀 {a} 开启空间传送门，刷一声和 {t} 互换了位置！',
        badge: '位置互换', icon: '🌀', fx: 'swap', item: '🌀', golden,
      });
    } else if (item === 'roulette') {
      const group = aliveUnfinished().filter((o) => o.p < 0.93 && (o.dog === actor.dog || (t >= o.shieldUntil && t >= o.ghostUntil && t >= o.starUntil)));
      if (group.length < 2) { triggerItem(actor, 'portal', t, undefined, depth + 1, golden); return; }
      rouletteUsed = true;
      const ordered = shuffleInPlace(group.slice()).sort((a, b) => b.p - a.p);
      const oldPs = ordered.map((s) => s.p);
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
        title: `${gTag}命运大轮盘！`, tpl: '🎲 {a} 摇响命运大轮盘，和 {t} 全员位置乾坤大挪移！',
        badge: '位置洗牌', icon: '🎲', fx: 'shuffle', item: '🎲', golden,
      });
    } else if (item === 'freeze') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      const def = defendAttack(actor, tgt, '急冻冰块', '🧊', t, pushEv, { allowTrait, edible: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.stunUntil = Math.max(victim.stunUntil, t + Math.round(1950 * traitDurScale(victim.trait)));
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}急冻冰块！`, tpl: '🧊 {a} 扔出急冻冰块，把 {t} 冻成冰雕动弹不得！',
          badge: '冻成冰雕', icon: '🧊', fx: 'freeze', item: '🧊', golden,
        });
      }
    } else if (item === 'magnet') {
      const tgt = pickTarget(true);
      setBoost(actor, t + Math.round(2000 * traitDurScale(actor.trait)), 1.94);
      if (tgt && t >= tgt.shieldUntil && t >= tgt.ghostUntil && t >= tgt.starUntil) {
        setSlow(tgt, t + Math.round(1350 * traitDurScale(tgt.trait)), 0.48);
      }
      pushEv({
        at: t, kind: 'item', actor: actor.dog, targets: tgt ? [tgt.dog] : [],
        title: `${gTag}超级吸铁石！`, tpl: tgt ? '🧲 {a} 掏出超级吸铁石，吸住前方的 {t} 疯狂拉近！' : '🧲 {a} 掏出超级吸铁石，一路磁力喷射狂飙！',
        badge: '磁力反超', icon: '🧲', fx: 'magnet', item: '🧲', golden,
      });
    } else if (item === 'mushroom') {
      const tgt = pickTarget(true);
      if (!tgt) return;
      const def = defendAttack(actor, tgt, '反向毒蘑菇', '🍄', t, pushEv, { allowTrait, edible: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.reverseUntil = Math.max(victim.reverseUntil, t + Math.round(1800 * traitDurScale(victim.trait)));
      if (def === 'hit') {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}反向毒蘑菇！`, tpl: '🍄 {a} 给 {t} 喂了反向毒蘑菇，害它晕头转向往回狂跑！',
          badge: '中毒倒跑', icon: '🍄', fx: 'reverse', item: '🍄', golden,
        });
      }
    } else if (item === 'blackhole') {
      const tgt = pickTarget(false);
      if (!tgt || aliveAll().length <= 1) { triggerItem(actor, 'rocket', t, undefined, depth + 1, golden); return; }
      blackholeUsed = true;
      const def = defendAttack(actor, tgt, '终极黑洞', '🕳️', t, pushEv, { allowTrait, lockOn: true });
      const victim = def === 'reflect' ? actor : def === 'hit' ? tgt : null;
      if (!victim) return;
      victim.eliminated = true;
      pushSimFrame(victim, t);
      if (def === 'reflect') {
        pushEv({
          at: t, kind: 'item', actor: tgt.dog, targets: [actor.dog],
          title: '黑洞被弹反！', tpl: '🪞 {a} 的反射魔镜把终极黑洞弹了回去，{t} 惨被自己的黑洞吸没了！',
          badge: '反吸进洞', icon: '🕳️', fx: 'drop', item: '🕳️', out: true,
        });
      } else {
        pushEv({
          at: t, kind: 'item', actor: actor.dog, targets: [tgt.dog],
          title: `${gTag}终极黑洞！`, tpl: '🕳️ {a} 召唤出终极黑洞，一口把 {t} 吸进异次元彻底没了！',
          badge: '吸入黑洞', icon: '🕳️', fx: 'drop', item: '🕳️', out: true, golden,
        });
      }
    }
  };

  let finalT = 0;
  for (let step = 1; step <= 480; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length) break;

    stepPhysics(states, step, t, DT, weather, activePotato ? activePotato.holder : -1);

    const leadP = Math.max(...active.map((s) => s.p));
    if (!rigEvent && !weatherFired && leadP >= 0.44 && active.length >= 2) {
      weatherFired = true;
      triggerWeatherEvent(weather, states, t, pushEv, allowTrait);
    }

    tickTraitSkills(states, t, pushEv, allowTrait, traps);

    for (const tr of traps) {
      if (tr.hitAt) continue;
      const runner = states.find((s) => s.dog === tr.dog && !s.eliminated && !s.finAt);
      if (!runner) continue;
      if (runner.p >= tr.p - 0.015 && runner.p <= tr.p + 0.03) {
        tr.hitAt = t;
        const owner = states.find((s) => s.dog === tr.owner) || null;
        if (t < runner.bossWaveUntil) {
          tr.broken = true;
          pushEv({
            at: t, kind: 'trait', actor: runner.dog, targets: [],
            title: '霸王踩碎陷阱！', tpl: `🔥 【霸王震波】{a} 仗着重装红焰，一脚把路上的${tr.kind === 'icemine' ? '冰霜地雷' : '香蕉皮'}踩成渣！`,
            badge: '踩碎陷阱', icon: '🔥', fx: 'trait', trait: 'boss',
          });
          continue;
        }
        const what = tr.kind === 'icemine' ? '冰霜地雷' : '香蕉皮陷阱';
        const icon = tr.kind === 'icemine' ? '❄️' : '🍌';
        const def = defendAttack(owner, runner, what, icon, t, pushEv, { allowTrait, edible: true, allowReflect: false });
        if (def !== 'hit') {
          tr.broken = true;
          continue;
        }
        runner.stunUntil = Math.max(runner.stunUntil, t + Math.round((tr.kind === 'icemine' ? 1850 : 1550) * traitDurScale(runner.trait)));
        pushEv({
          at: t, kind: 'item', actor: runner.dog, targets: [runner.dog],
          title: tr.kind === 'icemine' ? '踩中冰霜地雷！' : '一脚踩中香蕉皮！',
          tpl: tr.kind === 'icemine'
            ? '❄️ {a} 一头冲进冰霜地雷阵，咔嚓一声原地冻成大冰坨！'
            : '🍌 {a} 一脚踩上赛道香蕉皮，原地转体三周半打滑！',
          badge: tr.kind === 'icemine' ? '踩雷冰封' : '踩蕉打滑',
          icon, fx: tr.kind === 'icemine' ? 'freeze' : 'stumble', item: icon,
        });
      }
    }

    if (activePotato) {
      const holder = states.find((s) => s.dog === activePotato!.holder);
      if (!holder || holder.eliminated || holder.finAt) {
        bombLog.push({ holder: activePotato.holder, from: activePotato.from, to: t, explodeAt: activePotato.explodeAt, exploded: false, kind: 'item' });
        activePotato = null;
      } else if (t >= activePotato.explodeAt) {
        bombLog.push({ holder: holder.dog, from: activePotato.from, to: t, explodeAt: activePotato.explodeAt, exploded: true, kind: 'item' });
        activePotato = null;
        const def = defendAttack(null, holder, '定时热山芋爆炸', '🔥', t, pushEv, { allowTrait, allowReflect: false });
        if (def === 'hit') {
          holder.p = Math.max(0.04, holder.p - 0.13);
          holder.stunUntil = Math.max(holder.stunUntil, t + 1650);
          pushSimFrame(holder, t);
          pushEv({
            at: t, kind: 'item', actor: holder.dog, targets: [holder.dog],
            title: '热山芋爆炸！', tpl: '💥 倒计时归零！定时热山芋在 {a} 头顶轰然炸裂，炸飞倒退一大截！',
            badge: '热芋炸飞', icon: '💣', fx: 'bomb', item: '🔥',
          });
        }
      } else if (t - activePotato.lastPassAt >= 550) {
        const touch = active.find((o) => o.dog !== holder.dog && Math.abs(o.p - holder.p) <= 0.028);
        if (touch) {
          bombLog.push({ holder: holder.dog, from: activePotato.from, to: t, explodeAt: activePotato.explodeAt, exploded: false, kind: 'item' });
          activePotato = { holder: touch.dog, from: t, explodeAt: activePotato.explodeAt, lastPassAt: t };
          pushEv({
            at: t, kind: 'item', actor: holder.dog, targets: [touch.dog],
            title: '极限甩锅！', tpl: '🔥 {a} 擦肩一巴掌把冒烟热山芋甩给了 {t}！倒计时还在走！',
            badge: '接过热芋', icon: '🔥', fx: 'hotpotato', item: '🔥',
          });
        }
      }
    }

    const hitters = states.filter((s) => !s.eliminated && !s.finAt && s.nextBox < ITEM_BOX_POS.length && s.p >= ITEM_BOX_POS[s.nextBox]);
    shuffleInPlace(hitters);
    for (const s of hitters) {
      const bi = s.nextBox++;
      const box = boxes.find((b) => b.dog === s.dog && b.p === ITEM_BOX_POS[bi]);
      if (rigEvent && !rigConsumed && (rigEvent.actor == null || rigEvent.actor === s.dog)) {
        rigConsumed = true;
        const itemId = (rigEvent.item as ItemId) || 'rocket';
        if (box) { box.at = t; box.item = ITEM_ICON[itemId] || '🎁'; }
        triggerItem(s, itemId, t, rigEvent.target, 0, !!box?.golden);
        lastMajorAt = t;
        continue;
      }
      let isGolden = !!box?.golden;
      if (!rigEvent && !isGolden && s.trait === 'lucky' && !s.skillUsed && bi >= 1 && rf() < 0.28) {
        s.skillUsed = true;
        isGolden = true;
        if (box) box.golden = true;
        pushEv({
          at: t, kind: 'trait', actor: s.dog, targets: [],
          title: '特性·欧皇金箱！', tpl: '🍀 【欧皇附体】{a} 摸箱闪出刺眼金光，普通问号箱直接暴击升级为💎超级黄金盲盒！',
          badge: '欧皇金箱', icon: '🍀', fx: 'trait', trait: 'lucky', golden: true,
        });
      }
      const gap = weather === 'neon' ? 500 : (bi >= ITEM_BOX_POS.length - 1 ? 550 : 750);
      if (events.length < 18 && t - lastMajorAt >= gap) {
        const itemId = pickWeightedItem(rankOf(s), aliveAll().length, t, s.p, s.trait, isGolden);
        if (box) { box.at = t; box.item = ITEM_ICON[itemId]; }
        triggerItem(s, itemId, t, undefined, 0, isGolden);
        lastMajorAt = t;
      } else {
        setBoost(s, t + Math.round(950 * traitDurScale(s.trait)), 1.68);
        if (box) { box.at = t; box.item = '✨'; }
      }
    }

    if (aliveUnfinished().length === 0) break;
  }

  if (activePotato) {
    bombLog.push({ holder: activePotato.holder, from: activePotato.from, to: finalT, explodeAt: activePotato.explodeAt, exploded: false, kind: 'item' });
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
  return {
    order, plan, tracks, boxes, events, endMs, voided: false, swept, weather,
    ...(traps.length ? { traps } : {}),
    ...(bombLog.length ? { bombLog } : {}),
  };
}

type ClassicAct = {
  atP: number;
  mode: 'mid' | 'group' | 'finale' | 'vanish' | 'ko' | 'sweep' | 'void';
  forcedKind?: ClassicKind;
  actor?: number;
  target?: number;
};

/**
 * 经典赛多幕物理导演引擎（大幅扩容版）：
 * 6 大随机赛场天气 + 起步抢位 + 天气奇观 + 中盘群戏（抱腿拖下水/绝境反杀/观众扔骨头/障碍跨栏）
 * + 私宠专属主动/被动特性觉醒 + 终局死斗冲刺！严格对称公平。
 */
function runClassicSim(
  dogs: number[],
  acts: ClassicAct[],
  owners?: RaceOwners,
  opts: { weather?: RaceWeatherId; enableExtras?: boolean } = {},
): PlanResult {
  const DT = 100;
  const weather = opts.weather ?? 'sunny';
  const enableExtras = opts.enableExtras === true;
  const states: SimDog[] = dogs.map((d) => makeSimDog(d, 0.0046 + rf() * 0.0005, owners));
  const byDog = new Map<number, SimDog>(states.map((s) => [s.dog, s]));
  const fired = new Set<number>();
  const usedPairs = new Set<string>();
  const events: RaceEvent[] = [];
  let voidedAt: number | null = null;
  let lastEvAt = -9999;
  let weatherFired = false;

  const pushEv: PushEvFn = (ev) => {
    events.push({ ...ev, text: fillTpl(ev.tpl, ev.actor, ev.targets, owners) });
  };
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
      setBoost(actor, t + Math.round(2100 * traitDurScale(actor.trait)), 1.94);
      const info = dogDrama(actor.dog, 'boost', [], owners);
      events.push({ at: t, kind: 'boost', actor: actor.dog, targets: [], ...info });
      usedPairs.add(`${actor.dog}:boost`);
      return true;
    }
    if (kind === 'stumble') {
      if (enableExtras) {
        const def = defendAttack(null, actor, '意外绊倒', '💫', t, pushEv, { allowTrait: true, edible: true, allowReflect: false });
        if (def !== 'hit') return true;
      }
      actor.stunUntil = Math.max(actor.stunUntil, t + Math.round(1650 * traitDurScale(actor.trait)));
      const info = dogDrama(actor.dog, 'stumble', [], owners);
      events.push({ at: t, kind: 'stumble', actor: actor.dog, targets: [], ...info });
      usedPairs.add(`${actor.dog}:stumble`);
      return true;
    }
    if (kind === 'clash' && tgt && !tgt.eliminated && !tgt.finAt && tgt.dog !== actor.dog) {
      const def = enableExtras
        ? defendAttack(actor, tgt, '贴身暗算', '💥', t, pushEv, { allowTrait: true, allowReflect: false })
        : 'hit';
      if (def === 'hit') {
        tgt.stunUntil = Math.max(tgt.stunUntil, t + Math.round(1600 * traitDurScale(tgt.trait)));
      }
      setBoost(actor, t + Math.round(1250 * traitDurScale(actor.trait)), 1.85);
      const info = dogDrama(actor.dog, 'clash', [tgt.dog], owners);
      events.push({ at: t, kind: 'clash', actor: actor.dog, targets: [tgt.dog], ...info });
      usedPairs.add(`${actor.dog}:clash`);
      return true;
    }
    if (kind === 'reverse') {
      if (enableExtras) {
        const def = defendAttack(null, actor, '迷糊倒跑', '↩️', t, pushEv, { allowTrait: true, allowReflect: false });
        if (def !== 'hit') return true;
      }
      actor.reverseUntil = Math.max(actor.reverseUntil, t + Math.round(1600 * traitDurScale(actor.trait)));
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
      actor.stunUntil = 0; actor.reverseUntil = 0; actor.slowUntil = 0;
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

  /** 经典赛全新多人连环群戏：抱腿拖下水 / 绝境反杀弹射 / 观众扔大肉骨头 / 半路杀出跨栏。 */
  const applyGroupChaos = (cur: SimDog[], t: number): boolean => {
    if (cur.length < 2) return false;
    const roll = rf();
    if (cur.length >= 3 && roll < 0.32) {
      const lead = cur[0], second = cur[1], darkHorse = cur[cur.length - 1];
      lead.stunUntil = Math.max(lead.stunUntil, t + 1350);
      second.stunUntil = Math.max(second.stunUntil, t + 1250);
      setBoost(darkHorse, t + 1950, 1.98);
      pushEv({
        at: t, kind: 'clash', actor: second.dog, targets: [lead.dog, darkHorse.dog],
        title: '抱腿拖下水！',
        tpl: '🤝 {a} 眼看追不上死死抱住头名大腿滚成一团，后排选手渔翁得利笑纳大礼反超！',
        badge: '抱腿混战', icon: '💫', fx: 'stumble',
      });
      return true;
    }
    if (roll < 0.62) {
      const tail = cur[cur.length - 1], lead = cur[0];
      setBoost(tail, t + 2100, 2.08);
      setSlow(lead, t + 1200, 0.62);
      pushEv({
        at: t, kind: 'boost', actor: tail.dog, targets: [lead.dog],
        title: '绝境反杀弹射！',
        tpl: '🔥 {a} 绝境爆发蹬墙弹射起飞，瞬间狂追领跑的 {t} 掀起绝地反杀！',
        badge: '绝境反杀', icon: '🔥', fx: 'boost',
      });
      return true;
    }
    if (roll < 0.84) {
      const lucky = cur[rnd(cur.length)];
      const others = cur.filter((x) => x.dog !== lucky.dog);
      const distracted = others[rnd(others.length)];
      setBoost(lucky, t + 1700, 1.88);
      if (distracted) distracted.reverseUntil = Math.max(distracted.reverseUntil, t + 1150);
      pushEv({
        at: t, kind: 'clash', actor: lucky.dog, targets: distracted ? [distracted.dog] : [],
        title: '观众扔大肉骨头！',
        tpl: '🦴 观众席突然扔进一根特大烤骨头！{t} 嘴馋掉头去抢，{a} 趁机一路狂飙！',
        badge: '场外骚乱', icon: '🦴', fx: 'reverse',
      });
      return true;
    }
    const lead = cur[0], chaser = cur[cur.length - 1];
    lead.p = Math.max(0.04, lead.p - 0.055);
    lead.stunUntil = Math.max(lead.stunUntil, t + 1100);
    pushSimFrame(lead, t);
    setBoost(chaser, t + 1500, 1.82);
    pushEv({
      at: t, kind: 'stumble', actor: lead.dog, targets: [chaser.dog],
      title: '半路杀出跨栏！',
      tpl: '🚧 赛道突然升起跨栏障碍，领跑的 {a} 急刹撞栏，后方 {t} 凌空飞跃顺势反超！',
      badge: '撞上障碍', icon: '🚧', fx: 'stumble',
    });
    return true;
  };

  let finalT = 0;
  for (let step = 1; step <= 440; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length || voidedAt != null) break;

    stepPhysics(states, step, t, DT, weather);

    const ranked = rankedActive();
    if (!ranked.length) break;
    const leadP = ranked[0].p;

    if (enableExtras && !weatherFired && leadP >= 0.34 && ranked.length >= 2) {
      weatherFired = true;
      triggerWeatherEvent(weather, states, t, pushEv, true);
      lastEvAt = t;
    }
    if (enableExtras) {
      tickTraitSkills(states, t, pushEv, true);
    }

    for (let i = 0; i < acts.length; i++) {
      if (fired.has(i) || voidedAt != null) continue;
      const act = acts[i];
      if (leadP < act.atP) continue;
      if (act.actor == null && lastEvAt > 0 && t - lastEvAt < 1300) continue;

      const cur = rankedActive();
      if (!cur.length) break;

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
      if (act.mode === 'group') {
        if (applyGroupChaos(cur, t)) lastEvAt = t;
        continue;
      }

      if (cur.length < 2) continue;
      const isFinale = act.mode === 'finale';
      const midPool: [ClassicKind, number][] = isFinale
        ? [['boost', 28], ['stumble', 20], ['swap', 24], ['clash', 16], ['reverse', 12]]
        : act.atP < 0.30
          ? [['boost', 30], ['stumble', 24], ['clash', 28], ['reverse', 18]]
          : [['swap', 26], ['reverse', 22], ['clash', 22], ['boost', 18], ['stumble', 12]];
      const kind = midPool[weighted(midPool.map((x) => x[1]))][0];

      const half = Math.max(1, Math.ceil(cur.length / 2));
      const front = cur.slice(0, half);
      const back = cur.slice(cur.length - half);

      let actor: SimDog;
      let tgt: SimDog | undefined;
      if (kind === 'boost') {
        actor = pickActorFrom(rf() < 0.80 ? back : cur, kind);
      } else if (kind === 'stumble' || kind === 'reverse') {
        actor = pickActorFrom(rf() < 0.78 ? front : cur, kind);
      } else if (kind === 'swap') {
        const swapBack = cur.slice(1);
        actor = pickActorFrom(swapBack.length ? swapBack : cur, kind);
        tgt = cur[0].dog !== actor.dog ? cur[0] : cur[cur.length - 1];
      } else {
        if (rf() < 0.72) {
          actor = pickActorFrom(cur.slice(1), 'clash');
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
    return { order: [], plan, tracks, boxes: [], events, endMs, voided: true, swept: false, weather };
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
  return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept, weather };
}

/* —— 新模式 1：☠️ 绝命大逃杀（血红死神线末位处决 / 2人岩浆墙追猎，吃鸡冠军独吞 100% 奖池） —— */
function runRoyaleRace(dogs: number[], rigEvent?: RigEvent, owners?: RaceOwners): PlanResult {
  const DT = 100;
  const weather = pickWeather(rigEvent);
  const states: SimDog[] = dogs.map((d) => makeSimDog(d, 0.0044 + rf() * 0.0005, owners));
  const events: RaceEvent[] = [];
  const pushEv: PushEvFn = (ev) => {
    events.push({ ...ev, text: fillTpl(ev.tpl, ev.actor, ev.targets, owners) });
  };

  const gatePs = dogs.length === 3 ? [0.50] : dogs.length === 4 ? [0.36, 0.68] : dogs.length >= 5 ? [0.28, 0.54, 0.76] : [];
  const gates: RaceKillGate[] = gatePs.map((p) => ({ p, warnAt: 0, at: 0, victim: -1 }));
  const isLavaDuel = dogs.length === 2;
  const lavaFrames: [number, number][] = isLavaDuel ? [[0, 0]] : [];
  let lavaP = 0;

  let weatherFired = false;
  let lastDramaAt = -9999;
  const dramaPoints = [0.20, 0.44, 0.64, 0.84];
  const dramaDone = new Set<number>();
  const aliveUnfinished = () => states.filter((s) => !s.eliminated && !s.finAt);

  let finalT = 0;
  for (let step = 1; step <= 460; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length) break;

    stepPhysics(states, step, t, DT, weather, -1, true);
    tickTraitSkills(states, t, pushEv, true);

    const ranked = shuffleInPlace(aliveUnfinished()).sort((a, b) => b.p - a.p);
    if (!ranked.length) break;
    const leadP = ranked[0].p;

    if (!weatherFired && leadP >= 0.38 && ranked.length >= 2) {
      weatherFired = true;
      triggerWeatherEvent(weather, states, t, pushEv, true);
      lastDramaAt = t;
    }

    for (const g of gates) {
      if (g.victim >= 0) continue;
      if (ranked.length <= 2) continue;
      const secondLast = ranked[ranked.length - 2];
      if (!g.warnAt && secondLast.p >= g.p - 0.08) {
        g.warnAt = t;
        const danger = ranked[ranked.length - 1];
        pushEv({
          at: t, kind: 'royale', actor: danger.dog, targets: [danger.dog],
          title: `死神线 ${Math.round(g.p * 100)}% 警报！`,
          tpl: '⚠️ 【大逃杀警报】血红死神线即将落下！垫底的 {a} 危在旦夕拼命狂追！',
          badge: '垫底危急', icon: '🚨', fx: 'bolt',
        });
      }
      if (secondLast.p >= g.p || leadP >= g.p + 0.14) {
        const victim = ranked[ranked.length - 1];
        g.at = t;
        g.victim = victim.dog;
        victim.eliminated = true;
        pushSimFrame(victim, t);
        const remain = aliveUnfinished().length;
        pushEv({
          at: t, kind: 'royale', actor: victim.dog, targets: [victim.dog],
          title: `死神收割 · 剩 ${remain} 人！`,
          tpl: `☠️ 【末位处决】${Math.round(g.p * 100)}% 血红死神线轰然劈下！垫底的 {a} 当场被死神激光蒸发淘汰！`,
          badge: '末位处决', icon: '☠️', fx: 'eaten', out: true,
        });
        lastDramaAt = t;
      }
    }

    if (isLavaDuel && ranked.length >= 2) {
      if (t >= 2000) {
        const vLava = 0.0038 + (t / 1000) * 0.00012;
        lavaP = Math.min(0.95, Math.max(lavaP + vLava, ranked[ranked.length - 1].p - 0.16));
      }
      if (step % 3 === 0) lavaFrames.push([t, Number(lavaP.toFixed(4))]);
      const tail = ranked[ranked.length - 1];
      if (t >= 4500 && tail.p <= lavaP + 0.005) {
        tail.eliminated = true;
        pushSimFrame(tail, t);
        const winner = ranked[0];
        winner.frenzy = true;
        pushEv({
          at: t, kind: 'royale', actor: tail.dog, targets: [tail.dog],
          title: '岩浆吞噬淘汰！',
          tpl: '🌋 【死神岩浆】滚烫岩浆激光墙瞬间追上，{a} 被吞噬蒸发！幸存者直接吃鸡！',
          badge: '岩浆吞没', icon: '🌋', fx: 'eaten', out: true,
        });
        break;
      }
    }

    for (let di = 0; di < dramaPoints.length; di++) {
      if (dramaDone.has(di) || leadP < dramaPoints[di] || t - lastDramaAt < 1500) continue;
      dramaDone.add(di);
      if (ranked.length < 2) continue;
      const tail = ranked[ranked.length - 1], lead = ranked[0];
      const r = rf();
      if (r < 0.38) {
        setBoost(tail, t + 1950, 2.02);
        pushEv({
          at: t, kind: 'boost', actor: tail.dog, targets: [],
          title: '求生欲爆棚！', tpl: '🔥 {a} 眼看要垫底，求生欲彻底爆发疯狗般狂飙超车！',
          badge: '求生冲刺', icon: '🔥', fx: 'boost',
        });
      } else if (r < 0.68) {
        const attacker = ranked[ranked.length - 1], tgt = ranked[Math.max(0, ranked.length - 2)];
        const def = defendAttack(attacker, tgt, '拼命拉扯', '💥', t, pushEv, { allowTrait: true, allowReflect: false });
        if (def === 'hit') tgt.stunUntil = Math.max(tgt.stunUntil, t + 1250);
        setBoost(attacker, t + 1250, 1.72);
        pushEv({
          at: t, kind: 'clash', actor: attacker.dog, targets: [tgt.dog],
          title: '生死拉扯！', tpl: '💥 为了躲开死神线，{a} 拼命扯住 {t} 的尾巴趁机反超！',
          badge: '生死拉扯', icon: '💥', fx: 'stumble',
        });
      } else {
        pushSimFrame(tail, t); pushSimFrame(lead, t);
        const tmp = tail.p; tail.p = lead.p; lead.p = tmp;
        pushSimFrame(tail, t + 180); pushSimFrame(lead, t + 180);
        pushEv({
          at: t, kind: 'swap', actor: tail.dog, targets: [lead.dog],
          title: '生死乾坤换位！', tpl: '🌀 {a} 绝境触发换位奇迹，瞬间和头名 {t} 互换生死位置！',
          badge: '生死换位', icon: '🌀', fx: 'swap',
        });
      }
      lastDramaAt = t;
    }

    if (aliveUnfinished().length === 0) break;
  }

  if (isLavaDuel) lavaFrames.push([finalT, Number(lavaP.toFixed(4))]);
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
  return {
    order, plan, tracks, boxes: [], events, endMs, voided: false, swept, weather,
    ...(gates.length ? { gates } : {}),
    ...(lavaFrames.length ? { lava: lavaFrames } : {}),
  };
}

/* —— 新模式 2：💣 炸弹传花赛（头顶读秒死神炸弹 · 狂暴加速追人 · 擦肩极限甩锅 · 归零炸飞！） —— */
function runBombRace(dogs: number[], rigEvent?: RigEvent, owners?: RaceOwners): PlanResult {
  const DT = 100;
  const weather = pickWeather(rigEvent);
  const states: SimDog[] = dogs.map((d) => makeSimDog(d, 0.0042 + rf() * 0.0005, owners));
  const events: RaceEvent[] = [];
  const bombLog: RaceBombSpan[] = [];
  const pushEv: PushEvFn = (ev) => {
    events.push({ ...ev, text: fillTpl(ev.tpl, ev.actor, ev.targets, owners) });
  };

  let curBomb: { holder: number; from: number; explodeAt: number; lastPassAt: number } | null = null;
  let nextSpawnAt = 1800;
  let roundNo = 0;
  let weatherFired = false;
  const isDuel = dogs.length === 2;
  const aliveUnfinished = () => states.filter((s) => !s.eliminated && !s.finAt);

  let finalT = 0;
  for (let step = 1; step <= 480; step++) {
    const t = step * DT;
    finalT = t;
    const active = aliveUnfinished();
    if (!active.length) break;

    const leadP = Math.max(...active.map((s) => s.p));
    if (!curBomb && t >= nextSpawnAt && active.length >= 2 && leadP < 0.85) {
      roundNo++;
      const pick = active[rnd(active.length)];
      const fuse = 4200 + rnd(1300);
      curBomb = { holder: pick.dog, from: t, explodeAt: t + fuse, lastPassAt: t };
      pushEv({
        at: t, kind: 'bomb', actor: pick.dog, targets: [pick.dog],
        title: `第 ${roundNo} 颗死神炸弹！`,
        tpl: `💣 【炸弹降临】一颗 ${(fuse / 1000).toFixed(1)} 秒定时死神炸弹扣在 {a} 头顶！快疯跑擦肩甩给别人！`,
        badge: '持有炸弹', icon: '💣', fx: 'hotpotato',
      });
    }

    stepPhysics(states, step, t, DT, weather, curBomb ? curBomb.holder : -1);
    tickTraitSkills(states, t, pushEv, true);

    if (!weatherFired && leadP >= 0.42 && active.length >= 2) {
      weatherFired = true;
      triggerWeatherEvent(weather, states, t, pushEv, true);
    }

    if (curBomb) {
      const holder = states.find((s) => s.dog === curBomb!.holder);
      if (!holder || holder.eliminated || holder.finAt) {
        bombLog.push({ holder: curBomb.holder, from: curBomb.from, to: t, explodeAt: curBomb.explodeAt, exploded: false, kind: 'mode' });
        curBomb = null;
        nextSpawnAt = t + 1200;
      } else if (t >= curBomb.explodeAt) {
        bombLog.push({ holder: holder.dog, from: curBomb.from, to: t, explodeAt: curBomb.explodeAt, exploded: true, kind: 'mode' });
        curBomb = null;
        nextSpawnAt = t + 1500;
        if (isDuel) {
          holder.p = Math.max(0.03, holder.p - 0.18);
          holder.stunUntil = Math.max(holder.stunUntil, t + 1350);
          pushSimFrame(holder, t);
          pushEv({
            at: t, kind: 'bomb', actor: holder.dog, targets: [holder.dog],
            title: 'BOOM · 炸飞倒退！',
            tpl: '💥 倒计时归零！死神炸弹在 {a} 头顶轰然炸裂，炸飞倒退一大截！',
            badge: '炸飞倒退', icon: '💣', fx: 'bomb',
          });
        } else {
          holder.eliminated = true;
          pushSimFrame(holder, t);
          const left = aliveUnfinished();
          if (left.length === 1) left[0].frenzy = true;
          pushEv({
            at: t, kind: 'bomb', actor: holder.dog, targets: [holder.dog],
            title: left.length === 1 ? 'BOOM · 唯一幸存吃鸡！' : `BOOM · 淘汰剩 ${left.length} 人！`,
            tpl: '💥 倒计时归零！死神炸弹轰然炸响，把来不及甩锅的 {a} 直接炸上太空淘汰了！',
            badge: '炸飞上天', icon: '💣', fx: 'fly', out: true,
          });
        }
      } else if (t - curBomb.lastPassAt >= 550) {
        const candidates = aliveUnfinished().filter((o) => o.dog !== holder.dog && Math.abs(o.p - holder.p) <= 0.028);
        if (candidates.length) {
          const touch = candidates[rnd(candidates.length)];
          bombLog.push({ holder: holder.dog, from: curBomb.from, to: t, explodeAt: curBomb.explodeAt, exploded: false, kind: 'mode' });
          const leftSec = Math.max(0.1, (curBomb.explodeAt - t) / 1000).toFixed(1);
          curBomb = { holder: touch.dog, from: t, explodeAt: curBomb.explodeAt, lastPassAt: t };
          pushEv({
            at: t, kind: 'bomb', actor: holder.dog, targets: [touch.dog],
            title: `甩锅成功 · 剩 ${leftSec}s！`,
            tpl: `💣 {a} 擦肩一记绝命甩锅把炸弹糊给 {t}！还剩 ${leftSec} 秒就要炸了！`,
            badge: '接锅狂奔', icon: '💣', fx: 'hotpotato',
          });
        }
      }
    }

    if (aliveUnfinished().length === 0) break;
  }

  if (curBomb) {
    bombLog.push({ holder: curBomb.holder, from: curBomb.from, to: finalT, explodeAt: curBomb.explodeAt, exploded: false, kind: 'mode' });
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
  return {
    order, plan, tracks, boxes: [], events, endMs, voided: false, swept, weather,
    ...(bombLog.length ? { bombLog } : {}),
  };
}

/**
 * 每条狗的分段用时（累计毫秒）、自由折线轨迹、道具箱、天气奇观与随机意外事件。
 * 所有参赛动物与全部 6 大私宠性格在任意模式下的长期数学期望均严格均等。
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
  if (ruleset === 'royale' && dogs.length >= 2) {
    return runRoyaleRace(dogs, rigEvent, owners);
  }
  if (ruleset === 'bomb' && dogs.length >= 2) {
    return runBombRace(dogs, rigEvent, owners);
  }

  const pickOne = <T,>(arr: T[]) => arr[rnd(arr.length)];
  const pickOther = (actor: number, preferred?: number) => {
    const others = dogs.filter((d) => d !== actor);
    if (!others.length) return actor;
    return preferred != null && others.includes(preferred) ? preferred : pickOne(others);
  };
  const resolveActor = (preferred?: number) => (preferred != null && dogs.includes(preferred) ? preferred : pickOne(dogs));

  if (rigEvent && dogs.length >= 2) {
    const w = pickWeather(rigEvent);
    if (rigEvent.kind === 'none') {
      return runClassicSim(dogs, [], owners, { weather: w, enableExtras: false });
    }
    const actor = resolveActor(rigEvent.actor);
    if (rigEvent.kind === 'void') {
      return runClassicSim(dogs, [{ atP: 0.50, mode: 'void', forcedKind: 'void', actor }], owners, { weather: w, enableExtras: false });
    }
    if (rigEvent.kind === 'sweep') {
      return runClassicSim(dogs, [{ atP: 0.46, mode: 'sweep', forcedKind: 'sweep', actor }], owners, { weather: w, enableExtras: false });
    }
    if (rigEvent.kind === 'ko' && dogs.length < 3) {
      return runClassicSim(dogs, [{ atP: 0.46, mode: 'sweep', forcedKind: 'sweep', actor }], owners, { weather: w, enableExtras: false });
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
      }], owners, { weather: w, enableExtras: false });
    }
  }

  if (!rigOrder && dogs.length >= 2) {
    const r = rf();
    const isMulti = dogs.length >= 3;
    const weather = pickWeather();
    if (r < 0.035) {
      return runClassicSim(dogs, [], owners, { weather, enableExtras: false });
    }
    const acts: ClassicAct[] = [];
    acts.push({ atP: 0.14 + rf() * 0.08, mode: 'mid' });
    acts.push({ atP: 0.38 + rf() * 0.10, mode: rf() < 0.65 ? 'group' : 'mid' });

    if (isMulti) {
      if (r < 0.48) {
        acts.push({ atP: 0.58 + rf() * 0.09, mode: 'mid' });
        acts.push({ atP: 0.74 + rf() * 0.06, mode: rf() < 0.55 ? 'group' : 'mid' });
        if (rf() < 0.85) acts.push({ atP: 0.85 + rf() * 0.05, mode: 'finale' });
      } else if (r < 0.64) {
        acts.push({ atP: 0.58 + rf() * 0.10, mode: 'vanish' });
        if (rf() < 0.82) acts.push({ atP: 0.82 + rf() * 0.06, mode: 'finale' });
      } else if (r < 0.80) {
        acts.push({ atP: 0.58 + rf() * 0.10, mode: 'ko' });
        if (rf() < 0.82) acts.push({ atP: 0.82 + rf() * 0.06, mode: 'finale' });
      } else if (r < 0.94) {
        acts.push({ atP: 0.64 + rf() * 0.10, mode: 'sweep' });
      } else {
        acts.push({ atP: 0.68 + rf() * 0.10, mode: 'void' });
      }
    } else {
      if (r < 0.54) {
        acts.push({ atP: 0.60 + rf() * 0.09, mode: 'mid' });
        if (rf() < 0.82) acts.push({ atP: 0.82 + rf() * 0.06, mode: 'finale' });
      } else if (r < 0.70) {
        acts.push({ atP: 0.62 + rf() * 0.12, mode: 'vanish' });
      } else if (r < 0.94) {
        acts.push({ atP: 0.65 + rf() * 0.10, mode: 'sweep' });
      } else {
        acts.push({ atP: 0.68 + rf() * 0.10, mode: 'void' });
      }
    }
    return runClassicSim(dogs, acts, owners, { weather, enableExtras: true });
  }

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
    return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept: false, weather: 'sunny' };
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
  return { order, plan, tracks, boxes: [], events, endMs, voided: false, swept: false, weather: 'sunny' };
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
  const ruleset: RaceRuleset = isRaceRuleset(r.ruleset) ? r.ruleset : 'classic';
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
  const { order, plan, tracks, boxes, events, endMs, voided, swept, weather, traps, gates, lava, bombLog } = runPlan(
    S.map((s) => s.dog),
    rigOrder?.map((uid) => S.find((s) => s.user_id === uid)?.dog ?? -1).filter((d) => d >= 0),
    rigEvent,
    ruleset,
    owners,
  );
  const start = Date.now() + RACE_LEAD, end = start + endMs;
  const winner = voided ? -1 : (order[0] ?? -1);
  const trackPayload: TrackPayload = {
    tracks,
    weather,
    ...(boxes.length ? { boxes } : {}),
    ...(traps?.length ? { traps } : {}),
    ...(gates?.length ? { gates } : {}),
    ...(lava?.length ? { lava } : {}),
    ...(bombLog?.length ? { bombLog } : {}),
  };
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
  // 大逃杀采用吃鸡独吞规则（冠军独拿 100% 奖池）；其他模式按幸存人数动态分奖
  const prize = ruleset === 'royale'
    ? (aliveDogs.length > 0 ? [pot] : [])
    : prizeSplitForSurvivors(pot, S.length, aliveDogs.length);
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
    if (ruleset === 'royale' && aliveRank === 0) log(s.user_id, '大逃杀吃鸡独吞', win);
    else if (swept && aliveRank === 0) log(s.user_id, `赛狗独吞（${sweepTitle}）`, win);
    else log(s.user_id, `赛狗第 ${aliveRank + 1} 名`, win);
    aliveRank++;
  });
  return true;
}
export function raceCreate(u: FunUser, b: any, src: 'web' | 'dc' = 'web') {
  const size = Number(b?.size), mode = b?.mode, fee = b?.fee;
  const ruleset: RaceRuleset = b?.ruleset == null ? 'classic' : isRaceRuleset(b.ruleset) ? b.ruleset : (() => { throw bad('fun_bad_mode', '玩法不对'); })();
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
  const ruleset: RaceRuleset = isRaceRuleset(r.ruleset) ? r.ruleset : 'classic';
  const order: number[] | null = r.state === 'run' && r.order_json ? JSON.parse(r.order_json) : null;
  const events: RaceEvent[] = r.state === 'run' && r.events_json ? JSON.parse(r.events_json) : [];
  const tp: TrackPayload | null = r.state === 'run' && r.tracks_json ? JSON.parse(r.tracks_json) : null;
  const weather: RaceWeatherId | undefined = tp?.weather && isRaceWeather(tp.weather) ? tp.weather : undefined;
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
    ? raceStats(tp?.tracks, plan, order, events, Number(r.end_at) - Number(r.start_at), weather)
    : null;
  return {
    id: r.id, creator, size: r.size, mode: r.mode, ruleset, fee: r.fee, pot: r.fee * S.length, phase, createdAt: r.created_at, startAt: r.start_at, endAt: r.end_at,
    order, plan,
    tracks: tp?.tracks || null,
    boxes: tp?.boxes || [],
    weather: weather || null,
    traps: tp?.traps || [],
    gates: tp?.gates || [],
    lava: tp?.lava || [],
    bombLog: tp?.bombLog || [],
    events, voided, swept, stats,
    prizes: ruleset === 'royale'
      ? [r.fee * Math.max(S.length, RACE_SIZES[0])]
      : prizeSplit(r.fee * Math.max(S.length, RACE_SIZES[0]), Math.max(S.length, RACE_SIZES[0])),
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
      cfg: { DAILY, VIP_RATE, G4A_ON, G4A_RATE, G4A_CAP, G4A_STEPS, LOAN_STEP, LOAN_MAX, LOAN_HEAVY, LOAN_RATE, LOAN_DUE, SYM, SLOT_BETS, TICKET, TICKETS, LOT_MULTS, SECOND_PRIZE, SEED, SP_BACK, DOGS, FEES, RACE_SIZES, PRIZES, RACE_CP, PET_MAX, PET_TRAITS, RACE_RULESETS, RACE_WEATHERS },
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
