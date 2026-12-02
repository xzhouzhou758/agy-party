// 真人赛狗 · Discord 版：/赛狗 开房或拉出等人的房，频道里一条「房间消息」带 加入 / 选狗 / 准备 / 退出 按钮，
// 发车时机器人在频道里另发一条「比赛消息」放倒数、文字跑道、名次和奖金；房间消息改成「已发车」+ 跳转链接，
// 跑完补一行冠军。发不出新消息时退回到在房间消息里放。房间和钱包与网页共用（都走 fun.ts）。
// 交互走 bot.ts 的 /discord/interactions（HTTP 回调，没有网关）；之后的编辑用 Bot Token 改消息，
// 同一频道两次编辑至少隔 EDIT_GAP，每条消息只发最新一帧，429 按 retry_after 等。
import { readFileSync } from 'node:fs';
import { db, one, all, run, getSetting } from './db.ts';
import * as site from './site.ts';
import * as fun from './fun.ts';
import { renderRaceMedia, getCachedGif, type MediaFile } from './racerender.ts';

const DAPI = 'https://discord.com/api/v10';
export const FRAME = 1400;      // 动画每帧间隔（20s 赛程约刷 14~15 帧，仍高于 EDIT_GAP 不撞限频）
export const EDIT_GAP = 1100;   // 同一频道两次编辑最少间隔（Discord 约 5 次 / 5 秒）
export const GLOBAL_GAP = 500;  // 所有频道合计：两次发 / 改消息最少间隔
/** 网页开的房除了机器人频道还发到这里（设置项 bot_race_channel，空 = 不额外推送）。可通过环境变量 DEFAULT_RACE_CHANNEL 预设。 */
export const DEFAULT_RACE_CHANNEL = (process.env.DEFAULT_RACE_CHANNEL || '').trim();
export const raceChannel = () => (getSetting('bot_race_channel') ?? DEFAULT_RACE_CHANNEL).trim();
export const LANE = 24;         // 跑道格数（加长以清晰呈现倒跑、拉扯与超车）
const TOKEN_TTL = 14 * 60e3;    // 交互令牌 15 分钟过期，留 1 分钟余量
const MEDAL = ['🥇', '🥈', '🥉'];
const MODE: Record<string, string> = { full: '人齐就跑', ready: '全员准备' };
const RULESET: Record<string, string> = {
  classic: '经典赛',
  item: '🎁 道具赛',
  royale: '☠️ 大逃杀',
  bomb: '💣 炸弹传花',
};
const RULESET_ICON: Record<string, string> = {
  classic: '🐶',
  item: '🎁',
  royale: '☠️',
  bomb: '💣',
};
const rulesetTag = (rs?: string) => (rs && rs !== 'classic' && RULESET[rs] ? ` · ${RULESET[rs]}` : '');
const rulesetIcon = (rs?: string) => (rs && RULESET_ICON[rs]) || '🐶';
const weatherTag = (w?: string | null) => {
  if (!w || !fun.isRaceWeather(w)) return '';
  const def = fun.RACE_WEATHER_MAP[w];
  return ` · ${def.emoji}${def.name}`;
};
export const DEFAULTS = { size: 3, mode: 'full', fee: 5, ruleset: 'classic' as fun.RaceRuleset };

db.exec(`CREATE TABLE IF NOT EXISTS fun_race_dc (
  race_id INTEGER NOT NULL REFERENCES fun_race(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (race_id, message_id)
)`);
if (!all("SELECT name FROM pragma_table_info('fun_race_dc')").some((c) => c.name === 'kind')) db.exec("ALTER TABLE fun_race_dc ADD COLUMN kind TEXT NOT NULL DEFAULT 'room'");

/* —— 渲染（纯函数） —— */
export type SeatOut = { badge: string; icon: string; at: number; fx?: fun.RaceEventFx };
export type Seat = {
  name: string; discordId?: string; dog: number; ready: boolean; place: number | null; win: number | null; out?: SeatOut | null;
  petId?: number | null; petName?: string; petTrait?: string; petEmoji?: string; petSprite?: string; petAvatar?: string; petAvatarUrl?: string;
};
export type View = {
  id: number; size: number; mode: string; ruleset?: fun.RaceRuleset; fee: number; pot: number; phase: string; startAt: number | null; endAt: number | null;
  order: number[] | null; plan: Record<string, number[]> | null;
  tracks?: Record<string, [number, number][]> | null; boxes?: fun.RaceBox[];
  weather?: fun.RaceWeatherId | null; traps?: fun.RaceTrap[]; gates?: fun.RaceKillGate[];
  lava?: [number, number][]; bombLog?: fun.RaceBombSpan[];
  events?: fun.RaceEvent[]; voided?: boolean; swept?: boolean; stats?: fun.RaceStats | null;
  seats: Seat[];
};
export type Msg = {
  content: string;
  components: any[];
  file?: MediaFile | null;
  clearAttachments?: boolean;
  sig?: string;
};
export type HttpInteractionPayload =
  | { kind: 'json'; body: any }
  | { kind: 'raw'; contentType: string; body: Buffer };

const clean = (s: string) => String(s || '—').replace(/[`\n\r]/g, '').slice(0, 16);
const md = (s: string) => clean(s).replace(/[*_~|>\\]/g, (c) => '\\' + c);
const dogE = (d: number) => fun.DOGS[d]?.[0] || '🐶';
const dogN = (d: number) => fun.DOGS[d]?.[1] || '';
const seatE = (s: Seat | undefined, d: number) => s?.petEmoji || dogE(d);
const seatN = (s: Seat | undefined, d: number) => s?.petName || dogN(d);
const traitLabel = (tr?: string) => (tr && fun.isPetTrait(tr) ? `${fun.PET_TRAIT_MAP[tr].emoji}${fun.PET_TRAIT_MAP[tr].name}` : '');
const block = (lines: string[]) => '```\n' + lines.join('\n') + '\n```';

/** 代码块外展示用户：优先静默高亮 <@discordId>（配合 allowed_mentions: { parse: [] } 不打扰），兜底加粗昵称。 */
export function whoMention(s: Seat | undefined): string {
  if (!s) return '未知玩家';
  return /^\d{5,25}$/.test(String(s.discordId || '')) ? `<@${s.discordId}>` : `**${md(s.name)}**`;
}
/** 拼出「<@用户ID> 的野狼」或「<@用户ID> 的「旺财」」归属称呼。 */
export function dogOf(v: View, dog: number): string {
  const s = v.seats.find((x) => x.dog === dog);
  if (s?.petName) return `${whoMention(s)} 的「${md(s.petName)}」`;
  const n = dogN(dog);
  return s ? `${whoMention(s)} 的${n}` : `${dogE(dog)}${n}`;
}
/** 格式化事件播报正文：把主角与目标精准渲染为「<@用户ID> 的野狼」。 */
export function formatEvent(v: View, ev: fun.RaceEvent): string {
  if (ev.tpl) {
    const a = dogOf(v, ev.actor);
    const t = ev.targets.length ? ev.targets.map((d) => dogOf(v, d)).join('、') : '其他小动物';
    return ev.tpl.replace(/\{a\}/g, a).replace(/\{t\}/g, t);
  }
  return ev.text;
}
/** 兼容旧调用：分段时间 → 0..1 的进度。 */
export function lerpPos(cp: number[], t: number): number {
  return fun.samplePos(undefined, cp, t);
}
const isOutEv = (e: fun.RaceEvent) => !!(e.out || e.kind === 'ko' || e.kind === 'sweep' || e.kind === 'vanish');
/** 计算代码块显示宽度（全角/Emoji 约按 2 格，ASCII 按 1 格，忽略零宽变体符）以便右边框对齐。 */
function visualWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) || 0;
    if (cp === 0xfe0f || cp === 0x200d) continue;
    w += cp > 0xff ? 2 : 1;
  }
  return w;
}
/** 构造与跑道严格像素对齐的顶部进度标尺（纯 ASCII 避免跨端宽窄偏差）。 */
function trackRuler(): string {
  const inner = LANE + 2; // 26 列
  const left = '0%';
  const mid = '50%';
  const right = '100%';
  const rem = Math.max(2, inner - left.length - mid.length - right.length);
  const lDash = Math.ceil(rem / 2);
  const rDash = rem - lDash;
  return `   │${left}${'-'.repeat(lDash)}${mid}${'-'.repeat(rDash)}${right}│ 🏁`;
}

/** 检查某只动物在 t 时刻是否正带着未消耗的无敌铁锅盾。 */
function hasActiveShield(active: fun.RaceEvent[], dog: number, t: number): boolean {
  let until = 0;
  for (const e of active) {
    if (e.actor === dog && e.fx === 'shield') {
      if (e.shielded) until = 0;
      else until = Math.max(until, e.at + 6500);
    }
  }
  return t < until;
}

/** 一帧文字跑道。t = 距发车的毫秒（负数 = 还在倒数）。被吃/迷路/黑洞淘汰后整条跑道直接消失变空。 */
export function trackLines(v: View, t: number): string[] {
  const seats = [...v.seats].sort((a, b) => a.dog - b.dog);
  const active = (v.events || []).filter((e) => t >= e.at);
  const voidEv = active.find((e) => e.kind === 'void');
  const boxes = v.boxes || [];
  const laneCols = LANE + 2; // 24 格点/空格 + 2 格动物宽 = 26
  const rows = seats.map((s) => {
    const cp = v.plan?.[s.dog] || [1];
    const tr = v.tracks?.[s.dog];
    const outEv = active.find((e) => isOutEv(e) && e.targets.includes(s.dog));
    // 被吃掉 / 迷路 / 飞走 / 吸入黑洞：彻底从跑道上消失，不再留动物图标
    if (outEv && !voidEv) {
      const tag = outEv.badge || '已消失';
      const ico = outEv.fx === 'drop' && outEv.icon ? outEv.icon : '💨';
      const inner = ` ${ico} 已消失·${tag}`;
      const pad = ' '.repeat(Math.max(1, laneCols - visualWidth(inner)));
      return `${String(s.dog + 1).padStart(2)} │${inner}${pad}│ ${clean(s.name)}`;
    }
    const effT = voidEv ? Math.min(t, voidEv.at) : t;
    const p = fun.samplePos(tr, cp, effT);
    const prevP = effT > 160 ? fun.samplePos(tr, cp, effT - 160) : 0;
    const n = Math.max(0, Math.min(LANE, Math.round(p * LANE)));
    // 构建跑道格，道具赛放尚未撞碎的 ❓（占 2 列宽，跳过紧后一格保持边框对齐）
    const boxIdx = new Set<number>();
    if (v.ruleset === 'item' && boxes.length && !voidEv) {
      for (const b of boxes) {
        if (b.dog !== s.dog) continue;
        if (b.at > 0 && effT >= b.at) continue;
        const bi = Math.max(1, Math.min(LANE - 2, Math.round(b.p * LANE)));
        if (bi > n + 1) boxIdx.add(bi);
      }
    }
    let laneStr = '';
    for (let i = 0; i <= LANE; i++) {
      if (i === n) { laneStr += seatE(s, s.dog); }
      else if (boxIdx.has(i)) { laneStr += '❓'; i++; }
      else { laneStr += i < n ? '·' : ' '; }
    }

    let tail = '';
    if (voidEv) {
      tail = ` ${voidEv.icon || '🚨'}`;
    } else {
      const finAt = tr?.length ? tr[tr.length - 1][0] : cp[cp.length - 1];
      const fin = effT >= finAt && p >= 0.999 && v.order ? v.order.indexOf(s.dog) : -1;
      if (fin >= 0 && fin < 3) {
        tail = ' ' + MEDAL[fin];
      } else if (active.some((e) => e.kind === 'sweep' && e.actor === s.dog)) {
        tail = ' 🔥狂暴';
      } else if (effT > 200 && p < prevP - 0.003) {
        tail = ' ↩️倒跑';
      } else {
        const recent = [...active].reverse().find((e) => t - e.at < 2400 && (e.actor === s.dog || e.targets.includes(s.dog)));
        if (recent) {
          if ((recent.kind === 'trait' || recent.trait) && recent.actor === s.dog) tail = ` ✨${recent.badge || '觉醒'}`;
          else if (recent.fx === 'mirror' && recent.shielded && recent.actor === s.dog) tail = ' 🪞弹反';
          else if (recent.fx === 'star' && recent.actor === s.dog) tail = ' 🌈无敌星';
          else if (recent.fx === 'ghost' && recent.actor === s.dog) tail = ' 👻幽灵';
          else if (recent.fx === 'shield' && recent.shielded && recent.actor === s.dog) tail = ' 🛡️挡下';
          else if (recent.fx === 'freeze' && recent.targets.includes(s.dog)) tail = ' 🧊冰冻';
          else if (recent.fx === 'bomb' && recent.targets.includes(s.dog)) tail = ' 💥挨炸';
          else if (recent.fx === 'bolt' && recent.targets.includes(s.dog)) tail = ' ⚡缩小';
          else if (recent.fx === 'swap') tail = ' 🌀换位';
          else if (recent.fx === 'shuffle') tail = ' 🎲洗牌';
          else if (recent.fx === 'rewind') tail = ' ⏱️倒流';
          else if (recent.fx === 'hotpotato' && recent.targets.includes(s.dog)) tail = ' 💣持弹';
          else if ((recent.fx === 'boost' || recent.fx === 'magnet' || recent.fx === 'vampire' || recent.fx === 'chain' || recent.kind === 'boost') && recent.actor === s.dog) tail = ` ${recent.item || '⚡'}冲`;
          else if ((recent.kind === 'stumble' && recent.actor === s.dog) || ((recent.kind === 'clash' || recent.fx === 'stumble') && recent.targets.includes(s.dog))) tail = ' 💫晕';
          else if (hasActiveShield(active, s.dog, effT)) tail = ' 🛡️';
        } else if (hasActiveShield(active, s.dog, effT)) {
          tail = ' 🛡️';
        }
      }
    }
    return `${String(s.dog + 1).padStart(2)} │${laneStr}│ ${clean(s.name)}${tail}`;
  });
  return [trackRuler(), ...rows];
}
function head(v: View) {
  const icon = rulesetIcon(v.ruleset);
  const rTag = rulesetTag(v.ruleset);
  return `${icon} **赛狗 #${v.id}${rTag}** · ${MODE[v.mode] || v.mode} · 入场费 ${v.fee}🦴 · 奖池 ${v.pot}🦴 · ${v.seats.length}/${v.size}`;
}
// 只列已入座的；名字统一补到 3 个字宽，对齐
const pad3 = (n: string) => n + '　'.repeat(Math.max(0, 3 - [...n].length));
function waitLines(v: View): string[] {
  const seats = [...v.seats].sort((a, b) => a.dog - b.dog);
  const lines = seats.map((s) => `${String(s.dog + 1).padStart(2)} ${seatE(s, s.dog)} ${pad3(clean(seatN(s, s.dog)))}  ${clean(s.name)}${s.petTrait ? ` · ${traitLabel(s.petTrait)}` : ''}${v.mode === 'ready' && s.ready ? ' ✅' : ''}`);
  for (let k = seats.length; k < v.size; k++) lines.push('   …  空位');
  return lines;
}
function waitComponents(v: View): any[] {
  const id = v.id, taken = new Set(v.seats.filter((s) => s.petId == null).map((s) => s.dog)), rows: any[] = [];
  const free = fun.DOGS.map((_, d) => d).filter((d) => !taken.has(d));
  if (free.length) {
    rows.push({ type: 1, components: [{ type: 3, custom_id: `race:${id}:dog`, placeholder: '选公共狗 / 换公共狗',
      options: free.map((d) => ({ label: `${d + 1} 号 ${dogN(d)}`, value: String(d), emoji: { name: dogE(d) } })) }] });
  }
  const btn: any[] = [];
  if (v.seats.length < v.size) btn.push({ type: 2, style: 3, label: '加入', custom_id: `race:${id}:join` });
  btn.push({ type: 2, style: 2, label: '🐾 我的宠', custom_id: `race:${id}:mypet` });
  if (v.mode === 'ready') btn.push({ type: 2, style: 1, label: '准备', custom_id: `race:${id}:ready` });
  btn.push({ type: 2, style: 4, label: '退出', custom_id: `race:${id}:leave` });
  const base = site.publicURL();
  if (base && btn.length < 5) btn.push({ type: 2, style: 5, label: '网页打开', url: base + '/' });
  rows.push({ type: 1, components: btn });
  return rows;
}
/** 挑选赛后展示的关键战报（最多 8 条：必保淘汰/清场/私宠特性/时光倒流/魔镜/洗牌等高潮事件 + 首尾关键帧）。 */
function pickSummaryEvents(events: fun.RaceEvent[], max = 8): fun.RaceEvent[] {
  if (events.length <= max) return events;
  const picked = new Set<number>();
  picked.add(0);
  picked.add(events.length - 1);
  events.forEach((e, i) => {
    if (isOutEv(e) || e.kind === 'void' || e.kind === 'trait' || e.fx === 'shuffle' || e.fx === 'swap' || e.fx === 'bomb' || e.fx === 'mirror' || e.fx === 'rewind' || e.fx === 'ufo') picked.add(i);
  });
  for (let i = events.length - 2; i >= 1 && picked.size < max; i--) picked.add(i);
  return [...picked].sort((a, b) => a - b).slice(0, max).map((i) => events[i]);
}

function fmtSec(ms: number): string {
  return `${Math.max(0, ms / 1000).toFixed(1)}s`;
}

function resolveStats(v: View): fun.RaceStats | null {
  if (v.stats) return v.stats;
  if (!v.plan && !v.tracks) return null;
  const dur = v.endAt && v.startAt ? Math.max(0, v.endAt - v.startAt) : 0;
  return fun.raceStats(v.tracks, v.plan, v.order, v.events || [], dur, v.weather || undefined);
}

/** 房间消息在 now 这一刻应该长什么样；done = 以后不会再变了。 */
export function render(v: View, now = Date.now()): Msg & { done: boolean } {
  if (v.phase === 'wait') return { content: head(v) + '\n' + block(waitLines(v)), components: waitComponents(v), done: false };
  if (v.phase === 'gone' || !v.order || v.startAt == null) return { content: `🐶 **赛狗 #${v.id}** · 已解散，入场费已退`, components: [], done: true };
  const t = now - v.startAt;
  const events = v.events || [];
  const modeTag = rulesetTag(v.ruleset) + weatherTag(v.weather);
  if (v.endAt != null && now >= v.endAt) {
    const st = resolveStats(v);
    if (v.voided) {
      const ve = events.find((e) => e.kind === 'void');
      const lines = [...v.seats].sort((a, b) => a.dog - b.dog).map((s) =>
        `↩️ ${String(s.dog + 1).padStart(2)} ${seatE(s, s.dog)} ${pad3(clean(seatN(s, s.dog)))}  ${clean(s.name)}  退回 ${v.fee}🦴`
      );
      const shownVoid = pickSummaryEvents(events, 6);
      const evNote = shownVoid.length
        ? '\n' + shownVoid.map((e) => `> \`${fmtSec(e.at)}\` ${formatEvent(v, e)}`).join('\n')
        : (ve ? `\n> ${formatEvent(v, ve)}` : '');
      return {
        content: `🚨 **赛狗 #${v.id}${modeTag}** · 比赛作废（入场费已原路退回）` + (st && st.durationMs > 0 ? ` · ${fmtSec(st.durationMs)}` : '') + '\n' + block(lines) + evNote,
        components: [], done: true,
      };
    }
    let aliveIdx = 0;
    const lines = v.order.map((d) => {
      const s = v.seats.find((x) => x.dog === d);
      if (s?.out) return `💨 ${String(d + 1).padStart(2)} ${seatE(s, d)} ${pad3(clean(seatN(s, d)))}  ${clean(s.name)}  （已消失·${s.out.badge}）`;
      const k = aliveIdx++;
      return `${MEDAL[k] || '  '} ${String(d + 1).padStart(2)} ${seatE(s, d)} ${pad3(clean(seatN(s, d)))}  ${clean(s?.name || '')}${s?.win ? `  +${s.win}🦴` : ''}`;
    });
    const shownEvs = pickSummaryEvents(events, 8);
    const evNote = shownEvs.length ? '\n' + shownEvs.map((e) => `> \`${fmtSec(e.at)}\` ${formatEvent(v, e)}`).join('\n') : '';
    const badges: string[] = [v.ruleset === 'royale' ? `奖池 ${v.pot}🦴 · ☠️ 吃鸡独吞` : v.swept ? `奖池 ${v.pot}🦴 · 🔥 独吞全池` : `奖池 ${v.pot}🦴`];
    if (st) {
      if (st.durationMs > 0) badges.push(fmtSec(st.durationMs));
      if (st.leadChanges >= 2) badges.push(`🔄 ${st.leadChanges}次易主`);
      if (st.traitCount > 0) badges.push(`✨ ${st.traitCount}次特性觉醒`);
      if (st.closeGapMs != null && st.closeGapMs < 480) badges.push(`📸 ${(st.closeGapMs / 1000).toFixed(2)}s绝杀`);
      else if (st.comeback && !v.swept) badges.push('🔥 绝地逆转');
    }
    return { content: `🏁 **赛狗 #${v.id}${modeTag}** · ${badges.join(' · ')}\n` + block(lines) + evNote, components: [], done: true };
  }
  const active = events.filter((e) => t >= e.at);
  const latest = active[active.length - 1];
  const alivePos: number[] = [];
  for (const s of v.seats) {
    if (active.some((e) => isOutEv(e) && e.targets.includes(s.dog))) continue;
    alivePos.push(fun.samplePos(v.tracks?.[s.dog], v.plan?.[s.dog], Math.max(0, t)));
  }
  alivePos.sort((a, b) => b - a);
  const leadP = alivePos[0] || 0;
  const closeBattle = alivePos.length >= 2 && leadP >= 0.70 && (alivePos[0] - alivePos[1]) < 0.08;

  let tag = t < 0
    ? `🚦 ${Math.ceil(-t / 1000)}…`
    : leadP < 0.28
      ? '🏃 起步抢位！'
      : leadP < 0.72
        ? (v.ruleset === 'item' ? '🎁 24神装乱斗！' : v.ruleset === 'royale' ? '☠️ 死神大逃杀！' : v.ruleset === 'bomb' ? '💣 炸弹疯狂甩锅！' : '🔥 中盘群戏混战！')
        : closeBattle
          ? '📸 贴身肉搏！！'
          : '⚡ 终极冲刺！！';
  if (latest && (isOutEv(latest) || latest.kind === 'void' || t - latest.at < 3000)) {
    const pfx = latest.kind === 'void' || latest.kind === 'sweep' ? '🚨' : latest.item || latest.icon || '⚡';
    tag = `${pfx} ${latest.title}`;
  }
  const timeTag = t >= 0 ? ` · ${fmtSec(t)}` : '';
  const recentFeed = active.slice(-3);
  const banner = recentFeed.length
    ? recentFeed.map((e, idx) => `> ${idx === recentFeed.length - 1 ? '▶ ' : ''}\`${fmtSec(e.at)}\` ${formatEvent(v, e)}`).join('\n') + '\n'
    : '';
  const icon = rulesetIcon(v.ruleset);
  return { content: `${icon} **赛狗 #${v.id}${modeTag}** · ${tag}${timeTag}\n` + banner + block(trackLines(v, t)), components: [], done: false };
}

export const jumpLink = (guild: string, channel: string, message: string) => `https://discord.com/channels/${guild}/${channel}/${message}`;
/** 发车后的房间消息：已发车 + 去比赛消息的链接；跑完补一行带用户 ID 的冠军或作废说明。 */
export function renderRoom(v: View, link = '', now = Date.now()): Msg & { done: boolean } {
  if (v.phase === 'wait' || v.phase === 'gone' || !v.order || v.startAt == null) return render(v, now);
  const icon = rulesetIcon(v.ruleset);
  const modeTag = rulesetTag(v.ruleset) + weatherTag(v.weather);
  let content = `${icon} **赛狗 #${v.id}${modeTag}** · 已发车${link ? ` → [看比赛](${link})` : ''}`;
  const done = v.endAt != null && now >= v.endAt;
  if (done) {
    if (v.voided) {
      const ve = (v.events || []).find((e) => e.kind === 'void');
      const why = ve ? `（${ve.title.replace(/[！!]+$/, '')}）` : '';
      content += `\n🚨 比赛作废 · 入场费已原路退回${why}`;
    } else if (v.order.length) {
      const d = v.order[0], s = v.seats.find((x) => x.dog === d);
      const sw = v.swept ? (v.events || []).find((e) => e.kind === 'sweep' || isOutEv(e)) : null;
      const st = resolveStats(v);
      const tail = v.ruleset === 'royale'
        ? ' · ☠️吃鸡独吞'
        : sw
          ? ` · 🔥${sw.title.replace(/[！!]+$/, '')}`
          : st && st.closeGapMs != null && st.closeGapMs < 480
            ? ` · 📸${(st.closeGapMs / 1000).toFixed(2)}s绝杀`
            : st?.comeback ? ' · 🔥绝地逆转' : '';
      content += `\n🏆 冠军 ${d + 1} 号 ${seatE(s, d)} ${dogOf(v, d)}${s?.win ? ` +${s.win}🦴` : ''}${tail}`;
    }
  }
  return { content, components: [], clearAttachments: true, done };
}

/* —— 去 Embed 满幅海报 / 实况动图封装（无 Pillow 时无缝退回文字版） —— */
function lobbySig(v: View): string {
  const s = [...v.seats].sort((a, b) => a.dog - b.dog).map((x) => `${x.dog}:${x.name}:${x.ready ? 1 : 0}:${x.petId || 0}:${x.petName || ''}:${x.petTrait || ''}:${x.petAvatar || ''}:${x.petSprite || ''}`).join(',');
  return `lobby:${v.id}:${v.phase}:${v.pot}:${s}`;
}

function replayButton(raceId: number, mode: 'replay' | 'podium'): any[] {
  const btn: any[] = [
    mode === 'replay'
      ? { type: 2, style: 1, label: '🎬 重看比赛实况', custom_id: `race:${raceId}:replay` }
      : { type: 2, style: 2, label: '🏆 返回颁奖台', custom_id: `race:${raceId}:podium` },
  ];
  const base = site.publicURL();
  if (base) btn.push({ type: 2, style: 5, label: '网页打开', url: base + '/' });
  return [{ type: 1, components: btn }];
}

/** 赛后满幅领奖台海报搭配的精简文字战报（带静默 <@用户ID> 高亮，不重复画 ASCII 跑道）。 */
function richDoneCaption(v: View): string {
  const events = v.events || [];
  const modeTag = rulesetTag(v.ruleset) + weatherTag(v.weather);
  if (v.voided) {
    const shown = pickSummaryEvents(events, 5);
    const evNote = shown.length ? '\n' + shown.map((e) => `> \`${fmtSec(e.at)}\` ${formatEvent(v, e)}`).join('\n') : '';
    return `🚨 **赛狗 #${v.id}${modeTag}** · 比赛作废，入场费已原路退回` + evNote;
  }
  const d = v.order?.[0];
  const winSeat = d != null ? v.seats.find((x) => x.dog === d) : undefined;
  const tailTag = v.ruleset === 'royale' ? ' · ☠️ 吃鸡独吞' : (v.swept ? ' · 🔥 独吞全池' : '');
  const headLine = d != null
    ? `🏆 **赛狗 #${v.id}${modeTag}** · 冠军 ${dogOf(v, d)}${winSeat?.win ? ` **+${winSeat.win}🦴**` : ''}${tailTag}`
    : `🏁 **赛狗 #${v.id}${modeTag}** · 比赛结束`;
  const shown = pickSummaryEvents(events, 6);
  const evNote = shown.length ? '\n' + shown.map((e) => `> \`${fmtSec(e.at)}\` ${formatEvent(v, e)}`).join('\n') : '';
  return headLine + evNote;
}

async function renderLobbyMsg(v: View, now = Date.now()): Promise<Msg & { done: boolean }> {
  const fallbackMsg = render(v, now);
  if (v.phase !== 'wait') return { ...fallbackMsg, clearAttachments: true };
  const img = await renderRaceMedia('lobby', v);
  if (!img) return fallbackMsg;
  return { content: '', components: waitComponents(v), file: img, sig: lobbySig(v), done: false };
}

async function renderDoneMsg(v: View, now = Date.now()): Promise<Msg & { done: boolean }> {
  const fallbackMsg = render(v, now);
  const img = await renderRaceMedia('done', v);
  if (!img) return fallbackMsg;
  return {
    content: richDoneCaption(v),
    components: v.plan ? replayButton(v.id, 'replay') : [],
    file: img,
    sig: `done-img:${v.id}:${v.voided ? 1 : 0}`,
    done: true,
  };
}

function buildReplayMsg(v: View, gif: MediaFile): Msg & { done: boolean } {
  const modeTag = rulesetTag(v.ruleset) + weatherTag(v.weather);
  return {
    content: `-# 🎬 **赛狗 #${v.id}${modeTag}** · 比赛实况回放`,
    components: replayButton(v.id, 'podium'),
    file: gif,
    sig: `replay-gif:${v.id}:${Date.now()}`,
    done: true,
  };
}

/** 构造 Discord multipart/form-data 或 JSON 请求体（带文件时自动附 attachments:[] 替换旧图避免双图叠罗汉）。 */
function makeDiscordBody(payloadObj: any, file?: MediaFile | null): { headers: Record<string, string>; body: any } {
  if (!file) {
    return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payloadObj) };
  }
  const fd = new FormData();
  const patched = { ...payloadObj, attachments: [] };
  fd.append('payload_json', JSON.stringify(patched));
  fd.append('files[0]', new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
  return { headers: {}, body: fd };
}

/** 将交互响应（type 4 / type 7）序列化为可供 bot.ts 直接写回 HTTP 的 JSON 或 multipart Buffer。 */
async function encodeInteraction(body: any, file?: MediaFile | null): Promise<HttpInteractionPayload> {
  if (!file) return { kind: 'json', body };
  const fd = new FormData();
  const payload = body?.data ? { ...body, data: { ...body.data, attachments: [] } } : body;
  fd.append('payload_json', JSON.stringify(payload));
  fd.append('files[0]', new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
  const resp = new Response(fd);
  const contentType = resp.headers.get('content-type') || 'multipart/form-data';
  const raw = Buffer.from(await resp.arrayBuffer());
  return { kind: 'raw', contentType, body: raw };
}

function msgSig(m: Msg): string {
  if (m.sig) return m.sig;
  return m.content + (m.file ? `|f:${m.file.name}:${m.file.data.length}` : m.clearAttachments ? '|clr' : '');
}

/* —— 交互（纯逻辑，fun 的函数可替换，方便测试） —— */
export type Ops = Pick<typeof fun, 'raceCreate' | 'raceJoin' | 'raceDog' | 'raceReady' | 'raceLeave' | 'raceGet'>;
const realOps: Ops = { raceCreate: fun.raceCreate, raceJoin: fun.raceJoin, raceDog: fun.raceDog, raceReady: fun.raceReady, raceLeave: fun.raceLeave, raceGet: fun.raceGet };
export type PortalUser = { id: number; role: string };
/** Discord ID → 门户用户（没注册 / 被停用 = null）。 */
export function portalUser(discordId: string): PortalUser | null {
  if (!/^\d{5,25}$/.test(discordId)) return null;
  const u = one('SELECT id, role, active FROM users WHERE discord_id = ?', discordId);
  return u && u.active ? { id: Number(u.id), role: String(u.role) } : null;
}
const priv = (content: string, components: any[] = []) => ({ type: 4, data: { content, flags: 64, components, allowed_mentions: { parse: [] } } });
export function needLogin() {
  const base = site.publicURL();
  return priv('你还没登录过小锅饭，先去登录一次再来玩', base ? [{ type: 1, components: [{ type: 2, style: 5, label: '去小锅饭登录', url: base + '/' }] }] : []);
}
const errText = (e: any) => (e && typeof e.message === 'string' && e.status ? e.message : '出错了，稍后再试');
const view = (ops: Ops, id: number) => ops.raceGet(0, id) as unknown as View;
const opt = (i: any, name: string) => (i.data?.options || []).find((o: any) => o.name === name)?.value;
export type Reply = { body: any; race?: number; msg?: Msg & { done: boolean } };

/** /赛狗：带参数 = 开新房；不带参数 = 拉出最新一个等人的房，没有就按默认开一个。 */
export function onCommand(i: any, ops: Ops = realOps, now = Date.now()): Reply {
  const u = portalUser(String(i.member?.user?.id || i.user?.id || ''));
  if (!u) return { body: needLogin() };
  const ruleset = opt(i, '玩法'), size = opt(i, '人数'), mode = opt(i, '发车'), fee = opt(i, '入场费');
  let id: number;
  if (ruleset == null && size == null && mode == null && fee == null && (id = Number(one("SELECT id FROM fun_race WHERE state = 'wait' ORDER BY id DESC LIMIT 1")?.id || 0))) {
    // 已有等人的房：直接展示
  } else {
    try { id = ops.raceCreate(u, { ruleset: ruleset ?? DEFAULTS.ruleset, size: size ?? DEFAULTS.size, mode: mode ?? DEFAULTS.mode, fee: fee ?? DEFAULTS.fee }, 'dc').id; }
    catch (e) { return { body: priv(errText(e)) }; }
  }
  const m = render(view(ops, id), now);
  return { body: { type: 4, data: { content: m.content, components: m.components, allowed_mentions: { parse: [] } } }, race: id, msg: m };
}
/** 按钮 / 下拉：custom_id = race:<id>:join|dog|ready|leave。成功就把这条消息更新成最新状态（type 7）。 */
export function onComponent(i: any, ops: Ops = realOps, now = Date.now()): Reply {
  const m = /^race:(\d+):(join|dog|ready|leave)$/.exec(String(i.data?.custom_id || ''));
  if (!m) return { body: priv('这个按钮过期了') };
  const id = Number(m[1]), act = m[2];
  const u = portalUser(String(i.member?.user?.id || i.user?.id || ''));
  if (!u) return { body: needLogin() };
  try {
    if (act === 'join') ops.raceJoin(u, id);
    else if (act === 'ready') ops.raceReady(u, id);
    else if (act === 'leave') ops.raceLeave(u, id);
    else {
      const dog = Number(i.data?.values?.[0]);
      const cur = ops.raceGet(u.id, id) as any, mine = !!cur.mine;
      if (!mine && (cur.seats || []).some((s: any) => s.dog === dog && s.petId == null)) return { body: priv('这条狗有主了') };
      if (!mine) { ops.raceJoin(u, id); if (view(ops, id).phase !== 'wait') return reply(ops, id, now); }
      ops.raceDog(u, id, dog);
    }
  } catch (e) { return { body: priv(errText(e)) }; }
  return reply(ops, id, now);
}
function reply(ops: Ops, id: number, now: number): Reply {
  const msg = renderRoom(view(ops, id), '', now);
  return {
    body: {
      type: 7,
      data: {
        content: msg.content,
        components: msg.components,
        allowed_mentions: { parse: [] },
        ...(msg.clearAttachments ? { attachments: [] } : {}),
      },
    },
    race: id,
    msg,
  };
}

/* —— 消息编辑：按频道排队、只发最新帧、尊重 429 —— */
type Target = { race: number; channel: string; message: string; kind: 'room' | 'show'; token?: string; tokenAt?: number; last?: string; want?: Msg & { done: boolean }; busy?: boolean };
const targets = new Map<string, Target>();          // message_id → 目标
const chanNext = new Map<string, number>();          // channel → 下次可以编辑的时刻
let globalNext = 0;                                  // 所有频道合计：下次可以发 / 改的时刻
/** 预约一个发送时刻（同频道隔 EDIT_GAP、全局隔 GLOBAL_GAP），返回要等多久。预约是同步的，并发也不会撞车。 */
function reserve(channel: string): number {
  const now = Date.now(), at = Math.max(now, chanNext.get(channel) || 0, globalNext);
  chanNext.set(channel, at + EDIT_GAP); globalNext = at + GLOBAL_GAP;
  return at - now;
}
const anims = new Set<number>();                     // 正在放动画的比赛
const launching = new Set<number>();                 // 正在发比赛消息的比赛
const fallback = new Set<string>();                  // 比赛消息发不出去：这些房间消息自己放动画
const announced = new Set<number>();                 // 已经往机器人频道发过的网页房
const BOOT = Date.now();                             // 重启前开的房不补发
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function bind(race: number, channel: string, message: string, token?: string, kind: Target['kind'] = 'room') {
  run('INSERT OR IGNORE INTO fun_race_dc(race_id, channel_id, message_id, kind) VALUES(?,?,?,?)', race, channel, message, kind);
  let t = targets.get(message);
  if (!t) { t = { race, channel, message, kind }; targets.set(message, t); }
  if (token) { t.token = token; t.tokenAt = Date.now(); }
  return t;
}
async function send(t: Target, m: Msg): Promise<number> {
  const d = site.discord();
  const payload = {
    content: m.content,
    components: m.components,
    allowed_mentions: { parse: [] },
    ...(m.clearAttachments ? { attachments: [] } : {}),
  };
  const timeout = m.file ? 20000 : 8000;
  const go = (url: string, auth: boolean) => {
    const req = makeDiscordBody(payload, m.file);
    return fetch(url, {
      method: 'PATCH',
      signal: AbortSignal.timeout(timeout),
      headers: { ...req.headers, ...(auth ? { Authorization: 'Bot ' + d.botToken } : {}) },
      body: req.body,
    });
  };
  let r = await go(`${DAPI}/channels/${t.channel}/messages/${t.message}`, true);
  // 机器人看不到的频道：交互令牌还没过期就用它改
  if (r.status === 403 && t.token && Date.now() - (t.tokenAt || 0) < TOKEN_TTL && d.clientId) {
    r = await go(`${DAPI}/webhooks/${d.clientId}/${t.token}/messages/@original`, false);
  }
  if (r.status === 429) { const j: any = await r.json().catch(() => ({})); return Math.ceil((Number(j?.retry_after) || 1) * 1000); }
  if (!r.ok) { console.error('[race-dc] edit failed', r.status); if ([403, 404].includes(r.status)) return -1; }
  return 0;
}
/** 把这条消息改成 m（只保留最新一帧）。 */
function want(t: Target, m: Msg & { done: boolean }) {
  const sig = msgSig(m);
  if (sig === t.last && !m.done) return;
  t.want = m;
  if (!t.busy) pump(t).catch((e) => console.error('[race-dc]', e.message));
}
async function pump(t: Target) {
  t.busy = true;
  try {
    while (t.want) {
      let m = t.want; t.want = undefined;
      const sig = msgSig(m);
      if (sig === t.last && !m.done) continue;
      const wait = reserve(t.channel);
      if (wait > 0) { await sleep(wait); if (t.want) { m = t.want; t.want = undefined; } } // 等的时候又来了新帧：发新的
      let r: number;
      try { r = await send(t, m); } catch (e) { console.error('[race-dc] edit', (e as Error).message); continue; } // 网络抖了：丢这一帧
      if (r > 0) { chanNext.set(t.channel, Date.now() + r); if (!t.want) t.want = m; continue; }
      if (r < 0) { finish(t); return; }   // 消息没了 / 改不了：不再管
      t.last = msgSig(m);
      if (m.done) { finish(t); return; }
    }
  } finally { t.busy = false; }
}
function finish(t: Target) {
  run('UPDATE fun_race_dc SET done = 1 WHERE race_id = ? AND message_id = ?', t.race, t.message);
  targets.delete(t.message);
  fallback.delete(t.message);
}
function targetsOf(race: number): Target[] {
  for (const r of all('SELECT * FROM fun_race_dc WHERE race_id = ? AND done = 0', race)) if (!targets.has(r.message_id)) targets.set(r.message_id, { race, channel: r.channel_id, message: r.message_id, kind: r.kind === 'show' ? 'show' : 'room' });
  return [...targets.values()].filter((t) => t.race === race);
}
/** 在频道里发一条新消息（Bot Token，支持满幅图片/动图附件），返回消息 id；失败返回空。 */
export async function post(channel: string, m: Msg): Promise<string> {
  const tok = site.discord().botToken;
  if (!tok) return '';
  const payload = { content: m.content, components: m.components, allowed_mentions: { parse: [] } };
  const timeout = m.file ? 20000 : 8000;
  for (let k = 0; k < 2; k++) {
    const wait = reserve(channel);
    if (wait > 0) await sleep(wait);
    try {
      const req = makeDiscordBody(payload, m.file);
      const r = await fetch(`${DAPI}/channels/${channel}/messages`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeout),
        headers: { Authorization: 'Bot ' + tok, ...req.headers },
        body: req.body,
      });
      if (r.status === 429) { const j: any = await r.json().catch(() => ({})); chanNext.set(channel, Date.now() + Math.ceil((Number(j?.retry_after) || 1) * 1000)); continue; }
      const j: any = await r.json().catch(() => null);
      if (r.ok && j?.id) return String(j.id);
      console.error(`[race-dc] post to channel ${channel} failed`, r.status, r.status === 403 ? '（机器人在这个频道没有发消息权限）' : r.status === 404 ? '（频道不存在或机器人看不到）' : '');
      return '';
    } catch (e) { console.error('[race-dc] post', (e as Error).message); return ''; }
  }
  return '';
}
/** 发车：每个有房间消息的频道发一条满幅起跑比赛消息（已经发过的不再发），然后启动实况导演流。 */
async function launch(race: number) {
  if (launching.has(race)) return;
  launching.add(race);
  try {
    const v = fun.raceGet(0, race) as unknown as View;
    const posted = new Set(all("SELECT channel_id FROM fun_race_dc WHERE race_id = ? AND kind = 'show'", race).map((r) => String(r.channel_id)));
    const rooms = targetsOf(race).filter((t) => t.kind === 'room');
    const needPost = [...new Set(rooms.map((t) => t.channel))].filter((ch) => !posted.has(ch));
    if (needPost.length && v.phase === 'run' && Date.now() < (v.endAt || 0)) {
      const startImg = await renderRaceMedia('start', v);
      const initMsg: Msg = startImg
        ? { content: '', components: [], file: startImg, sig: `start-img:${v.id}` }
        : render(v);
      for (const ch of needPost) {
        const id = await post(ch, initMsg);
        if (id) { bind(race, ch, id, undefined, 'show').last = msgSig(initMsg); posted.add(ch); }
        else for (const t of rooms) if (t.channel === ch) fallback.add(t.message);
      }
    } else if (needPost.length) {
      for (const ch of needPost) for (const t of rooms) if (t.channel === ch) fallback.add(t.message);
    }
  } catch (e) { console.error('[race-dc] launch', (e as Error).message); }
  finally { launching.delete(race); }
  return animate(race);
}
/** 网页新开的房（本次启动后开的、还没绑过 Discord 消息）：在机器人频道发一条满幅候场海报消息。 */
export function shouldAnnounce(r: { src?: string; state?: string; created_at?: number } | undefined, bound: boolean, boot = BOOT): boolean {
  return !!r && r.src === 'web' && r.state === 'wait' && Number(r.created_at) >= boot && !bound;
}
/** 网页房发到哪些频道：机器人频道 + 聊天室（去重、去空）。 */
export const announceChannels = (bot = site.bot().channelId, chat = raceChannel()) => [...new Set([bot, chat].filter(Boolean))];
async function announce(race: number) {
  const chs = announceChannels();
  if (!chs.length || announced.has(race)) return;
  const r = one('SELECT src, state, created_at FROM fun_race WHERE id = ?', race) as any;
  if (!shouldAnnounce(r, !!one('SELECT 1 FROM fun_race_dc WHERE race_id = ?', race))) return;
  announced.add(race);
  const v0 = fun.raceGet(0, race) as unknown as View;
  const m = await renderLobbyMsg(v0);
  // 各频道各发一条，互不影响；任意一边点按钮，refresh 会把所有绑定的消息一起刷新，发车后每个频道各发一条比赛消息同步播放
  await Promise.all(chs.map(async (ch) => {
    const id = await post(ch, m).catch(() => '');
    if (id) bind(race, ch, id).last = msgSig(m);
    else console.error(`[race-dc] 网页房 #${race} 没能发到频道 ${ch}，只在其他频道显示`);
  }));
  refresh(race);   // 发出去之前房间可能已经变了（有人进、甚至发车）
}
function refresh(race: number) {
  const ts = targetsOf(race);
  if (!ts.length) { announce(race).catch((e) => console.error('[race-dc] announce', (e as Error).message)); return; }
  let v: View;
  try { v = fun.raceGet(0, race) as unknown as View; } catch { for (const t of ts) finish(t); return; }
  if (v.phase === 'run' || (v.phase === 'done' && v.order)) return void launch(race);
  if (v.phase === 'wait') {
    renderLobbyMsg(v).then((m) => {
      const curTs = targetsOf(race);
      for (const t of curTs) want(t, m);
    }).catch(() => {
      const m = render(v);
      for (const t of targetsOf(race)) want(t, m);
    });
    return;
  }
  const m = { ...render(v), clearAttachments: true };
  for (const t of ts) want(t, m);
}

/** 同步分发一帧到比赛消息（show）与房间跳转消息（room）。 */
function pushRaceViews(race: number, v: View, showMsg: Msg & { done: boolean }, now = Date.now()) {
  const ts = targetsOf(race);
  const guild = site.discord().guildId;
  const shows = new Map(ts.filter((t) => t.kind === 'show').map((t) => [t.channel, t.message]));
  for (const t of ts) {
    if (t.kind === 'show' || fallback.has(t.message) || (!shows.has(t.channel) && !anyShow(race, t.channel))) {
      want(t, showMsg);
    } else {
      const link = shows.has(t.channel) && guild ? jumpLink(guild, t.channel, shows.get(t.channel)!) : linkOf(race, t.channel);
      want(t, renderRoom(v, link, now));
    }
  }
}

/** 降级文字动画循环：无 Pillow 或 GIF 超时时每 FRAME 毫秒刷 24 格标尺跑道。 */
async function animateText(race: number) {
  for (;;) {
    const ts = targetsOf(race);
    if (!ts.length) return;
    const v = fun.raceGet(0, race) as unknown as View;
    const m = render(v);
    pushRaceViews(race, v, m);
    if (m.done) return;
    await sleep(Math.min(FRAME, Math.max(200, (v.endAt || 0) - Date.now() + 50)));
  }
}

/** 发车实况导演流：发车倒数并行生成 20s 实况 GIF → 开跑切满幅动图 → 跑完揭晓满幅豪华颁奖台 + 重看按钮。 */
async function animate(race: number) {
  if (anims.has(race)) return;
  anims.add(race);
  try {
    const ts0 = targetsOf(race);
    if (!ts0.length) return;
    const v0 = fun.raceGet(0, race) as unknown as View;
    const startAt = v0.startAt || Date.now();
    const endAt = v0.endAt || Date.now();

    // 已经跑完（如重启补收尾）：直接出满幅颁奖台海报
    if (Date.now() >= endAt) {
      const doneMsg = await renderDoneMsg(v0, Date.now());
      pushRaceViews(race, v0, doneMsg, Date.now());
      return;
    }

    // 先把房间候场消息清图切为简洁跳转行
    const guild = site.discord().guildId;
    const shows0 = new Map(ts0.filter((t) => t.kind === 'show').map((t) => [t.channel, t.message]));
    for (const t of ts0) {
      if (t.kind === 'room' && !fallback.has(t.message) && (shows0.has(t.channel) || anyShow(race, t.channel))) {
        const link = shows0.has(t.channel) && guild ? jumpLink(guild, t.channel, shows0.get(t.channel)!) : linkOf(race, t.channel);
        want(t, renderRoom(v0, link));
      }
    }

    // 与 3.5 秒发车倒数并行合成整场满幅实况动图 GIF
    const gif = await renderRaceMedia('gif', v0);
    if (!gif) {
      await animateText(race);
      return;
    }

    // 等发车倒数结束再切出实况动图（若合成刚好耗完倒数则立即切出）
    const waitStart = startAt - Date.now();
    if (waitStart > 100) await sleep(waitStart);
    if (!targetsOf(race).length) return;

    const modeTag = rulesetTag(v0.ruleset) + weatherTag(v0.weather);
    const liveMsg: Msg & { done: boolean } = {
      content: `-# 🏁 **赛狗 #${v0.id}${modeTag}** · 实况直播中（跑完自动揭晓颁奖台）`,
      components: [],
      file: gif,
      sig: `live-gif:${v0.id}`,
      done: false,
    };
    const gifPostedAt = Date.now();
    pushRaceViews(race, v0, liveMsg, gifPostedAt);

    // 按「实况 GIF 真正发出时刻 + 比赛时长 + 慢镜余量 + 2.6s 冲线定格」计总展示窗，确保绝不提前截断冲线瞬间
    const st0 = resolveStats(v0);
    const slowExtra = (!v0.voided && !v0.swept && st0?.closeGapMs != null && st0.closeGapMs < 480) ? 1000 : 0;
    const raceDur = Math.max(4000, endAt - startAt) + slowExtra;
    const waitEnd = Math.max(endAt + 2600 + slowExtra, gifPostedAt + raceDur + 2600) - Date.now();
    if (waitEnd > 0) await sleep(waitEnd);
    if (!targetsOf(race).length) return;

    const vEnd = fun.raceGet(0, race) as unknown as View;
    const doneMsg = await renderDoneMsg(vEnd, Math.max(Date.now(), endAt + 100));
    pushRaceViews(race, vEnd, doneMsg, Math.max(Date.now(), endAt + 100));
  } catch (e) { console.error('[race-dc] animate', (e as Error).message); }
  finally { anims.delete(race); }
}

const anyShow = (race: number, ch: string) => !!one("SELECT 1 FROM fun_race_dc WHERE race_id = ? AND channel_id = ? AND kind = 'show'", race, ch);
function linkOf(race: number, ch: string) {
  const r = one("SELECT message_id FROM fun_race_dc WHERE race_id = ? AND channel_id = ? AND kind = 'show'", race, ch), g = site.discord().guildId;
  return r && g ? jumpLink(g, ch, String(r.message_id)) : '';
}

/** 异步通过 webhook 编辑交互原消息（用于缓存过期时延迟生成实况 GIF 回放）。 */
async function patchOriginalWebhook(token: string, m: Msg) {
  const d = site.discord();
  if (!d.clientId || !token) return;
  const payload = { content: m.content, components: m.components, allowed_mentions: { parse: [] } };
  const req = makeDiscordBody(payload, m.file);
  await fetch(`${DAPI}/webhooks/${d.clientId}/${token}/messages/@original`, {
    method: 'PATCH',
    signal: AbortSignal.timeout(20000),
    headers: req.headers,
    body: req.body,
  }).catch((e) => console.error('[race-dc] replay patch failed:', (e as Error).message));
}

/* —— 接到 bot.ts —— */
export function handleCommand(i: any): any {
  const r = onCommand(i);
  if (r.race && i.token) setTimeout(() => adopt(r.race!, String(i.token)).catch((e) => console.error('[race-dc] adopt', e.message)), 300).unref?.();
  return r.body;
}
/** /赛狗 异步豪华版：毫秒级生成 880×420 满幅候场海报并通过 multipart 直接返回。 */
export async function handleCommandAsync(i: any): Promise<HttpInteractionPayload> {
  const r = onCommand(i);
  if (!r.race) return { kind: 'json', body: r.body };
  let initSig = r.msg ? msgSig(r.msg) : '';
  let payload: HttpInteractionPayload = { kind: 'json', body: r.body };
  try {
    const v = fun.raceGet(0, r.race) as unknown as View;
    if (v.phase === 'wait') {
      const m = await renderLobbyMsg(v);
      if (m.file) {
        initSig = msgSig(m);
        payload = await encodeInteraction(
          { type: 4, data: { content: m.content, components: m.components, allowed_mentions: { parse: [] } } },
          m.file,
        );
      }
    }
  } catch (e) { console.error('[race-dc] lobby render:', (e as Error).message); }
  if (i.token) setTimeout(() => adopt(r.race!, String(i.token), initSig).catch((e) => console.error('[race-dc] adopt', e.message)), 300).unref?.();
  return payload;
}
/** /赛狗 的回复发出去之后，查出这条消息的 id 记下来，以后才能改它。 */
async function adopt(race: number, token: string, initSig?: string) {
  const d = site.discord();
  if (!d.clientId) return;
  for (let k = 0; k < 3; k++) {
    const r = await fetch(`${DAPI}/webhooks/${d.clientId}/${token}/messages/@original`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    const j: any = r?.ok ? await r.json().catch(() => null) : null;
    if (j?.id) {
      const t = bind(race, String(j.channel_id), String(j.id), token);
      t.last = initSig || String(j.content || '');
      refresh(race);   // 回复发出后到现在房间可能已经变了
      return;
    }
    await sleep(1000);
  }
}
export function handleComponent(i: any): any {
  const r = onComponent(i);
  if (r.race && r.msg && i.message?.id && i.channel_id) {
    const t = bind(r.race, String(i.channel_id), String(i.message.id), i.token ? String(i.token) : undefined);
    t.last = msgSig(r.msg);
    if (r.msg.done) finish(t);
    else if (!r.msg.components.length) setTimeout(() => refresh(r.race!), 0); // 刚发车：去发比赛消息
  }
  return r.body;
}
/** 按钮/下拉异步豪华版：支持候场满幅海报刷新 + 赛后「🎬 重看比赛实况 / 🏆 返回颁奖台」一键切换。 */
export async function handleComponentAsync(i: any): Promise<HttpInteractionPayload> {
  const cid = String(i.data?.custom_id || '');
  const petBtnMatch = /^race:(\d+):(mypet|pickpet)$/.exec(cid);
  if (petBtnMatch) {
    const id = Number(petBtnMatch[1]), act = petBtnMatch[2];
    const u = portalUser(String(i.member?.user?.id || i.user?.id || ''));
    if (!u) return { kind: 'json', body: needLogin() };
    let v: any;
    try { v = fun.raceGet(u.id, id); }
    catch { return { kind: 'json', body: priv('这场比赛找不到了') }; }
    if (v.phase !== 'wait') return { kind: 'json', body: priv('这场比赛已经发车或结束了') };

    if (act === 'mypet') {
      const pets = fun.listPets(u.id);
      if (!pets.length) {
        const base = site.publicURL();
        const comps = base ? [{ type: 1, components: [{ type: 2, style: 5, label: '去网页领养赛宠', url: base + '/' }] }] : [];
        return {
          kind: 'json',
          body: priv(`你还没有自己的赛宠！用 \`/宠物 领养\`（免费最多 ${fun.PET_MAX} 只，支持上传头像和选性格）或在网页端领养一只吧。`, comps),
        };
      }
      const meSeat = (v.seats || []).find((s: any) => s.me);
      const options = [
        ...pets.map((p, idx) => {
          const tr = fun.PET_TRAIT_MAP[p.trait];
          return {
            label: `#${idx + 1} ${p.name}${meSeat?.petId === p.id ? '（当前出战）' : ''}`,
            description: `${tr.name} · 特性「${tr.ability}」${p.avatar ? ' · 自定义头像' : ''}`.slice(0, 95),
            value: String(p.id),
            emoji: { name: p.emoji || tr.emoji || '🐶' },
          };
        }),
        {
          label: '换回公共动物',
          description: '不使用自定义赛宠，改用公共赛道动物参赛',
          value: 'public',
          emoji: { name: '🐕' },
        },
      ];
      return {
        kind: 'json',
        body: priv(
          `🐾 **选择你要派上「赛狗 #${id}」的赛宠**（未入座点选也会直接入场）：`,
          [{ type: 1, components: [{ type: 3, custom_id: `race:${id}:pickpet`, placeholder: '选择我的赛宠出战', options }] }],
        ),
      };
    }

    // pickpet：从 ephemeral 下拉菜单选中自己的某只宠物或切回公共动物
    const val = String(i.data?.values?.[0] || '');
    const petId = val === 'public' ? null : Number(val);
    if (petId !== null && (!Number.isInteger(petId) || petId <= 0)) {
      return { kind: 'json', body: { type: 7, data: { content: '宠物选择无效', components: [] } } };
    }
    try {
      const mine = !!v.mine;
      if (!mine) {
        fun.raceJoin(u, id, undefined, undefined, petId);
      } else {
        fun.racePet(u, id, petId);
      }
    } catch (e) {
      return { kind: 'json', body: { type: 7, data: { content: errText(e), components: [] } } };
    }
    const petObj = petId != null ? fun.getPet(u.id, petId) : null;
    const afterV = fun.raceGet(u.id, id);
    const label = petObj
      ? `${petObj.emoji} **${md(petObj.name)}**（${fun.PET_TRAIT_MAP[petObj.trait].emoji}${fun.PET_TRAIT_MAP[petObj.trait].name}）`
      : '公共动物';
    const tail = afterV.phase === 'wait' ? '公屏候场图已同步刷新！' : '人数已齐，比赛即将发车！';
    return {
      kind: 'json',
      body: { type: 7, data: { content: `✅ 已派 ${label} 出战赛狗 #${id}！${tail}`, components: [] } },
    };
  }

  const replayMatch = /^race:(\d+):(replay|podium)$/.exec(cid);
  if (replayMatch) {
    const id = Number(replayMatch[1]), act = replayMatch[2];
    let v: View;
    try { v = fun.raceGet(0, id) as unknown as View; }
    catch { return { kind: 'json', body: priv('这场比赛记录找不到了') }; }
    if (!v.plan) return { kind: 'json', body: priv('这场比赛没有录像数据') };
    if (act === 'podium') {
      const m = await renderDoneMsg(v, Math.max(Date.now(), (v.endAt || 0) + 100));
      return encodeInteraction(
        { type: 7, data: { content: m.content, components: m.components, allowed_mentions: { parse: [] } } },
        m.file,
      );
    }
    // 重看比赛实况：命中内存缓存直接 0ms 秒切；缓存过期先回 type 6 异步重算避免 3s 超时
    const cached = getCachedGif(id);
    if (cached) {
      const m = buildReplayMsg(v, cached);
      return encodeInteraction(
        { type: 7, data: { content: m.content, components: m.components, allowed_mentions: { parse: [] } } },
        m.file,
      );
    }
    const tok = String(i.token || '');
    if (tok) {
      setTimeout(async () => {
        const gif = await renderRaceMedia('gif', v);
        if (gif) await patchOriginalWebhook(tok, buildReplayMsg(v, gif));
      }, 0).unref?.();
    }
    return { kind: 'json', body: { type: 6 } };
  }

  const r = onComponent(i);
  if (!r.race || !r.msg) return { kind: 'json', body: r.body };

  let outMsg: Msg & { done: boolean } = r.msg;
  let payload: HttpInteractionPayload = { kind: 'json', body: r.body };
  try {
    const v = fun.raceGet(0, r.race) as unknown as View;
    if (v.phase === 'wait') {
      const m = await renderLobbyMsg(v);
      if (m.file) {
        outMsg = m;
        payload = await encodeInteraction(
          { type: 7, data: { content: m.content, components: m.components, allowed_mentions: { parse: [] } } },
          m.file,
        );
      }
    }
  } catch (e) { console.error('[race-dc] comp render:', (e as Error).message); }

  if (i.message?.id && i.channel_id) {
    const t = bind(r.race, String(i.channel_id), String(i.message.id), i.token ? String(i.token) : undefined);
    t.last = msgSig(outMsg);
    if (outMsg.done) finish(t);
    else if (!outMsg.components.length) setTimeout(() => refresh(r.race!), 0); // 刚发车：去发满幅起跑图与实况动图
  }
  return payload;
}
/* —— /宠物 斜杠命令：群友免费领养/修改/放生最多 3 只专属赛宠 —— */
const TRAIT_CHOICES = fun.PET_TRAITS.map((t) => ({ name: `${t.emoji} ${t.name}（${t.ability}）`, value: t.id }));
const SPRITE_CHOICES = fun.DOGS.map(([e, n], idx) => ({ name: `${e} ${n}`, value: idx }));
const SLOT_CHOICES = [1, 2, 3].map((n) => ({ name: `第 ${n} 只`, value: n }));

export const petCommand = {
  name: '宠物',
  description: `管理我的赛狗专属宠物（免费最多 ${fun.PET_MAX} 只，支持上传头像和选性格特性）`,
  type: 1,
  options: [
    { name: '列表', description: '查看我的专属赛宠与性格特性', type: 1 },
    {
      name: '领养',
      description: '免费领养一只新赛宠（可上传图片或一键用你的 Discord 头像）',
      type: 1,
      options: [
        { name: '名字', description: '给你的赛宠起个名字（1~10 字）', type: 3, required: true },
        { name: '性格', description: '选择性格（不同性格有不同的赛场特性与专属演出，完全公平随机）', type: 3, required: true, choices: TRAIT_CHOICES },
        { name: '图片', description: '可选：上传自定义头像图片（PNG/JPG/WebP，≤2.5MB）', type: 11, required: false },
        { name: '用我头像', description: '可选：设为 true 直接套用你的 Discord 头像', type: 5, required: false },
        { name: '预设形象', description: '可选：不传图时显示的动物预设形象', type: 4, required: false, choices: SPRITE_CHOICES },
      ],
    },
    {
      name: '修改',
      description: '修改已有赛宠的名字、性格或头像',
      type: 1,
      options: [
        { name: '编号', description: '要修改哪一只（按 /宠物 列表 的序号）', type: 4, required: true, choices: SLOT_CHOICES },
        { name: '名字', description: '可选：新名字（1~10 字）', type: 3, required: false },
        { name: '性格', description: '可选：更换性格', type: 3, required: false, choices: TRAIT_CHOICES },
        { name: '图片', description: '可选：上传新自定义头像', type: 11, required: false },
        { name: '用我头像', description: '可选：设为 true 改用你的 Discord 头像', type: 5, required: false },
        { name: '预设形象', description: '可选：更换预设动物形象', type: 4, required: false, choices: SPRITE_CHOICES },
        { name: '清除图片', description: '可选：设为 true 清除自定义图片退回预设形象', type: 5, required: false },
      ],
    },
    {
      name: '放生',
      description: '删除一只自定义赛宠',
      type: 1,
      options: [
        { name: '编号', description: '要放生哪一只（按 /宠物 列表 的序号）', type: 4, required: true, choices: SLOT_CHOICES },
      ],
    },
  ],
};

function formatPetListText(pets: fun.Pet[]): string {
  if (!pets.length) {
    return `🐾 你还没有专属赛宠（每人免费最多 **${fun.PET_MAX}** 只）。\n用 \`/宠物 领养\` 起个名、选性格并上传图片（或开「用我头像」），就能带它上赛道啦！`;
  }
  const lines = pets.map((p, idx) => {
    const tr = fun.PET_TRAIT_MAP[p.trait];
    const imgTag = p.avatar ? '🖼️ 自定义头像' : '🎨 预设形象';
    return `**#${idx + 1}** ${p.emoji} **${md(p.name)}** · ${tr.emoji} ${tr.name}（特性「${tr.ability}」）· ${imgTag}\n> ${tr.desc}`;
  });
  return `🐾 **我的专属赛宠（${pets.length}/${fun.PET_MAX}）**\n${lines.join('\n')}`;
}

function petPreviewMedia(pet: fun.Pet): MediaFile | null {
  if (!pet.avatar) return null;
  const p = fun.petAvatarFilePath(pet.avatar);
  if (!p) return null;
  try { return { name: pet.avatar, mime: 'image/png', data: readFileSync(p) }; }
  catch { return null; }
}

/** 处理 /宠物 斜杠命令（列表 / 领养 / 修改 / 放生）。涉及远程拉图时自动走 Deferred Ephemeral 防超时。 */
export async function handlePetCommandAsync(i: any): Promise<HttpInteractionPayload> {
  const dcUser = i.member?.user || i.user || {};
  const u = portalUser(String(dcUser.id || ''));
  if (!u) return { kind: 'json', body: needLogin() };

  const sub = (i.data?.options || [])[0];
  const subName = String(sub?.name || '列表');
  const subOpts: any[] = sub?.options || [];
  const subOpt = (n: string) => subOpts.find((o) => o.name === n)?.value;

  if (subName === '列表') {
    return { kind: 'json', body: priv(formatPetListText(fun.listPets(u.id))) };
  }

  if (subName === '放生') {
    const idx = Number(subOpt('编号') || 0);
    const pets = fun.listPets(u.id);
    const target = pets[idx - 1];
    if (!target) return { kind: 'json', body: priv(`找不到第 ${idx} 只赛宠，先用 \`/宠物 列表\` 看下编号吧`) };
    try {
      fun.petDelete(u, target.id);
      return { kind: 'json', body: priv(`👋 已放生赛宠 **${md(target.name)}**（当前剩余 ${fun.listPets(u.id).length}/${fun.PET_MAX} 只）`) };
    } catch (e) {
      return { kind: 'json', body: priv(errText(e)) };
    }
  }

  const attId = subOpt('图片') ? String(subOpt('图片')) : '';
  const attObj = attId ? i.data?.resolved?.attachments?.[attId] : null;
  const useDcAv = Boolean(subOpt('用我头像'));
  const needsRemote = Boolean(attObj?.url || useDcAv);
  const avatarHash = typeof dcUser.avatar === 'string' && dcUser.avatar ? dcUser.avatar : null;

  const execSave = async (): Promise<{ content: string; file?: MediaFile | null }> => {
    let avatarBytes: Buffer | undefined;
    if (attObj?.url) {
      if (attObj.content_type && !String(attObj.content_type).startsWith('image/')) {
        throw new Error('请上传图片文件（PNG / JPG / WebP）');
      }
      avatarBytes = await fun.fetchDiscordAttachmentBytes(String(attObj.url));
    }

    if (subName === '领养') {
      const pet = await fun.petCreate(u, {
        name: subOpt('名字'),
        trait: subOpt('性格'),
        sprite: subOpt('预设形象'),
        avatarBytes,
        useDiscordAvatar: !avatarBytes && useDcAv,
        discordAvatarHash: avatarHash,
      });
      const tr = fun.PET_TRAIT_MAP[pet.trait];
      return {
        content: `🎉 领养成功！${pet.emoji} **${md(pet.name)}** 已加入你的赛宠队（${fun.listPets(u.id).length}/${fun.PET_MAX}）\n性格：${tr.emoji} **${tr.name}** · 特性「${tr.ability}」\n> ${tr.desc}\n下次参加 \`/赛狗\` 时会自动派它出战，也可点房间里的「🐾 我的宠」自由切换！`,
        file: petPreviewMedia(pet),
      };
    }

    // 修改
    const idx = Number(subOpt('编号') || 0);
    const pets = fun.listPets(u.id);
    const target = pets[idx - 1];
    if (!target) throw new Error(`找不到第 ${idx} 只赛宠，先用 \`/宠物 列表\` 看下编号吧`);
    const clearAvatar = Boolean(subOpt('清除图片'));
    const pet = await fun.petUpdate(u, target.id, {
      ...(subOpt('名字') !== undefined ? { name: subOpt('名字') } : {}),
      ...(subOpt('性格') !== undefined ? { trait: subOpt('性格') } : {}),
      ...(subOpt('预设形象') !== undefined ? { sprite: subOpt('预设形象') } : {}),
      ...(clearAvatar ? { clearAvatar: true } : {}),
      ...(avatarBytes ? { avatarBytes } : {}),
      ...(!avatarBytes && !clearAvatar && useDcAv ? { useDiscordAvatar: true, discordAvatarHash: avatarHash } : {}),
    });
    const tr = fun.PET_TRAIT_MAP[pet.trait];
    return {
      content: `✅ 已更新赛宠 **#${idx}** ${pet.emoji} **${md(pet.name)}**\n性格：${tr.emoji} **${tr.name}** · 特性「${tr.ability}」· ${pet.avatar ? '🖼️ 自定义头像' : '🎨 预设形象'}`,
      file: petPreviewMedia(pet),
    };
  };

  if (needsRemote && i.token) {
    const tok = String(i.token);
    setTimeout(async () => {
      try {
        const res = await execSave();
        await patchOriginalWebhook(tok, { content: res.content, components: [], file: res.file });
      } catch (e: any) {
        const msg = e && typeof e.message === 'string' ? e.message : '操作失败，请稍后重试';
        await patchOriginalWebhook(tok, { content: `❌ ${msg}`, components: [] });
      }
    }, 0).unref?.();
    return { kind: 'json', body: { type: 5, data: { flags: 64 } } };
  }

  try {
    const res = await execSave();
    return encodeInteraction(
      { type: 4, data: { content: res.content, flags: 64, allowed_mentions: { parse: [] } } },
      res.file,
    );
  } catch (e: any) {
    const msg = e && typeof e.message === 'string' ? e.message : '操作失败，请稍后重试';
    return { kind: 'json', body: priv(`❌ ${msg}`) };
  }
}

/** 启动：订阅房间变化；把重启前没收尾的房间消息补上（等人的刷新、跑着的接着放、跑完的直接给结果）。 */
export function startRaceDc() {
  fun.onRaceChange((ids) => { for (const id of ids) refresh(id); });
  for (const r of all('SELECT DISTINCT race_id FROM fun_race_dc WHERE done = 0')) refresh(Number(r.race_id));
}
/** 只给测试用。 */
export const _internal = { targets, bind, want, encodeInteraction };
