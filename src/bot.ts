// Discord 机器人交互与全维度凭证/账号健康监控（支持 /我的号、/巡检、/今日榜、/免打扰 及游乐场 /赛狗、/骨头、/借骨头、/还骨头、/彩票、/抽奖）
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createPublicKey, verify } from 'node:crypto';
import { one, all, run, now, getSetting, setSetting, notAdmin, type Row } from './db.ts';
import { HttpError, readBody, sendJSON } from './util.ts';
import * as agm from './agm.ts';
import * as aistudio2 from './aistudio2.ts';
import * as vertex from './vertex.ts';
import * as site from './site.ts';
import { storedQuota, poolView } from './quota.ts';
import { forbiddenReason, disableForbidden } from './autodisable.ts';
import { classify, errText } from './accerr.ts';
import { actionOf } from './accaction.ts';
import {
  classifyAis2Problem,
  classifyVertexProblem,
  buildUserMonitorReport,
  collectSiteHealth,
  formatSiteHealthReport,
  formatDailyHealthSummary,
  formatPoolsCompact,
  fmtRemain,
  poolDisplayName,
} from './botmonitor.ts';
import * as dcRace from './discordrace.ts';
import * as dcBones from './discordbones.ts';
import * as dcLotto from './discordlotto.ts';
import * as dcRaffle from './discordraffle.ts';
import { FEES, RACE_SIZES, LOAN_STEP, LOT_MULTS, TICKET } from './fun.ts';

const DAPI = 'https://discord.com/api/v10';
const GRACE = 10 * 60e3;       // 故障持续 10 分钟以上才触发通知，防瞬态抖动
const REPING = 24 * 3600e3;    // 单账号 24 小时内最多 @ 号主一次
const CLEAR_GRACE = 30 * 60e3; // 故障消失满 30 分钟视为恢复
const BURST_WINDOW = 15 * 60e3; // 单凭证集中爆错观察窗口（15 分钟）
const BURST_MIN = 5;            // 单凭证连续失败阈值（次）
const BURST_COOLDOWN = 6 * 3600e3; // 单凭证集中爆错提醒冷却（6 小时）

// ---------- AGM 账号问题分类 ----------
export type Problem = { kind: 'verify' | 'auth' | 'banned' | 'error'; label: string; hint: string };
const KINDS: Record<Problem['kind'], [string, string]> = {
  verify: ['需要验证', '用这个 Google 账号登录 Antigravity，按提示完成验证，之后即可恢复启用'],
  auth: ['登录失效', '去小锅饭「我的凭证」删掉这个号，再重新授权添加'],
  banned: ['可能被封', 'Google 停用了这个账号，暂时没法用了'],
  error: ['异常', ''],
};

/** 判定 AGM 账号当前是否存在需要人工关注的问题（普通 429 配额冷却与手动停用不计为故障，休眠期命中硬异常仍需告警） */
export function accountProblem(row: Row, cred: agm.Cred | undefined): Problem | null {
  if (!cred || row.suspended) return null;
  const auto = !!row.auto_disabled_at;
  const sleeping = !!row.sleep_at;
  if (cred.disabled && (row.appealed_at || row.appeal_released_at)) return null;
  if (cred.disabled && !auto && !sleeping) return null;
  const sources = [
    auto ? String(row.auto_disabled_reason || '403') : '',
    cred.validationBlocked ? (cred.statusMessage || 'VALIDATION_REQUIRED') : '',
    cred.banned ? (cred.statusMessage || 'account suspended') : '',
    cred.status === 'error' || cred.unavailable ? cred.statusMessage : '',
    String(row.quota_err || ''),
  ];
  let kind: Problem['kind'] | null = null;
  for (const s of sources) {
    const k = classify(s);
    if (k && (!kind || kind === 'error')) kind = k;
  }
  if (!kind && cred.validationBlocked) kind = 'verify';
  if (!kind && cred.banned) kind = 'banned';
  if (!kind && !sleeping && cred.status === 'error' && !(cred.nextRetryAfter && Date.parse(cred.nextRetryAfter) > Date.now()) && cred.statusMessage && !/429|quota|exhaust|rate/i.test(cred.statusMessage)) {
    kind = 'error';
  }
  if (!kind && auto) kind = 'error';
  if (!kind) return null;
  // 自动休眠期间仅对明确的验证/登录失效/封禁告警，避免误报瞬态错误
  if (sleeping && kind === 'error') return null;
  const [baseLabel, baseHint] = KINDS[kind];
  const rawDetail = (sources.find((s) => s) || '').replace(/\s+/g, ' ').trim();
  const detail = errText(rawDetail) || rawDetail.slice(0, 120);
  const label = auto ? baseLabel + '，已自动停用' : sleeping ? '休眠期' + baseLabel : baseLabel;
  return { kind, label, hint: (baseHint || detail) + (auto ? '。验证恢复后可在「我的凭证」重新启用' : '') };
}

// ---------- Discord REST 工具 ----------
function botReady() {
  const d = site.discord(), b = site.bot();
  return d.botToken && b.channelId ? { token: d.botToken, channel: b.channelId } : null;
}

export const mentionsOn = () => getSetting('bot_mentions') !== '0';
export const unping = (s: string) => s.replace(/<@!?(\d+)>/g, (_m, id) => `**${String(one('SELECT name FROM users WHERE discord_id = ?', id)?.name || '某人')}**`);
export const proactive = () => getSetting('bot_proactive') === '1';
export const stockOnly = () => getSetting('bot_stock_only') === '1';
export const pingsOn = (stock = false) => mentionsOn() && (stock || !stockOnly());

export async function post(content: string, mention: string[] = [], manual = false, stock = false, embeds?: unknown[]): Promise<boolean> {
  if (!manual && !proactive() && !(stock && stockOnly())) return true;
  const b = botReady();
  if (!b) return false;
  if (!pingsOn(stock)) {
    content = unping(content);
    mention = [];
  }
  try {
    const payload: Record<string, unknown> = { content: content.slice(0, 2000), allowed_mentions: { parse: [], users: mention } };
    if (Array.isArray(embeds) && embeds.length) payload.embeds = embeds;
    const r = await fetch(`${DAPI}/channels/${b.channel}/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bot ' + b.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!r.ok) console.error('[bot] 发送失败:', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) {
    console.error('[bot] 发送失败:', (e as Error).message);
    return false;
  }
}

async function dapi(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const t = site.discord().botToken;
  if (!t) return { status: 0, data: null };
  try {
    const r = await fetch(DAPI + path, {
      method,
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bot ' + t, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => null) };
  } catch {
    return { status: 0, data: null };
  }
}

const SEND = 1024 + 2048 + 16384 + 32768 + 274877906944;
export async function botStatus() {
  const d = site.discord(), b = site.bot(), base = site.publicURL();
  const invite = d.clientId ? `https://discord.com/oauth2/authorize?client_id=${d.clientId}&scope=bot%20applications.commands&permissions=${SEND}` : '';
  const out = {
    tokenSet: !!d.botToken, guildSet: !!d.guildId, inGuild: false, botName: '', channels: [] as { id: string; name: string }[],
    channelId: b.channelId, connected: false, endpoint: base ? base + '/discord/interactions' : '', dailyHour: b.dailyHour, invite, error: '',
  };
  if (!d.botToken) return out;
  const me = await dapi('GET', '/applications/@me');
  if (me.status === 401) { out.error = 'bad_token'; return out; }
  out.botName = me.data?.bot?.username || me.data?.name || '';
  out.connected = !!b.publicKey && me.data?.verify_key === b.publicKey && me.data?.interactions_endpoint_url === out.endpoint;
  if (!d.guildId) return out;
  const ch = await dapi('GET', `/guilds/${d.guildId}/channels`);
  if (ch.status !== 200) return out;
  out.inGuild = true;
  out.channels = (ch.data as any[]).filter((c) => c.type === 0 || c.type === 5).sort((a, b) => a.position - b.position).map((c) => ({ id: String(c.id), name: String(c.name) }));
  const th = await dapi('GET', `/guilds/${d.guildId}/threads/active`);
  for (const t of th.data?.threads || []) out.channels.push({ id: String(t.id), name: '🧵 ' + String(t.name) });
  if (b.channelId && !out.channels.some((c) => c.id === b.channelId)) {
    const one_ = await dapi('GET', `/channels/${b.channelId}`);
    out.channels.push({ id: b.channelId, name: one_.status === 200 ? (one_.data?.thread_metadata ? '🧵 ' : '') + String(one_.data?.name || b.channelId) : b.channelId + '（机器人看不到）' });
  }
  return out;
}

export async function connectInteractions(): Promise<void> {
  const base = site.publicURL();
  if (!base) throw new Error('no_public_url');
  const me = await dapi('GET', '/applications/@me');
  if (me.status !== 200 || !/^[0-9a-f]{64}$/i.test(me.data?.verify_key || '')) throw new Error(me.status === 401 ? 'bad_token' : 'discord_api');
  setSetting('discord_public_key', String(me.data.verify_key).toLowerCase());
  const r = await dapi('PATCH', '/applications/@me', { interactions_endpoint_url: base + '/discord/interactions' });
  if (r.status !== 200) {
    console.error('[bot] 设置交互回调失败:', r.status, JSON.stringify(r.data).slice(0, 300));
    throw new Error('endpoint_rejected');
  }
  await registerCommands();
}

export async function postAnnouncement(title: string, body: string, url: string): Promise<boolean> {
  return post(`📢 **${title}**\n${body}${url ? `\n${url}` : ''}`, [], true);
}

export async function testMessage(): Promise<boolean> {
  return post('🐶 小锅饭机器人已就位：全面监控 AGM / AI Studio / Vertex 凭证与账号状态，每天发健康日报。试试 `/我的号`、`/巡检`、`/今日榜`、`/赛狗`、`/骨头` 和 `/彩票`', [], true);
}

export async function registerCommands(): Promise<void> {
  const d = site.discord();
  if (!d.botToken || !d.clientId || !d.guildId) return;
  const cmds = [
    ...dcRaffle.commands,
    {
      name: '我的号',
      description: '查看账号概况与小锅饭 / AI Studio / Vertex 全池凭证状态（仅你可见）',
      type: 1,
      options: [{
        name: '池',
        description: '可选：只看某一个凭证池',
        type: 3,
        required: false,
        choices: [
          { name: '全部凭证与账号概况', value: 'all' },
          { name: '小锅饭 AGM', value: 'agm' },
          { name: 'AI Studio 2', value: 'aistudio2' },
          { name: 'Vertex AI（赠金 V）', value: 'vertex' },
        ],
      }],
    },
    {
      name: '巡检',
      description: '查看全站后端、三池凭证与账号健康巡检（站长含异常明细）',
      type: 1,
      options: [
        {
          name: '范围',
          description: '筛选要查看的健康模块',
          type: 3,
          required: false,
          choices: [
            { name: '全站总览', value: 'all' },
            { name: '小锅饭 AGM', value: 'agm' },
            { name: 'AI Studio 2', value: 'aistudio2' },
            { name: 'Vertex AI', value: 'vertex' },
            { name: '用户账号', value: 'users' },
            { name: '出口分流', value: 'exits' },
          ],
        },
        { name: '公开', description: '仅站长可用：是否公开发到当前频道（默认仅自己可见）', type: 5, required: false },
      ],
    },
    { name: '今日榜', description: '今天到现在的用量排行', type: 1 },
    {
      name: '免打扰', description: '机器人发消息时不再 @ 我（号出问题照样会说，只是不 @）', type: 1,
      options: [{ name: '开启', description: '开启 = 不 @ 我；关闭 = 恢复 @ 我。不填就是切换', type: 5, required: false }],
    },
    {
      name: '赛狗', description: '开一场真人赛狗（不填参数就进最新一个等人的房）', type: 1,
      options: [
        {
          name: '玩法', description: '4大模式：经典赛 / 24神装道具赛 / 血红死神线大逃杀 / 定时炸弹传花', type: 3, required: false,
          choices: [
            { name: '🐕 经典赛（天气+群戏）', value: 'classic' },
            { name: '🎁 道具赛（24神装+陷阱）', value: 'item' },
            { name: '☠ 大逃杀（死神线吃鸡）', value: 'royale' },
            { name: '💣 炸弹传花（读秒甩锅）', value: 'bomb' },
          ],
        },
        { name: '人数', description: '几个人比', type: 4, required: false, choices: Array.from({ length: RACE_SIZES[1] - RACE_SIZES[0] + 1 }, (_, k) => ({ name: `${RACE_SIZES[0] + k} 人`, value: RACE_SIZES[0] + k })) },
        { name: '发车', description: '什么时候发车', type: 3, required: false, choices: [{ name: '人齐就跑', value: 'full' }, { name: '全员准备', value: 'ready' }] },
        { name: '入场费', description: '每人交多少骨头', type: 4, required: false, choices: FEES.map((f) => ({ name: `${f} 根`, value: f })) },
      ],
    },
    dcRace.petCommand,
    { name: '骨头', description: '看看我有多少骨头、欠狗哥多少（只有你看得到）', type: 1 },
    {
      name: '借骨头', description: '找狗哥借红骨头（只能玩游戏，每小时 10% 利滚利）', type: 1,
      options: [{ name: '金额', description: '借多少', type: 4, required: true, choices: LOAN_STEP.map((n) => ({ name: `${n} 根`, value: n })) }],
    },
    { name: '还骨头', description: '还狗哥的债，能还多少还多少', type: 1 },
    {
      name: '彩票', description: `买一注每小时彩票（${TICKET} 根/注，不填号码就机选）`, type: 1,
      options: [
        { name: '号码1', description: '第 1 位（0-9）', type: 4, required: false, min_value: 0, max_value: 9 },
        { name: '号码2', description: '第 2 位（0-9）', type: 4, required: false, min_value: 0, max_value: 9 },
        { name: '特码', description: '特码（0-9）', type: 4, required: false, min_value: 0, max_value: 9 },
        { name: '倍数', description: '倍投', type: 4, required: false, choices: LOT_MULTS.map((m) => ({ name: `×${m}`, value: m })) },
      ],
    },
  ];
  try {
    const r = await fetch(`${DAPI}/applications/${d.clientId}/guilds/${d.guildId}/commands`, {
      method: 'PUT',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bot ' + d.botToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
    });
    if (!r.ok) console.error('[bot] 注册命令失败:', r.status, (await r.text()).slice(0, 200));
  } catch (e) {
    console.error('[bot] 注册命令失败:', (e as Error).message);
  }
}

// ---------- 文本格式化 ----------
const realId = (d: unknown) => (typeof d === 'string' && /^\d{5,25}$/.test(d) ? d : '');
export const isQuiet = (discordId: unknown) => !!realId(discordId) && !!one('SELECT bot_quiet FROM users WHERE discord_id = ?', discordId)?.bot_quiet;
const who = (r: { discord_id?: unknown; name?: unknown }) => (realId(r.discord_id) && !isQuiet(r.discord_id) ? `<@${r.discord_id}>` : `**${String(r.name || '—')}**`);

export function maskEmail(e: string): string {
  const [u, d] = String(e || '').split('@');
  if (!d) return u ? u.slice(0, 3) + '***' : '—';
  return (u.length <= 3 ? u[0] + '**' : u.slice(0, 3) + '***') + '@' + d;
}

export function tk(n: number): string {
  n = Number(n) || 0;
  return n >= 1e8 ? (n / 1e8).toFixed(2) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + ' 万' : String(n);
}

function dayStart(t = now()): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayKey(t = now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TOK = 'COALESCE(u.total_tok, COALESCE(u.in_tok,0) + COALESCE(u.out_tok,0) + COALESCE(u.reasoning_tok,0))';

// ---------- 凭证健康巡检与通知（覆盖 AGM / AI Studio 2 / Vertex AI / 预算 / 后端连通性） ----------
export function linkOf(p: Problem, row: Row): string {
  const a = p.kind === 'verify' || p.kind === 'banned' ? actionOf(row) : null;
  return a ? `\n${a.kind === 'appeal' ? '申诉' : '验证'}链接：<${a.url}>` : '';
}

export type Owner = { discord_id?: unknown; name?: unknown };
export type Item = { email: string; label?: string; hint?: string; poolTag?: string };

export function ownerMessage(o: Owner, items: Item[], recovered = false, max = 2000): string {
  const tag = (i: Item) => (i.poolTag ? `[${i.poolTag}] ` : '');
  if (items.length === 1) {
    const [i] = items;
    return recovered
      ? `✅ ${who(o)} 你的${i.poolTag ? ` ${i.poolTag} ` : ''}号 \`${i.email}\` 恢复正常了`
      : `⚠️ ${who(o)} 你的${i.poolTag ? ` ${i.poolTag} ` : ''}号 \`${i.email}\` **${i.label}**\n${i.hint}`;
  }
  const out = [recovered ? `✅ ${who(o)} 你的 ${items.length} 个号恢复正常了` : `⚠️ ${who(o)} 你的 ${items.length} 个号出问题了`];
  let len = out[0].length;
  for (let k = 0; k < items.length; k++) {
    const i = items[k];
    const line = recovered
      ? `· ${tag(i)}\`${i.email}\``
      : `· ${tag(i)}\`${i.email}\` **${i.label}**${i.hint ? ' — ' + i.hint : ''}`;
    const tail = k < items.length - 1 ? `\n…还有 ${items.length - k - 1} 个号`.length : 0;
    if (len + 1 + line.length + tail > max) {
      out.push(`…还有 ${items.length - k} 个号`);
      break;
    }
    out.push(line);
    len += 1 + line.length;
  }
  return out.join('\n');
}

export type Alert = Item & { owner_id: unknown; owner: Owner; auth_id: string; recovered?: boolean };

export function alertPosts(alerts: Alert[]): { content: string; mention: string[]; authIds: string[]; ownerId: unknown; recovered: boolean }[] {
  const by = new Map<unknown, Alert[]>();
  for (const a of alerts) by.set(a.owner_id, [...(by.get(a.owner_id) || []), a]);
  const out: ReturnType<typeof alertPosts> = [];
  for (const [ownerId, list] of by) {
    const o = list[0].owner, id = realId(o.discord_id);
    const ok = list.filter((a) => a.recovered), due = list.filter((a) => !a.recovered);
    if (ok.length) out.push({ content: ownerMessage(o, ok, true), mention: [], authIds: [], ownerId, recovered: true });
    if (due.length) out.push({ content: ownerMessage(o, due), mention: id && !isQuiet(id) ? [id] : [], authIds: due.map((a) => a.auth_id), ownerId, recovered: false });
  }
  return out;
}

/** 通用防抖告警状态机（宽限 10 分钟、24h 防重复 @、恢复 30 分钟通报） */
function evaluateAlertState(
  alertKey: string,
  problemKind: string | null,
  t: number,
  graceMs = GRACE,
  repingMs = REPING,
): 'notify' | 'recovered' | 'none' {
  const st = one('SELECT * FROM bot_alerts WHERE auth_id = ?', alertKey);
  if (!problemKind) {
    if (!st || st.closed) return 'none';
    if (st.cleared_at == null) {
      run('UPDATE bot_alerts SET cleared_at = ? WHERE auth_id = ?', t, alertKey);
      return 'none';
    }
    if (t - Number(st.cleared_at) < CLEAR_GRACE) return 'none';
    run('UPDATE bot_alerts SET closed = 1 WHERE auth_id = ?', alertKey);
    return st.notified_at && Number(st.notified_at) >= Number(st.since) ? 'recovered' : 'none';
  }
  if (st && !st.closed && st.kind === problemKind) {
    if (st.cleared_at != null) run('UPDATE bot_alerts SET cleared_at = NULL WHERE auth_id = ?', alertKey);
  } else {
    run(
      'INSERT INTO bot_alerts(auth_id, kind, since, notified_at, cleared_at, closed) VALUES(?,?,?,NULL,NULL,0) ON CONFLICT(auth_id) DO UPDATE SET kind = excluded.kind, since = excluded.since, cleared_at = NULL, closed = 0',
      alertKey, problemKind, t,
    );
    if (graceMs > 0) return 'none';
  }
  const cur = one('SELECT * FROM bot_alerts WHERE auth_id = ?', alertKey);
  if (!cur) return 'none';
  if (t - Number(cur.since) < graceMs) return 'none';
  if (cur.notified_at && (Number(cur.notified_at) >= Number(cur.since) || t - Number(cur.notified_at) < repingMs)) return 'none';
  return 'notify';
}

export type CheckAccountsExtra = {
  ais2Raw?: aistudio2.RawAccount[] | null;
  vertexViews?: vertex.VertexAccountView[] | null;
  skipInfra?: boolean;
};

/** 巡检全站三池凭证（AGM / AI Studio 2 / Vertex AI）、预算限额与三大后端连通性 */
export async function checkAccounts(credsOverride?: agm.Creds, extra: CheckAccountsExtra = {}): Promise<void> {
  const t = now();
  const alerts: Alert[] = [];
  const infraMessages: { key: string; content: string; recovered: boolean }[] = [];
  // 记录本次成功拉取的命名空间与可见键，防止单后端波动时误删其他命名空间状态
  const seenAgm = new Set<string>();
  const seenAis2 = new Set<string>();
  const seenVtx = new Set<string>();
  const checkedNamespaces = { agm: false, ais2: false, vtx: false };
  // 记录每位活跃用户各池可用凭证数，用于告警末尾补充「该池已无可用凭证」提示
  const ownerPoolUsable = new Map<string, { total: number; usable: number; label: string }>();
  const trackOwnerPool = (uid: number, poolKey: string, label: string, usable: boolean) => {
    const k = `${uid}:${poolKey}`;
    const cur = ownerPoolUsable.get(k) || { total: 0, usable: 0, label };
    cur.total++;
    if (usable) cur.usable++;
    ownerPoolUsable.set(k, cur);
  };

  // ---------- 1. 小锅饭 AGM 凭证巡检（保留原始 auth_id 键向后兼容） ----------
  let agmCreds: agm.Creds | null = null;
  let agmErr = '';
  if (credsOverride) {
    agmCreds = credsOverride;
  } else {
    try {
      agmCreds = await agm.listAllOwnedAccounts(true);
    } catch (e) {
      agmErr = String((e as Error)?.message || e).slice(0, 140);
    }
  }

  if (agmCreds) {
    checkedNamespaces.agm = true;
    const rows = all(`SELECT a.*, us.discord_id, us.name AS owner_name, us.active AS owner_active
      FROM accounts a LEFT JOIN users us ON us.id = a.owner_id
      WHERE a.owner_id IS NOT NULL AND a.backend = 'agm'`);
    const hasAgmLive = agmCreds.list.length > 0;
    for (const r of rows) {
      const aid = String(r.auth_id);
      const cred = agmCreds.byId.get(aid);
      const uid = Number(r.owner_id);
      seenAgm.add(aid);

      if (!cred) {
        if (!r.owner_active || r.suspended || !hasAgmLive) continue;
        const ev = evaluateAlertState(aid, 'missing', t);
        trackOwnerPool(uid, 'agm', '小锅饭 AGM', false);
        if (ev === 'notify') {
          alerts.push({
            owner_id: r.owner_id,
            owner: { discord_id: r.discord_id, name: r.owner_name },
            auth_id: aid,
            email: maskEmail(r.email || aid),
            label: '上游凭证缺失',
            hint: '总凭证池里找不到这个号，请到小锅饭「我的凭证」检查或重新授权',
          });
        }
        continue;
      }

      const p = r.owner_active ? accountProblem(r, cred) : null;
      if (p && (p.kind === 'verify' || p.kind === 'banned') && r.auto_disabled_at == null && !cred.disabled) {
        const why = forbiddenReason(r, cred);
        if (why) await disableForbidden(cred, why).catch(() => {});
      }
      if (r.owner_active && !r.suspended) {
        const usable = !p && (!cred.disabled || !!r.sleep_at) && !cred.unavailable && !(cred.nextRetryAfter && Date.parse(cred.nextRetryAfter) > t);
        if (!cred.disabled || r.auto_disabled_at || r.sleep_at) {
          trackOwnerPool(uid, 'agm', '小锅饭 AGM', usable);
        }
      }

      const ev = evaluateAlertState(aid, p ? p.kind : null, t);
      const baseAlert = {
        owner_id: r.owner_id,
        owner: { discord_id: r.discord_id, name: r.owner_name },
        auth_id: aid,
        email: maskEmail(cred.email || r.email),
      };
      if (ev === 'recovered') {
        alerts.push({ ...baseAlert, recovered: true });
      } else if (ev === 'notify' && p) {
        const noteTag = String(cred.note || r.note || '').trim();
        const emailLabel = noteTag ? `${baseAlert.email}（${noteTag}）` : baseAlert.email;
        alerts.push({ ...baseAlert, email: emailLabel, label: p.label, hint: p.hint + linkOf(p, r) });
      }
    }
  }

  // ---------- 2. AI Studio 2 凭证巡检（ais2:<account_id>） ----------
  const ais2Rows = all(`SELECT a.*, us.discord_id, us.name AS owner_name, us.active AS owner_active
    FROM aistudio2_accounts a LEFT JOIN users us ON us.id = a.owner_id`);
  const ais2Enabled = aistudio2.aistudio2On();
  let ais2Raw: aistudio2.RawAccount[] | null = null;
  let ais2Err = '';
  if (extra.ais2Raw !== undefined) {
    ais2Raw = extra.ais2Raw;
  } else if (ais2Enabled) {
    try {
      ais2Raw = await aistudio2.listRawAccounts();
    } catch (e) {
      ais2Err = String((e as Error)?.message || e).slice(0, 140);
    }
  }

  if (ais2Rows.length > 0 && (extra.ais2Raw !== undefined || ais2Enabled)) {
    checkedNamespaces.ais2 = true;
    const ais2Map = new Map<string, aistudio2.RawAccount>();
    if (Array.isArray(ais2Raw)) {
      for (const a of ais2Raw) ais2Map.set(a.id.toLowerCase(), a);
    }
    const hasLive = Array.isArray(ais2Raw);
    for (const r of ais2Rows) {
      const aid = String(r.account_id);
      const alertKey = 'ais2:' + aid;
      seenAis2.add(alertKey);
      const em = String(r.email || '').toLowerCase();
      const live = ais2Map.get(em);
      const prob = r.owner_active ? classifyAis2Problem(r, live, hasLive) : null;
      if (r.owner_active) trackOwnerPool(Number(r.owner_id), 'ais2', 'AI Studio 2', !prob);

      const ev = evaluateAlertState(alertKey, prob ? prob.kind : null, t);
      const baseAlert = {
        owner_id: r.owner_id,
        owner: { discord_id: r.discord_id, name: r.owner_name },
        auth_id: alertKey,
        email: maskEmail(em),
        poolTag: 'AI Studio',
      };
      if (ev === 'recovered') {
        alerts.push({ ...baseAlert, recovered: true });
      } else if (ev === 'notify' && prob) {
        const link = prob.actionUrl ? `\n${prob.actionLabel || '验证链接'}：<${prob.actionUrl}>` : '';
        alerts.push({ ...baseAlert, label: prob.label, hint: prob.hint + link });
      }
    }
  }

  // ---------- 3. Vertex AI（赠金 V）凭证与预算巡检（vtx:<auth_id> & vtx_budget:<uid>:<scope>） ----------
  const vtxRows = all(`SELECT v.*, us.discord_id, us.name AS owner_name, us.active AS owner_active
    FROM vertex_accounts v LEFT JOIN users us ON us.id = v.owner_id`);
  const vtxEnabled = vertex.vertexOn();
  let vtxViews: vertex.VertexAccountView[] | null = null;
  let vtxErr = '';
  if (extra.vertexViews !== undefined) {
    vtxViews = extra.vertexViews;
  } else if (vtxEnabled) {
    try {
      vtxViews = await vertex.listAllVertexAccounts();
    } catch (e) {
      vtxErr = String((e as Error)?.message || e).slice(0, 140);
    }
  }

  if (vtxRows.length > 0 && (extra.vertexViews !== undefined || vtxEnabled)) {
    checkedNamespaces.vtx = true;
    const vtxMap = new Map<string, vertex.VertexAccountView>();
    if (Array.isArray(vtxViews)) {
      for (const v of vtxViews) vtxMap.set(v.id, v);
    }
    const hasLive = Array.isArray(vtxViews);
    for (const r of vtxRows) {
      const aid = String(r.auth_id);
      const alertKey = 'vtx:' + aid;
      seenVtx.add(alertKey);
      const live = vtxMap.get(aid);
      const prob = r.owner_active ? classifyVertexProblem(r, live, Boolean(live), hasLive) : null;
      if (r.owner_active && !r.disabled) {
        trackOwnerPool(Number(r.owner_id), 'vertex', 'Vertex AI', !prob && live?.status !== 'cooldown');
      }

      const rawLabel = live?.label || String(r.note || r.project_id || (r.key_tail ? `API Key ···${r.key_tail}` : aid));
      const safeLabel = rawLabel.includes('@') ? maskEmail(rawLabel) : rawLabel;
      const ev = evaluateAlertState(alertKey, prob ? prob.kind : null, t);
      const baseAlert = {
        owner_id: r.owner_id,
        owner: { discord_id: r.discord_id, name: r.owner_name },
        auth_id: alertKey,
        email: safeLabel,
        poolTag: 'Vertex',
      };
      if (ev === 'recovered') {
        alerts.push({ ...baseAlert, recovered: true });
      } else if (ev === 'notify' && prob) {
        alerts.push({ ...baseAlert, label: prob.label, hint: prob.hint });
      }
    }
  }

  // Vertex 预算 85% / 100% 预警（按日/累计周期去重，立即提醒）
  const budgetUsers = all(`SELECT id, discord_id, name, vertex_daily_usd, vertex_total_usd, vertex_cost_since
    FROM users WHERE active = 1 AND (vertex_daily_usd > 0 OR vertex_total_usd > 0)`);
  const todayStr = dayKey(t);
  for (const bu of budgetUsers) {
    const uid = Number(bu.id);
    const b = vertex.getUserVertexBudget(uid);
    const checkBudget = (scope: 'daily' | 'total', used: number, limit: number | null, periodKey: string, title: string) => {
      if (limit == null || limit <= 0) return;
      const ratio = used / limit;
      const lvl = ratio >= 1 ? '100' : ratio >= 0.85 ? '85' : null;
      const alertKey = `vtx_budget:${uid}:${scope}`;
      if (!lvl) {
        const st = one('SELECT auth_id, closed FROM bot_alerts WHERE auth_id = ?', alertKey);
        if (st && !st.closed) run('UPDATE bot_alerts SET closed = 1, cleared_at = ? WHERE auth_id = ?', t, alertKey);
        return;
      }
      const kind = `${lvl}:${periodKey}`;
      const st = one('SELECT * FROM bot_alerts WHERE auth_id = ?', alertKey);
      if (st && !st.closed && st.kind === kind && st.notified_at) return;
      run(
        'INSERT INTO bot_alerts(auth_id, kind, since, notified_at, cleared_at, closed) VALUES(?,?,?,NULL,NULL,0) ON CONFLICT(auth_id) DO UPDATE SET kind = excluded.kind, since = excluded.since, notified_at = NULL, cleared_at = NULL, closed = 0',
        alertKey, kind, t,
      );
      const pct = Math.round(ratio * 100);
      alerts.push({
        owner_id: uid,
        owner: { discord_id: bu.discord_id, name: bu.name },
        auth_id: alertKey,
        email: title,
        poolTag: 'Vertex 预算',
        label: lvl === '100' ? `已触顶拦截（${pct}%）` : `已消耗 ${pct}%`,
        hint: `估算消费 **$${used.toFixed(2)} / $${limit.toFixed(2)}**${lvl === '100' ? '，新请求已自动拦截（429），可前往「Vertex AI」页调高限额或等待次日恢复' : '，请注意赠金消耗节奏'}`,
      });
    };
    checkBudget('daily', b.todayUsd, b.dailyUsd, todayStr, '今日预算');
    checkBudget('total', b.totalUsd, b.totalUsdLimit, String(b.costSince || 0), '累计预算');
  }

  // ---------- 4. 三大凭证后端连通性巡检（sys:backend:*） ----------
  if (!extra.skipInfra && !credsOverride) {
    const backends: { key: string; name: string; enabled: boolean; err: string }[] = [
      { key: 'sys:backend:agm', name: '小锅饭 AGM 总凭证服务', enabled: true, err: agmErr },
      { key: 'sys:backend:ais2', name: 'AI Studio 2 后端服务', enabled: ais2Enabled, err: ais2Err },
      { key: 'sys:backend:vertex', name: 'Vertex AI（CPA）后端服务', enabled: vtxEnabled, err: vtxErr },
    ];
    for (const bk of backends) {
      if (!bk.enabled) continue;
      const ev = evaluateAlertState(bk.key, bk.err ? 'down' : null, t);
      if (ev === 'notify') {
        infraMessages.push({
          key: bk.key,
          recovered: false,
          content: `🔴 **后端巡检告警**：${bk.name} 连续无法连接\n原因：${bk.err || '连接超时或无响应'}\n-# 请管理员检查对应容器与网络状态`,
        });
      } else if (ev === 'recovered') {
        infraMessages.push({
          key: bk.key,
          recovered: true,
          content: `✅ **后端已恢复**：${bk.name} 重新连通正常`,
        });
      }
    }
  }

  // ---------- 5. 发送告警并落库 notified_at ----------
  for (const m of alertPosts(alerts)) {
    let content = m.content;
    if (!m.recovered) {
      const emptyPools: string[] = [];
      for (const [k, info] of ownerPoolUsable) {
        if (k.startsWith(`${m.ownerId}:`) && info.total > 0 && info.usable === 0) emptyPools.push(info.label);
      }
      if (emptyPools.length) {
        const tail = `\n-# 提示：你的 ${emptyPools.join('、')} 目前已无可用凭证，请尽快处理`;
        if (content.length + tail.length <= 2000) content += tail;
      }
    }
    if (await post(content, m.mention)) {
      for (const id of m.authIds) run('UPDATE bot_alerts SET notified_at = ? WHERE auth_id = ?', t, id);
    }
  }
  for (const im of infraMessages) {
    if (await post(im.content, [])) {
      if (!im.recovered) run('UPDATE bot_alerts SET notified_at = ? WHERE auth_id = ?', t, im.key);
    }
  }

  // ---------- 6. 按命名空间安全清理陈旧 bot_alerts ----------
  for (const s of all('SELECT auth_id, cleared_at, closed FROM bot_alerts')) {
    const id = String(s.auth_id);
    if (s.closed && s.cleared_at != null && t - Number(s.cleared_at) > 7 * 86400e3) {
      run('DELETE FROM bot_alerts WHERE auth_id = ?', id);
      continue;
    }
    if (id.startsWith('ais2:')) {
      if (checkedNamespaces.ais2 && !seenAis2.has(id)) run('DELETE FROM bot_alerts WHERE auth_id = ?', id);
    } else if (id.startsWith('vtx:')) {
      if (checkedNamespaces.vtx && !seenVtx.has(id)) run('DELETE FROM bot_alerts WHERE auth_id = ?', id);
    } else if (id.startsWith('sys:') || id.startsWith('vtx_budget:') || id.startsWith('user_daily:') || id.startsWith('auth_burst:')) {
      // 由对应逻辑或 7 天关闭清理回收
    } else {
      if (checkedNamespaces.agm && !seenAgm.has(id)) run('DELETE FROM bot_alerts WHERE auth_id = ?', id);
    }
  }

  // ---------- 7. 兜底补发已解封认罪号的 Discord 报喜 ----------
  await notifyAppealReleases().catch(() => {});
}

/** 格式化蹲审总时长（如 2天 14小时 / 16小时 20分钟 / 45分钟） */
export function formatAppealDuration(ms: number): string {
  const mins = Math.max(1, Math.round(Math.max(0, ms) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return h > 0 ? `${d}天 ${h}小时` : `${d}天`;
  if (h > 0) return m > 0 ? `${h}小时 ${m}分钟` : `${h}小时`;
  return `${m}分钟`;
}

export type AppealReleaseNoticeItem = {
  auth_id: string;
  email: string;
  note?: string;
  durationMs: number;
};

const EVA_CLAP_GIF_FALLBACK = 'https://media.tenor.com/P1L6J-zUWAsAAAAM/congratulations-congratulations-gif.gif';

/** 解析认罪解封喜报动图地址：优先使用站内静态托管的 eva-omedeto.gif，防外链失效 */
export function appealReleaseGifUrl(publicURL = site.publicURL()): string {
  const base = String(publicURL || '').replace(/\/+$/, '');
  return base ? `${base}/eva-omedeto.gif` : EVA_CLAP_GIF_FALLBACK;
}

/** 构造认罪号刑满释放（已解封）的 EVA 全员拍手风格纯文本摘要 */
export function appealReleaseMessage(o: Owner, _items?: AppealReleaseNoticeItem[]): string {
  return `👏 ${who(o)} 恭喜你。`;
}

/** 构造认罪号刑满释放（已解封）的 EVA「账号补完计划」Discord Embed 喜报卡片（支持多号合并与防超长截断） */
export function appealReleaseEmbed(items: AppealReleaseNoticeItem[], imageUrl = appealReleaseGifUrl(), maxDesc = 3900): Record<string, unknown> {
  const fmtName = (it: AppealReleaseNoticeItem) => (it.note ? `\`${it.email}\`（${it.note}）` : `\`${it.email}\``);
  const opener = '恭喜你。\n恭喜你熬过了 Google 的铁窗泪。\n恭喜你没有删号跑路。';
  let title: string;
  let description: string;
  if (items.length === 1) {
    const [it] = items;
    const dur = it.durationMs > 0 ? ` · 服刑 **${formatAppealDuration(it.durationMs)}**` : '';
    title = '账号补完计划 · 刑满释放';
    description =
      `${opener}\n\n` +
      `🔓 ${fmtName(it)}${dur}\n` +
      '🔒 已按设置保持关闭，配额恢复正常，回小锅饭点 **「启用回池」** 即可重新做人。';
  } else {
    title = `账号补完计划 · ${items.length} 个号集体出狱`;
    const lines = [
      opener,
      '',
      '以下同志已洗心革面（均保持关闭，回小锅饭点 **「启用回池」** 即可重新做人）：',
    ];
    let len = lines.join('\n').length;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      const dur = it.durationMs > 0 ? ` · 服刑 **${formatAppealDuration(it.durationMs)}**` : '';
      const line = `· ${fmtName(it)}${dur}`;
      const tail = k < items.length - 1 ? `\n…还有 ${items.length - k - 1} 个号已解封`.length : 0;
      if (len + 1 + line.length + tail > maxDesc) {
        lines.push(`…还有 ${items.length - k} 个号已解封`);
        break;
      }
      lines.push(line);
      len += 1 + line.length;
    }
    description = lines.join('\n');
  }
  return {
    title,
    color: 0x10B981,
    description,
    image: { url: imageUrl },
    footer: { text: '致 Google 风控：再见。致认罪表单：谢谢。致出狱的号：恭喜！' },
  };
}

let releaseNotifying = false;

/** 扫描并发送尚未报喜的认罪解封通知（EVA 全员拍手 Embed 卡片，按号主合并，不受日常告警静音阻断，遵守个人免打扰） */
export async function notifyAppealReleases(): Promise<number> {
  if (releaseNotifying) return 0;
  releaseNotifying = true;
  try {
    const rows = all(
      `SELECT a.auth_id, a.owner_id, a.email, a.note, a.appealed_at, a.appeal_released_at,
              us.discord_id, us.name AS owner_name
       FROM accounts a JOIN users us ON us.id = a.owner_id
       WHERE a.backend = 'agm' AND us.active = 1
         AND a.appeal_released_at IS NOT NULL AND a.appeal_notified_at IS NULL
       ORDER BY a.appeal_released_at ASC`,
    );
    if (!rows.length) return 0;
    if (!botReady()) return 0;

    const byOwner = new Map<number, { owner: Owner; items: AppealReleaseNoticeItem[] }>();
    for (const r of rows) {
      const uid = Number(r.owner_id);
      const group = byOwner.get(uid) || { owner: { discord_id: r.discord_id, name: r.owner_name }, items: [] };
      const releasedAt = Number(r.appeal_released_at || 0);
      const appealedAt = Number(r.appealed_at || 0);
      const durationMs = appealedAt > 0 && releasedAt >= appealedAt ? releasedAt - appealedAt : 0;
      group.items.push({
        auth_id: String(r.auth_id),
        email: maskEmail(String(r.email || r.auth_id)),
        note: String(r.note || '').trim() || undefined,
        durationMs,
      });
      byOwner.set(uid, group);
    }

    let sentCount = 0;
    const t = now();
    const gifUrl = appealReleaseGifUrl();
    for (const { owner, items } of byOwner.values()) {
      const id = realId(owner.discord_id);
      const mention = id && !isQuiet(id) ? [id] : [];
      const content = appealReleaseMessage(owner, items);
      const embed = appealReleaseEmbed(items, gifUrl);
      // manual=true, stock=true：确保即使站点开了 bot_stock_only=1 也能把解封喜报发出并正常 @ 号主
      const ok = await post(content, mention, true, true, [embed]);
      if (ok) {
        for (const it of items) {
          run("UPDATE accounts SET appeal_notified_at = ? WHERE auth_id = ? AND backend = 'agm'", t, it.auth_id);
          sentCount++;
        }
      }
    }
    return sentCount;
  } finally {
    releaseNotifying = false;
  }
}

/** Discord 身份组复核自动停用 / 重新登录恢复时的频道通报 */
export async function notifyUserStatusChange(ev: {
  userId: number;
  name: string;
  discordId: string;
  active: boolean;
  reason: 'admin' | 'discord';
  affectedCreds: number;
  leftGuild?: boolean;
}): Promise<void> {
  if (!botReady()) return;
  const safeName = `**${String(ev.name || ev.discordId)}**`;
  if (!ev.active) {
    const why = ev.leftGuild ? '已离开 Discord 服务器' : '已失去访问所需的 Discord 身份组';
    const credNote = ev.affectedCreds > 0 ? `，已自动挂起名下 ${ev.affectedCreds} 个小锅饭凭证` : '';
    await post(`🔒 **账号权限变更**：${safeName} ${why}，小锅饭账号已自动停用${credNote}（重新获得身份组并登录后自动恢复）`, []);
  } else {
    const credNote = ev.affectedCreds > 0 ? `，已恢复 ${ev.affectedCreds} 个挂起凭证` : '';
    await post(`🔓 **账号权限恢复**：${safeName} 已重新通过身份组校验并恢复启用${credNote}`, []);
  }
}

// ---------- 用量异常、日上限与单凭证集中爆错监控 ----------
const STREAK = 3;
const BIG_INPUT = 500_000;
const SETTLE = 90e3;
const RESULT_TEXT: Record<string, string> = {
  quota: '额度用完 / 上游限流', no_account: '没有可用的号', no_model: '模型不支持或没开放', upstream: '上游出错', blocked: '请求被拦截',
  rate_limited: '触发限速', input_limit: '输入超过你设的上限', daily_limit: '达到今日请求上限', client: '请求本身有问题',
};
const wan = (n: number) => (n >= 10000 ? `${Math.round(n / 1000) / 10} 万` : String(n));

/** 根据 auth_id 与 pool 解析用于告警展示的凭证标签与号主 */
function resolveAuthLabel(authId: string, pool: string): { label: string; ownerId: number | null; owner: Owner | null } {
  if (pool === 'aistudio2' || aistudio2.isAIS2(authId)) {
    const r = one(`SELECT a.email, a.owner_id, u.discord_id, u.name FROM aistudio2_accounts a LEFT JOIN users u ON u.id = a.owner_id WHERE a.account_id = ?`, authId);
    if (r) return { label: maskEmail(String(r.email || authId)), ownerId: Number(r.owner_id), owner: { discord_id: r.discord_id, name: r.name } };
  }
  if (pool === 'vertex' || vertex.isManagedVertexFile(authId)) {
    const r = one(`SELECT v.note, v.project_id, v.client_email, v.key_tail, v.owner_id, u.discord_id, u.name FROM vertex_accounts v LEFT JOIN users u ON u.id = v.owner_id WHERE v.auth_id = ?`, authId);
    if (r) {
      const raw = String(r.note || r.project_id || r.client_email || (r.key_tail ? `API Key ···${r.key_tail}` : authId));
      return { label: raw.includes('@') ? maskEmail(raw) : raw, ownerId: Number(r.owner_id), owner: { discord_id: r.discord_id, name: r.name } };
    }
  }
  const r = one(`SELECT a.email, a.note, a.owner_id, u.discord_id, u.name FROM accounts a LEFT JOIN users u ON u.id = a.owner_id WHERE a.auth_id = ?`, authId);
  if (r) {
    const em = maskEmail(String(r.email || authId));
    const note = String(r.note || '').trim();
    return { label: note ? `${em}（${note}）` : em, ownerId: r.owner_id ? Number(r.owner_id) : null, owner: { discord_id: r.discord_id, name: r.name } };
  }
  return { label: authId.slice(0, 16), ownerId: null, owner: null };
}

export async function watchUsage(): Promise<void> {
  if (!botReady()) return;
  const t = now(), from = Number(getSetting('bot_watch_ts') || t - 10 * 60e3), to = t - SETTLE;
  if (to <= from) return;
  setSetting('bot_watch_ts', String(to));
  const save = (uid: number, streak: number, told: number) =>
    run(`INSERT INTO bot_user_alerts(user_id, err_streak, err_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET err_streak = excluded.err_streak, err_at = excluded.err_at`, uid, streak, told);
  const users = all(`SELECT DISTINCT u.user_id, us.discord_id, us.name, us.daily_limit FROM usage u JOIN users us ON us.id = u.user_id WHERE u.ts >= ? AND u.ts < ? AND us.active = 1`, from, to);
  const todayStr = dayKey(t);

  for (const u of users) {
    const uid = Number(u.user_id);
    const at = realId(u.discord_id) && !isQuiet(u.discord_id) ? `<@${u.discord_id}>` : `**${String(u.name || '—')}**`;
    const mentionList = realId(u.discord_id) && !isQuiet(u.discord_id) ? [String(u.discord_id)] : [];
    const ping = (text: string) => post(text, mentionList);
    const times = (n: number) => (n > 1 ? `（这一分钟 ${n} 次）` : '');

    // 1. 单次超大输入提醒
    const big = one(`SELECT COUNT(*) AS n, MAX(COALESCE(in_tok, in_est)) AS m, model FROM usage WHERE user_id = ? AND ts >= ? AND ts < ? AND COALESCE(in_tok, in_est) >= ?`, uid, from, to, BIG_INPUT)!;
    if (Number(big?.n)) {
      await ping(`📏 ${at} 你刚才的请求输入有 **${wan(Number(big.m))} Token**${big.model ? `（${big.model}）` : ''}${times(Number(big.n))}，上下文可能爆了。\n-# 检查一下聊天记录 / 预设是不是太长；可以在「个人中心 → 输入上限」设个上限，超了直接拦下不扣额度`);
    }

    // 2. 每日请求上限 / 预算触顶提醒（每天最多 1 次，避免持续撞墙不知情）
    const dlim = one(`SELECT COUNT(*) AS n, MAX(reason) AS reason, MAX(pool) AS pool FROM usage WHERE user_id = ? AND ts >= ? AND ts < ? AND result = 'daily_limit'`, uid, from, to)!;
    if (Number(dlim?.n)) {
      const dKey = `user_daily:${uid}`;
      const st = one('SELECT kind, notified_at FROM bot_alerts WHERE auth_id = ?', dKey);
      if (!st || st.kind !== todayStr || !st.notified_at) {
        const detail = String(dlim.reason || `今日请求已达上限${u.daily_limit ? `（${u.daily_limit} 次）` : ''}`);
        if (await ping(`🛑 ${at} 你的 **${poolDisplayName(dlim.pool)}** 请求已触及今日上限：${detail}`)) {
          run(
            'INSERT INTO bot_alerts(auth_id, kind, since, notified_at, cleared_at, closed) VALUES(?,?,?,?,NULL,0) ON CONFLICT(auth_id) DO UPDATE SET kind = excluded.kind, since = excluded.since, notified_at = excluded.notified_at, cleared_at = NULL, closed = 0',
            dKey, todayStr, t, t,
          );
        }
      }
    }

    // 3. 连续报错提醒（排除 499 客户端断开与小锅饭/AI Studio 常规额度耗尽）
    const last = all(`SELECT id, result, status, reason FROM usage WHERE user_id = ? AND ts < ? AND status != 499
      AND NOT (pool IN ('private', 'aistudio2') AND result IN ('quota', 'no_account')) ORDER BY ts DESC, id DESC LIMIT 300`, uid, to);
    const streak: any[] = [];
    for (const r of last) {
      if (r.result === 'ok') break;
      streak.push(r);
    }
    if (streak.length < STREAK) continue;
    const startId = Number(streak[streak.length - 1].id);
    const n = one('SELECT err_streak, err_at FROM bot_user_alerts WHERE user_id = ?', uid);
    const told = n?.err_streak === startId ? Number(n.err_at || 0) : 0;
    if (streak.length < told + STREAK) continue;
    const count = new Map<string, number>();
    for (const r of streak.slice(0, 20)) {
      const k = r.reason || RESULT_TEXT[r.result] || `HTTP ${r.status}`;
      count.set(k, (count.get(k) || 0) + 1);
    }
    const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, c]) => `· ${k}${c > 1 ? `（${c} 次）` : ''}`).join('\n');
    if (await ping(`🚨 ${at} 你已经连续 **${streak.length}** 次请求失败了，原因：\n${top}\n-# 看「流量日志」能找到每一次的详情`)) {
      save(uid, startId, streak.length);
    }
  }

  // 4. 单凭证短时集中爆错监控（15 分钟内同一凭证连续 >= 5 次硬失败，直接精准定位到具体凭证通知号主）
  const badAuths = all(
    `SELECT DISTINCT auth_id, pool FROM usage
     WHERE ts >= ? AND ts < ? AND auth_id IS NOT NULL AND auth_id != ''
       AND result != 'ok' AND status != 499
       AND result NOT IN ('quota', 'rate_limited', 'input_limit', 'daily_limit')`,
    from, to,
  );
  for (const ba of badAuths) {
    const aid = String(ba.auth_id);
    const pool = String(ba.pool || '');
    const recent = all(
      `SELECT result, status, reason FROM usage
       WHERE auth_id = ? AND ts >= ? AND ts < ? AND status != 499
       ORDER BY ts DESC, id DESC LIMIT 20`,
      aid, to - BURST_WINDOW, to,
    );
    const burst: any[] = [];
    for (const r of recent) {
      if (r.result === 'ok') break;
      if (['quota', 'rate_limited', 'input_limit', 'daily_limit'].includes(String(r.result))) continue;
      burst.push(r);
    }
    if (burst.length < BURST_MIN) continue;
    const bKey = `auth_burst:${aid}`;
    const st = one('SELECT notified_at FROM bot_alerts WHERE auth_id = ?', bKey);
    if (st?.notified_at && t - Number(st.notified_at) < BURST_COOLDOWN) continue;

    const info = resolveAuthLabel(aid, pool);
    if (!info.ownerId || !info.owner) continue;
    const activeOwner = one('SELECT active FROM users WHERE id = ?', info.ownerId);
    if (!activeOwner?.active) continue;

    const counts = new Map<string, number>();
    for (const r of burst) {
      const k = r.reason || RESULT_TEXT[r.result] || `HTTP ${r.status}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, c]) => `· ${k}${c > 1 ? `（${c} 次）` : ''}`).join('\n');
    const id = realId(info.owner.discord_id);
    const mention = id && !isQuiet(id) ? [id] : [];
    const msg = `🔥 ${who(info.owner)} 你的 **${poolDisplayName(pool)}** 凭证 \`${info.label}\` 近 15 分钟连续失败 **${burst.length}** 次：\n${top}\n-# 建议用 \`/我的号\` 或前往小锅饭门户检查该凭证及绑定的出口节点`;
    if (await post(msg, mention)) {
      run(
        'INSERT INTO bot_alerts(auth_id, kind, since, notified_at, cleared_at, closed) VALUES(?,?,?,?,NULL,0) ON CONFLICT(auth_id) DO UPDATE SET kind = excluded.kind, since = excluded.since, notified_at = excluded.notified_at, cleared_at = NULL, closed = 0',
        bKey, 'burst', t, t,
      );
    }
  }
}

// ---------- 用量排行榜与每日健康日报 ----------
export function leaderboard(since: number, until: number, title: string): string {
  const w = 'u.ts >= ? AND u.ts < ?', wu = `${w} AND ${notAdmin('u.')}`;
  const tot = one(`SELECT COUNT(*) AS n, SUM(u.result = 'ok') AS ok, SUM(${TOK}) AS tok, COUNT(DISTINCT u.user_id) AS users FROM usage u WHERE ${w}`, since, until)!;
  if (!Number(tot?.n)) return `${title}\n这段时间还没有人用 😴`;
  const top = (sql: string, ...a: any[]) => one(sql, since, until, ...a);
  const byUser = (extra: string, order = 'tok') => top(`SELECT us.name, us.discord_id, COUNT(*) AS n, SUM(${TOK}) AS tok FROM usage u JOIN users us ON us.id = u.user_id WHERE ${wu} ${extra} GROUP BY u.user_id ORDER BY ${order} DESC LIMIT 1`);
  const lines = [title, `全站 **${Number(tot.n).toLocaleString()}** 次请求 · **${tk(tot.tok)}** Token · 成功率 ${Math.round(Number(tot.ok) / Number(tot.n) * 100)}% · ${tot.users} 人在用`, ''];
  const king = byUser('');
  if (king) lines.push(`👑 **用量王** ${who(king)} · ${tk(king.tok)} Token`);
  const chat = byUser('', 'n');
  if (chat && chat.name !== king?.name) lines.push(`💬 **话痨** ${who(chat)} · ${Number(chat.n).toLocaleString()} 次请求`);
  const worker = top(`SELECT u.auth_id, a.email, us.name, us.discord_id, COUNT(*) AS n FROM usage u JOIN accounts a ON a.auth_id = u.auth_id LEFT JOIN users us ON us.id = u.owner_id WHERE ${w} AND u.result = 'ok' GROUP BY u.auth_id ORDER BY n DESC LIMIT 1`);
  if (worker) lines.push(`🐂 **劳模号** ${who(worker)} 的 \`${maskEmail(worker.email)}\` · 扛了 ${Number(worker.n).toLocaleString()} 次请求`);
  const owl = top(`SELECT us.name, us.discord_id, COUNT(*) AS n FROM usage u JOIN users us ON us.id = u.user_id WHERE ${wu} AND CAST(strftime('%H', u.ts / 1000, 'unixepoch', 'localtime') AS INTEGER) < 6 GROUP BY u.user_id ORDER BY n DESC LIMIT 1`);
  if (owl) lines.push(`🦉 **夜猫子** ${who(owl)} · 凌晨还发了 ${owl.n} 次请求`);
  const wall = top(`SELECT us.name, us.discord_id, COUNT(*) AS n FROM usage u JOIN users us ON us.id = u.user_id WHERE ${wu} AND u.result IN ('quota', 'no_account', 'rate_limited') GROUP BY u.user_id ORDER BY n DESC LIMIT 1`);
  if (wall && Number(wall.n) >= 10) lines.push(`🧱 **撞墙王** ${who(wall)} · 撞了 ${wall.n} 次额度墙，号该歇歇了`);
  return lines.join('\n');
}

async function dailyTick(): Promise<void> {
  const h = site.bot().dailyHour;
  if (h < 0 || !botReady()) return;
  const d = new Date();
  if (d.getHours() !== h) return;
  const key = d.toISOString().slice(0, 10) + ':' + dayStart();
  if (getSetting('bot_daily_last') === key) return;
  setSetting('bot_daily_last', key);
  let healthTail = '';
  try {
    const snap = await collectSiteHealth({ timeoutMs: 4000 });
    healthTail = '\n\n' + formatDailyHealthSummary(snap);
  } catch {}
  await post(leaderboard(now() - 86400e3, now(), `🐶 **${d.getMonth() + 1} 月 ${d.getDate()} 日 · 小锅饭日报**（过去 24 小时）`) + '\n\n' + allTimeLine() + healthTail);
}

export function allTimeLine(): string {
  const t = one(`SELECT COUNT(*) AS n, SUM(${TOK}) AS tok, COUNT(DISTINCT u.user_id) AS users, MIN(u.ts) AS first FROM usage u WHERE u.result = 'ok'`)!;
  if (!Number(t?.n)) return '';
  const f = new Date(Number(t.first));
  return `📦 **全站累计**（${f.getFullYear()}.${f.getMonth() + 1}.${f.getDate()} 起）· **${Number(t.n).toLocaleString()}** 次成功请求 · **${tk(t.tok)}** Token · ${t.users} 人用过`;
}

// ---------- /我的号 同步兼容视图（新版 /我的号 与 botchat 已使用 buildUserMonitorReport 全池视图） ----------
export function myAccounts(discordId: string, c: agm.Creds): string {
  const u = one('SELECT * FROM users WHERE discord_id = ?', discordId);
  const base = site.publicURL();
  if (!u) return `你还没登录过小锅饭${base ? `：${base}/` : ''}`;
  const rows = all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", u.id).filter((r) => c.byId.has(String(r.auth_id)));
  if (!rows.length) return `你还没有添加个人凭证${base ? `，去这里添加：${base}/` : ''}`;
  const since = dayStart();
  const out = [`**你的 ${rows.length} 个小锅饭凭证**`];
  for (const r of rows) {
    const cred = c.byId.get(String(r.auth_id))!;
    const p = accountProblem(r, cred);
    const rem = cred.nextRetryAfter ? fmtRemain(cred.nextRetryAfter) : '';
    const state = r.suspended ? '🚫 管理员挂起' : p ? `⚠️ ${p.label}` : r.sleep_at ? '💤 闲置休眠' : cred.disabled ? '⏸️ 手动停用' : rem || cred.unavailable ? `🧊 冷却中${rem ? `（剩 ${rem}）` : ''}` : '✅ 正常';
    const today = one(`SELECT COUNT(*) AS n FROM usage WHERE auth_id = ? AND ts >= ?`, r.auth_id, since)!;
    const q = cred.quota || storedQuota(r);
    const tier = q?.tier ? ` [${q.tier}]` : '';
    const note = String(cred.note || r.note || '').trim();
    out.push(`\n**${cred.email || r.email}**${note ? `（${note}）` : ''}${tier} · 🔒 小锅饭\n${state}${p ? ` — ${p.hint}${linkOf(p, r)}` : ''}`);
    const pools = poolView(q);
    if (pools.length) out.push(`📊 ${formatPoolsCompact(pools)}`);
    if (r.quota_at) out.push(`-# 额度更新于 ${new Date(r.quota_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);
    out.push(`今天 ${Number(today?.n || 0)} 次请求`);
  }
  return out.join('\n');
}

// ---------- Discord 签名回调路由 ----------
let keyCache: [string, ReturnType<typeof createPublicKey>] | null = null;
function pubKey(hex: string) {
  if (keyCache?.[0] !== hex) {
    keyCache = [hex, createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' })];
  }
  return keyCache[1];
}

export function verifySignature(hex: string, sig: string, ts: string, body: Buffer): boolean {
  if (!/^[0-9a-f]{64}$/i.test(hex) || !/^[0-9a-f]{128}$/i.test(sig) || !ts) return false;
  try {
    return verify(null, Buffer.concat([Buffer.from(ts), body]), pubKey(hex), Buffer.from(sig, 'hex'));
  } catch {
    return false;
  }
}

export async function handleInteraction(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  const key = site.bot().publicKey;
  if (!key) throw new HttpError(404, 'not_found');
  const body = await readBody(req, 64 * 1024);
  if (!verifySignature(key, String(req.headers['x-signature-ed25519'] || ''), String(req.headers['x-signature-timestamp'] || ''), body)) {
    throw new HttpError(401, 'invalid_signature');
  }
  let i: any;
  try { i = JSON.parse(body.toString('utf8')); } catch { throw new HttpError(400, 'bad_json'); }
  if (i.type === 1) return sendJSON(res, 200, { type: 1 });
  const uid = String(i.member?.user?.id || i.user?.id || '');
  const reply = (content: string, priv: boolean) => sendJSON(res, 200, { type: 4, data: { content: content.slice(0, 2000), flags: priv ? 64 : 0, allowed_mentions: { parse: [] } } });
  if (i.type !== 2 && i.type !== 3) return sendJSON(res, 200, { type: 4, data: { content: '不支持的操作', flags: 64 } });
  const guild = site.discord().guildId;
  if (guild && i.guild_id !== guild) return reply('请在服务器里使用这个命令', true);
  const sendDcPayload = (p: dcRace.HttpInteractionPayload) => {
    if (p.kind === 'raw') {
      res.writeHead(200, { 'Content-Type': p.contentType, 'Content-Length': String(p.body.length) });
      res.end(p.body);
      return;
    }
    return sendJSON(res, 200, p.body);
  };
  if (i.type === 3) {
    const cid = String(i.data?.custom_id || '');
    if (cid.startsWith('raffle:')) return sendJSON(res, 200, dcRaffle.handleComponent(i));
    if (cid.startsWith('race:')) return sendDcPayload(await dcRace.handleComponentAsync(i));
    return sendJSON(res, 200, { type: 4, data: { content: '这个按钮过期了', flags: 64 } });
  }
  const name = String(i.data?.name || '');
  if (name === '赛狗') return sendDcPayload(await dcRace.handleCommandAsync(i));
  if (name === '宠物') return sendDcPayload(await dcRace.handlePetCommandAsync(i));
  if (name === '骨头') return sendJSON(res, 200, dcBones.onWallet(i));
  if (name === '借骨头') return sendJSON(res, 200, dcBones.onBorrow(i));
  if (name === '还骨头') return sendJSON(res, 200, dcBones.onRepay(i));
  if (name === '抽奖') return sendJSON(res, 200, dcRaffle.handleCommand(i));
  if (name === '查看抽奖') return sendJSON(res, 200, dcRaffle.handleViewCommand(i));
  if (name === '彩票') return sendJSON(res, 200, dcLotto.onBuy(i));
  if (name === '我的号') {
    const poolOpt = String((i.data?.options || []).find((o: any) => o.name === '池')?.value || 'all');
    const pool = (['all', 'agm', 'aistudio2', 'vertex'].includes(poolOpt) ? poolOpt : 'all') as 'all' | 'agm' | 'aistudio2' | 'vertex';
    const text = await buildUserMonitorReport(uid, { maskEmails: false, pool, agmProblemFn: accountProblem });
    return reply(text, true);
  }
  if (name === '巡检') {
    const u = one('SELECT role FROM users WHERE discord_id = ?', uid);
    const isAdmin = u?.role === 'admin' || site.adminIds().has(uid);
    const secOpt = String((i.data?.options || []).find((o: any) => o.name === '范围')?.value || 'all');
    const pubOpt = Boolean((i.data?.options || []).find((o: any) => o.name === '公开')?.value);
    const snap = await collectSiteHealth({ timeoutMs: 2000 });
    const report = formatSiteHealthReport(snap, { admin: isAdmin, section: secOpt, maxLen: 1960 });
    return reply(report, !(isAdmin && pubOpt));
  }
  if (name === '今日榜') return reply(leaderboard(dayStart(), now(), '🐶 **今日榜**（截至现在）') + '\n\n' + allTimeLine(), false);
  if (name === '免打扰') {
    const u = one('SELECT id, bot_quiet FROM users WHERE discord_id = ?', uid);
    if (!u) return reply('你还没登录过小锅饭，机器人本来也不会 @ 你', true);
    const opt = (i.data?.options || []).find((o: any) => o.name === '开启');
    const on = typeof opt?.value === 'boolean' ? opt.value : !u.bot_quiet;
    run('UPDATE users SET bot_quiet = ? WHERE id = ?', on ? 1 : 0, u.id);
    return reply(on ? '🔕 好的，以后机器人发消息不再 @ 你（号出问题照样会在频道里说，只是写你的名字）。想恢复再用一次 /免打扰' : '🔔 已恢复：号出问题时机器人会 @ 你', true);
  }
  return reply('不认识这个命令', true);
}

export function startBot(): void {
  registerCommands().catch(() => {});
  dcRace.startRaceDc();
  dcLotto.startLottoDc();
  dcRaffle.startRaffleDc();
  const watch = () => checkAccounts().catch((e) => console.error('[bot] 凭证巡检异常:', e.message));
  setInterval(watch, 5 * 60e3).unref();
  setTimeout(watch, 90e3).unref();
  setInterval(() => dailyTick().catch((e) => console.error('[bot] 日报异常:', e.message)), 60e3).unref();
  setInterval(() => watchUsage().catch((e) => console.error('[bot] 用量监控异常:', e.message)), 60e3).unref();
}
