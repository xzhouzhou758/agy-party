// 纯 Discord 独立抽奖模块：支持 /抽奖、/查看抽奖、实时报名名单、定时自动开奖，以及单文件 / ZIP 拆分奖品的私信+按钮双保险发放。
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { config } from './config.ts';
import { all, db, one, run, tx } from './db.ts';
import * as site from './site.ts';
import { readZip } from './zip.ts';

const DAPI = 'https://discord.com/api/v10';
const ADMINISTRATOR = 8n;
export const MAX_WINNERS = 20;
export const MAX_PRIZE_BYTES = 10 * 1024 * 1024; // Discord 免费附件上限 10MB
export const MIN_DRAW_DELAY_MS = 60 * 1000;      // 最短 1 分钟后开奖
export const MAX_DRAW_DELAY_MS = 30 * 86400_000; // 最长 30 天内开奖
export const PRIZE_RETENTION_MS = 7 * 86400_000; // 奖品文件开奖后保留 7 天自动清理
const PAGE_SIZE = 20;
const REFRESH_DEBOUNCE_MS = 1500;
const TICK_MS = 15 * 1000;
const CLEANUP_MS = 60 * 60 * 1000;

/* —— 数据库表初始化与平滑列迁移 —— */
db.exec(`
CREATE TABLE IF NOT EXISTS discord_raffles (
  id TEXT PRIMARY KEY NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  prize TEXT NOT NULL,
  winner_count INTEGER NOT NULL,
  result TEXT
);
CREATE TABLE IF NOT EXISTS discord_raffle_entries (
  raffle_id TEXT NOT NULL REFERENCES discord_raffles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (raffle_id, user_id)
);
CREATE TABLE IF NOT EXISTS discord_raffle_deliveries (
  raffle_id TEXT NOT NULL REFERENCES discord_raffles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  dm_status TEXT NOT NULL DEFAULT 'pending',
  dm_error TEXT NOT NULL DEFAULT '',
  claimed_at INTEGER,
  PRIMARY KEY (raffle_id, user_id)
);
`);

function ensureColumn(table: string, col: string, ddl: string): void {
  const cols = all(`SELECT name FROM pragma_table_info('${table}')`);
  if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

ensureColumn('discord_raffles', 'short_id', 'short_id INTEGER');
ensureColumn('discord_raffles', 'message_id', 'message_id TEXT');
ensureColumn('discord_raffles', 'creator_id', "creator_id TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_raffles', 'description', "description TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_raffles', 'draw_at', 'draw_at INTEGER');
ensureColumn('discord_raffles', 'status', "status TEXT NOT NULL DEFAULT 'open'");
ensureColumn('discord_raffles', 'created_at', 'created_at INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_raffles', 'drawn_at', 'drawn_at INTEGER');
ensureColumn('discord_raffles', 'prize_mode', "prize_mode TEXT NOT NULL DEFAULT 'none'");
ensureColumn('discord_raffles', 'prize_meta', 'prize_meta TEXT');
ensureColumn('discord_raffles', 'prize_cleaned', 'prize_cleaned INTEGER NOT NULL DEFAULT 0');

ensureColumn('discord_raffle_entries', 'user_name', "user_name TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_raffle_entries', 'joined_at', 'joined_at INTEGER NOT NULL DEFAULT 0');

// 兼容旧雏形表中可能已有的已开奖行
db.exec(`
UPDATE discord_raffles SET status = 'drawn' WHERE result IS NOT NULL AND status = 'open';
CREATE INDEX IF NOT EXISTS idx_raffles_channel_status ON discord_raffles(channel_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_raffles_due ON discord_raffles(status, draw_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_raffles_short_id ON discord_raffles(short_id);
`);

/* —— 可注入运行时依赖（方便单元测试隔离网络与时间） —— */
type FetchFn = typeof fetch;
type RuntimeDeps = {
  fetch: FetchFn;
  now: () => number;
  discord: () => { botToken: string; clientId: string; guildId: string };
  prizeDir: () => string;
  allowAnyAttachmentUrl: boolean;
};

const defaultDeps: RuntimeDeps = {
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
  discord: () => site.discord(),
  prizeDir: () => join(config.dataDir, 'raffle-prizes'),
  allowAnyAttachmentUrl: false,
};
const deps: RuntimeDeps = { ...defaultDeps };

/* —— 类型定义 —— */
export type PrizeMode = 'none' | 'same' | 'split_zip';
type PrizeFileRecord = { name: string; relPath: string; size: number };
type RaffleResult = { entrants: number; winners: string[]; empty?: boolean };
type RaffleRow = {
  id: string;
  short_id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  creator_id: string;
  prize: string;
  description: string;
  winner_count: number;
  draw_at: number | null;
  status: 'open' | 'drawn' | 'cancelled';
  created_at: number;
  drawn_at: number | null;
  result: string | null;
  prize_mode: PrizeMode;
  prize_meta: string | null;
  prize_cleaned: number;
};
type EntryRow = { user_id: string; user_name: string; joined_at: number };
type DeliveryRow = {
  raffle_id: string;
  user_id: string;
  file_name: string;
  stored_path: string;
  dm_status: string;
  dm_error: string;
  claimed_at: number | null;
};

/* —— 斜杠命令定义 —— */
export const commands = [
  {
    name: '抽奖',
    description: '发起一个纯 Discord 抽奖（支持定时开奖与附件奖品自动发放）',
    type: 1,
    options: [
      { name: '奖品', description: '奖品或活动名称', type: 3, required: true, min_length: 1, max_length: 100 },
      { name: '人数', description: '中奖人数（1-20，默认 1 人）', type: 4, required: false, min_value: 1, max_value: MAX_WINNERS },
      { name: '开奖时间', description: '如 30分钟 / 2小时 / 20:30 / 11-26 20:00（不填则手动开奖）', type: 3, required: false, max_length: 40 },
      { name: '奖品文件', description: '可选：直接上传奖品文件（最大 10MB）', type: 11, required: false },
      {
        name: '发奖方式',
        description: '上传了奖品文件时生效，默认所有中奖人发同一份',
        type: 3,
        required: false,
        choices: [
          { name: '所有中奖人发同一份文件（默认）', value: 'same' },
          { name: 'ZIP 内文件一人分一份（不重复）', value: 'split_zip' },
        ],
      },
      { name: '说明', description: '可选：补充奖品说明或备注', type: 3, required: false, max_length: 300 },
    ],
  },
  {
    name: '查看抽奖',
    description: '查看当前进行中的抽奖报名名单，或回看历史抽奖记录（仅自己可见）',
    type: 1,
    options: [
      { name: '编号', description: '可选：按抽奖 #编号 查看指定场次的完整报名名单', type: 4, required: false, min_value: 1 },
      {
        name: '范围',
        description: '查看进行中或历史记录',
        type: 3,
        required: false,
        choices: [
          { name: '进行中（默认）', value: 'open' },
          { name: '历史记录', value: 'history' },
        ],
      },
    ],
  },
];

/** 保留旧导出名以兼容历史引用 */
export const command = commands[0];

/* —— 通用小工具 —— */
const noMention = { parse: [] as string[] };
const privateReply = (content: string, components: unknown[] = [], embeds: unknown[] = []) => ({
  type: 4,
  data: {
    content: content.slice(0, 2000),
    ...(embeds.length ? { embeds } : {}),
    ...(components.length ? { components } : {}),
    flags: 64,
    allowed_mentions: noMention,
  },
});

const isAdmin = (i: any): boolean => (BigInt(i.member?.permissions ?? '0') & ADMINISTRATOR) !== 0n;
const userIdOf = (i: any): string => String(i.member?.user?.id || i.user?.id || '');
const userNameOf = (i: any): string => {
  const nick = String(i.member?.nick || '').trim();
  const globalName = String(i.member?.user?.global_name || i.user?.global_name || '').trim();
  const username = String(i.member?.user?.username || i.user?.username || '').trim();
  return (nick || globalName || username || '成员').replace(/[`\n\r]/g, '').slice(0, 40);
};
const canManage = (i: any, raffle: Pick<RaffleRow, 'creator_id'>): boolean =>
  isAdmin(i) || (!!raffle.creator_id && raffle.creator_id === userIdOf(i));

/** 清洗文件名，杜绝目录穿越与非法字符 */
export function sanitizeFileName(raw: string, fallback = 'prize.bin'): string {
  const base = basename(String(raw || '').replace(/\\/g, '/'))
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!base || base === '.' || base === '..') return fallback;
  return base.slice(0, 100);
}

/** 校验 Discord 附件下载 URL 是否属于官方 CDN */
export function isAllowedAttachmentUrl(url: string): boolean {
  if (deps.allowAnyAttachmentUrl) return /^https?:\/\/\S+$/i.test(url);
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'cdn.discordapp.com' || u.hostname === 'media.discordapp.net');
  } catch {
    return false;
  }
}

/** 生成递增短编号（#1, #2, ...） */
function nextShortId(): number {
  const row = one('SELECT COALESCE(MAX(short_id), 0) AS m FROM discord_raffles');
  return Number(row?.m || 0) + 1;
}

/** 格式化本地短时间，用于报名记录展示 */
function fmtTime(ms: number): string {
  if (!ms) return '--';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function jumpLink(guildId: string, channelId: string, messageId: string | null): string {
  return messageId ? `https://discord.com/channels/${guildId}/${channelId}/${messageId}` : '';
}

function clip(s: string, max: number): string {
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : s;
}

/* —— 开奖时间解析器 —— */
export type ParsedDrawTime = { ok: true; ts: number } | { ok: false; error: string };

/**
 * 解析用户输入的开奖时间文本，返回毫秒时间戳。
 * 支持相对时长（30分钟 / 2h30m / 1天 / 纯数字分钟）与具体时间（20:30 / 今晚21点 / 明天20:00 / 11-26 20:00 / 2026-11-26 20:00）。
 */
export function parseDrawTime(raw: string, baseMs = deps.now()): ParsedDrawTime {
  const s = String(raw || '')
    .trim()
    .replace(/：/g, ':')
    .replace(/\s+/g, ' ');
  if (!s) return { ok: false, error: '开奖时间不能为空。' };

  let target: number | null = null;

  // 1. 纯数字默认按分钟处理
  if (/^\d+$/.test(s)) {
    target = baseMs + Number(s) * 60_000;
  }

  // 2. 相对时长（支持多段组合，如 1天2小时30分 / 2h30m）
  if (target === null) {
    const relRe = /^(?:(\d+)\s*(?:天|日|d))?\s*(?:(\d+)\s*(?:小时|钟头|时|h))?\s*(?:(\d+)\s*(?:分钟|分|m))?\s*(?:(\d+)\s*(?:秒钟|秒|s))?$/i;
    const m = relRe.exec(s);
    if (m && (m[1] || m[2] || m[3] || m[4])) {
      const days = Number(m[1] || 0);
      const hours = Number(m[2] || 0);
      const mins = Number(m[3] || 0);
      const secs = Number(m[4] || 0);
      target = baseMs + (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
    }
  }

  const baseDate = new Date(baseMs);
  const buildLocal = (year: number, month: number, day: number, hour: number, min: number): number | null => {
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || min < 0 || min > 59) return null;
    const d = new Date(year, month - 1, day, hour, min, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month || d.getDate() !== day) return null;
    return d.getTime();
  };

  // 3. 相对日期 + 时刻（今天/今晚/明天/明晚/后天 + 20:30 或 8点半/20点30）
  if (target === null) {
    const relDayRe = /^(今天|今日|今晚|明天|明日|明晚|后天)\s*(\d{1,2})(?::(\d{1,2})|点(?:(半)|(\d{1,2})分?)?)$/;
    const m = relDayRe.exec(s);
    if (m) {
      const word = m[1];
      const dayOffset = word.startsWith('明') ? 1 : word === '后天' ? 2 : 0;
      let hour = Number(m[2]);
      const min = m[4] ? 30 : Number(m[3] ?? m[5] ?? 0);
      if (word.endsWith('晚') && hour >= 1 && hour <= 11) hour += 12;
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayOffset, hour, min, 0, 0);
      if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) target = d.getTime();
    }
  }

  // 4. 仅时刻（20:30 / 21点 / 21点半），今天已过则自动顺延到明天
  if (target === null) {
    const timeOnlyRe = /^(\d{1,2})(?::(\d{1,2})|点(?:(半)|(\d{1,2})分?)?)$/;
    const m = timeOnlyRe.exec(s);
    if (m) {
      const hour = Number(m[1]);
      const min = m[3] ? 30 : Number(m[2] ?? m[4] ?? 0);
      let ts = buildLocal(baseDate.getFullYear(), baseDate.getMonth() + 1, baseDate.getDate(), hour, min);
      if (ts !== null) {
        if (ts <= baseMs + 30_000) {
          const next = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + 1, hour, min, 0, 0);
          ts = next.getTime();
        }
        target = ts;
      }
    }
  }

  // 5. 完整/月日日期 + 时刻（2026-11-26 20:00 / 11-26 20:00 / 11月26日 20点30）
  if (target === null) {
    const dateTimeRe = /^(?:(\d{4})[-/年])?(\d{1,2})[-/月](\d{1,2})[日号]?\s+(\d{1,2})(?::(\d{1,2})|点(?:(半)|(\d{1,2})分?)?)$/;
    const m = dateTimeRe.exec(s);
    if (m) {
      const year = m[1] ? Number(m[1]) : baseDate.getFullYear();
      const month = Number(m[2]);
      const day = Number(m[3]);
      const hour = Number(m[4]);
      const min = m[6] ? 30 : Number(m[5] ?? m[7] ?? 0);
      let ts = buildLocal(year, month, day, hour, min);
      // 没写年份且今年该日期已过去超过 1 天，按跨年顺延到明年（如 12 月设 1 月 1 日）
      if (ts !== null && !m[1] && ts < baseMs - 86400_000) {
        ts = buildLocal(year + 1, month, day, hour, min);
      }
      target = ts;
    }
  }

  if (target === null || !Number.isFinite(target)) {
    return {
      ok: false,
      error: '无法识别开奖时间，请用如 `30分钟`、`2小时`、`20:30`、`明天 20:00` 或 `11-26 20:00` 的格式。',
    };
  }
  if (target < baseMs + MIN_DRAW_DELAY_MS) {
    return { ok: false, error: '开奖时间至少需要设在 1 分钟以后。' };
  }
  if (target > baseMs + MAX_DRAW_DELAY_MS) {
    return { ok: false, error: '开奖时间不能超过 30 天以后。' };
  }
  return { ok: true, ts: target };
}

/* —— 数据读取辅助 —— */
function getRaffle(id: string): RaffleRow | undefined {
  return one('SELECT * FROM discord_raffles WHERE id = ?', id) as RaffleRow | undefined;
}

function getEntries(raffleId: string): EntryRow[] {
  return all(
    'SELECT user_id, user_name, joined_at FROM discord_raffle_entries WHERE raffle_id = ? ORDER BY joined_at ASC, rowid ASC',
    raffleId,
  ) as EntryRow[];
}

function countEntries(raffleId: string): number {
  return Number(one('SELECT COUNT(*) AS c FROM discord_raffle_entries WHERE raffle_id = ?', raffleId)?.c || 0);
}

function parseResult(raw: string | null): RaffleResult | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RaffleResult;
  } catch {
    return null;
  }
}

function parsePrizeFiles(raw: string | null): PrizeFileRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.files) ? (parsed.files as PrizeFileRecord[]) : [];
  } catch {
    return [];
  }
}

/* —— 频道卡片与名单渲染 —— */
export function renderRaffleCard(raffle: RaffleRow, entrantCount: number) {
  const prizeLabel = raffle.prize_mode === 'split_zip'
    ? '已托管（ZIP 拆分 · 一人一份，开奖自动私信 + 按钮兜底）'
    : raffle.prize_mode === 'same'
      ? '已托管（开奖自动私信发放 + 按钮兜底领取）'
      : '';

  if (raffle.status === 'open') {
    const lines: string[] = [];
    if (raffle.description) lines.push(raffle.description, '');
    lines.push(`🎯 中奖名额：**${raffle.winner_count}** 人 · 已报名：**${entrantCount}** 人`);
    if (raffle.draw_at) {
      const sec = Math.floor(raffle.draw_at / 1000);
      lines.push(`⏰ 开奖时间：<t:${sec}:F>（<t:${sec}:R>）`);
    } else {
      lines.push('⏰ 开奖方式：手动开奖');
    }
    if (prizeLabel) lines.push(`📦 奖品文件：${prizeLabel}`);
    lines.push(`👤 发起人：${raffle.creator_id ? `<@${raffle.creator_id}>` : '管理员'} · 编号：**#${raffle.short_id}**`);

    return {
      content: '',
      embeds: [{
        title: `🎁 抽奖 · ${raffle.prize}`,
        description: lines.join('\n'),
        color: 0x5865f2,
        footer: { text: '点击下方按钮报名或取消；名单实时更新' },
      }],
      components: [{
        type: 1,
        components: [
          { type: 2, style: 1, label: '报名 / 取消', custom_id: `raffle:toggle:${raffle.id}` },
          { type: 2, style: 2, label: `报名名单 (${entrantCount})`, custom_id: `raffle:list:${raffle.id}:0` },
          { type: 2, style: 3, label: '立即开奖', custom_id: `raffle:draw:${raffle.id}` },
          { type: 2, style: 4, label: '取消', custom_id: `raffle:cancel:${raffle.id}` },
        ],
      }],
      allowed_mentions: noMention,
    };
  }

  if (raffle.status === 'cancelled') {
    const lines = [
      ...(raffle.description ? [raffle.description, ''] : []),
      `本轮抽奖已取消（原报名 ${entrantCount} 人）。`,
      `👤 发起人：${raffle.creator_id ? `<@${raffle.creator_id}>` : '管理员'} · 编号：**#${raffle.short_id}**`,
    ];
    return {
      content: '',
      embeds: [{
        title: `🚫 抽奖已取消 · ${raffle.prize}`,
        description: lines.join('\n'),
        color: 0x94a3b8,
      }],
      components: entrantCount > 0 ? [{
        type: 1,
        components: [
          { type: 2, style: 2, label: `报名名单 (${entrantCount})`, custom_id: `raffle:list:${raffle.id}:0` },
        ],
      }] : [],
      allowed_mentions: noMention,
    };
  }

  // status === 'drawn'
  const res = parseResult(raffle.result) || { entrants: entrantCount, winners: [] };
  const drawnSec = raffle.drawn_at ? Math.floor(raffle.drawn_at / 1000) : 0;
  const lines: string[] = [];
  if (raffle.description) lines.push(raffle.description, '');
  if (!res.winners.length) {
    lines.push('⏰ 已到达开奖时间，因无人报名本轮流拍。');
  } else {
    lines.push(`共 **${res.entrants}** 人报名，**${res.winners.length}** 人中奖：`);
    lines.push(`🏆 中奖名单：${res.winners.map((uid) => `<@${uid}>`).join('、')}`);
    if (raffle.prize_mode !== 'none') {
      lines.push(raffle.prize_cleaned
        ? '📦 奖品文件：已过保存期自动清理'
        : '📦 奖品文件：已尝试私信发送，若未收到请中奖者点击下方「领取奖品」私密获取');
    }
  }
  if (drawnSec) lines.push(`🕒 开奖时间：<t:${drawnSec}:F>`);
  lines.push(`👤 发起人：${raffle.creator_id ? `<@${raffle.creator_id}>` : '管理员'} · 编号：**#${raffle.short_id}**`);

  const buttons: unknown[] = [
    { type: 2, style: 2, label: `报名名单 (${res.entrants})`, custom_id: `raffle:list:${raffle.id}:0` },
  ];
  if (res.winners.length > 0 && raffle.prize_mode !== 'none' && !raffle.prize_cleaned) {
    buttons.push({ type: 2, style: 3, label: '领取奖品', custom_id: `raffle:claim:${raffle.id}` });
  }

  return {
    content: '',
    embeds: [{
      title: `🎉 已开奖 · ${raffle.prize}`,
      description: lines.join('\n'),
      color: res.winners.length ? 0x22c55e : 0xf59e0b,
    }],
    components: [{ type: 1, components: buttons }],
    allowed_mentions: noMention,
  };
}

/** 渲染分页报名名单（仅查看者本人可见） */
function renderEntryListPayload(raffle: RaffleRow, pageInput: number, extraHeader = '') {
  const entries = getEntries(raffle.id);
  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, pageInput), totalPages - 1);
  const slice = entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const statusText = raffle.status === 'open'
    ? (raffle.draw_at ? `进行中 · <t:${Math.floor(raffle.draw_at / 1000)}:R>开奖` : '进行中 · 手动开奖')
    : raffle.status === 'drawn' ? '已开奖' : '已取消';

  const lines: string[] = [];
  if (extraHeader) lines.push(extraHeader, '');
  lines.push(`**#${raffle.short_id} ${clip(raffle.prize, 60)}**（${statusText} · 名额 ${raffle.winner_count} 人 · 共 ${entries.length} 人报名）`);

  if (raffle.status === 'drawn') {
    const res = parseResult(raffle.result);
    if (res?.winners.length) {
      lines.push(`🏆 中奖名单：${res.winners.map((uid) => `<@${uid}>`).join('、')}`);
    }
  }

  lines.push('');
  if (!slice.length) {
    lines.push('目前还没有人报名。');
  } else {
    for (let idx = 0; idx < slice.length; idx++) {
      const e = slice[idx];
      const rank = page * PAGE_SIZE + idx + 1;
      const nameTag = e.user_name ? `（${clip(e.user_name, 20)}）` : '';
      lines.push(`${rank}. <@${e.user_id}>${nameTag} · ${fmtTime(e.joined_at)}`);
    }
  }
  if (totalPages > 1) lines.push('', `第 ${page + 1} / ${totalPages} 页`);

  const components: unknown[] = [];
  if (totalPages > 1) {
    components.push({
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `raffle:listpage:${raffle.id}:${page - 1}`, disabled: page <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `raffle:listpage:${raffle.id}:${page + 1}`, disabled: page >= totalPages - 1 },
      ],
    });
  }

  return { content: lines.join('\n').slice(0, 2000), components, flags: 64, allowed_mentions: noMention };
}

/* —— Discord REST 封装 —— */
async function botFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  const token = deps.discord().botToken;
  if (!token) return null;
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bot ' + token);
  try {
    return await deps.fetch(`${DAPI}${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    console.error('[raffle-dc] REST 请求异常:', path, (e as Error).message);
    return null;
  }
}

async function editChannelMessage(channelId: string, messageId: string, body: unknown): Promise<boolean> {
  const r = await botFetch(`/channels/${channelId}/messages/${messageId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r || !r.ok) {
    if (r) console.error('[raffle-dc] 更新消息失败:', r.status, (await r.text().catch(() => '')).slice(0, 200));
    return false;
  }
  return true;
}

async function postChannelMessage(channelId: string, body: unknown): Promise<string> {
  const r = await botFetch(`/channels/${channelId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r || !r.ok) {
    if (r) console.error('[raffle-dc] 发送频道消息失败:', r.status, (await r.text().catch(() => '')).slice(0, 200));
    return '';
  }
  const j: any = await r.json().catch(() => null);
  return String(j?.id || '');
}

async function editWebhookOriginal(appId: string, token: string, body: unknown | FormData): Promise<any> {
  const isForm = body instanceof FormData;
  try {
    const r = await deps.fetch(`${DAPI}/webhooks/${appId}/${token}/messages/@original`, {
      method: 'PATCH',
      headers: isForm ? undefined : { 'Content-Type': 'application/json' },
      body: isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) {
      console.error('[raffle-dc] 编辑交互原消息失败:', r.status, (await r.text().catch(() => '')).slice(0, 200));
      return null;
    }
    return await r.json().catch(() => null);
  } catch (e) {
    console.error('[raffle-dc] 编辑交互原消息异常:', (e as Error).message);
    return null;
  }
}

async function deleteWebhookOriginal(appId: string, token: string): Promise<void> {
  try {
    await deps.fetch(`${DAPI}/webhooks/${appId}/${token}/messages/@original`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* ignore */ }
}

async function postWebhookFollowup(appId: string, token: string, body: unknown): Promise<void> {
  try {
    await deps.fetch(`${DAPI}/webhooks/${appId}/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error('[raffle-dc] 发送交互追评失败:', (e as Error).message);
  }
}

/** 从已发出的同步回复里异步抓取 message_id 存库，确保定时开奖与人数刷新能找到卡片 */
async function adoptMessageId(raffleId: string, appId: string, token: string): Promise<void> {
  if (!appId || !token) return;
  for (let k = 0; k < 3; k++) {
    try {
      const r = await deps.fetch(`${DAPI}/webhooks/${appId}/${token}/messages/@original`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j: any = await r.json().catch(() => null);
        if (j?.id) {
          run("UPDATE discord_raffles SET message_id = ? WHERE id = ? AND (message_id IS NULL OR message_id = '')", String(j.id), raffleId);
          return;
        }
      }
    } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 1000));
  }
}

/* —— 卡片刷新防抖（避免多人同时点报名触发限流） —— */
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
function scheduleCardRefresh(raffleId: string): void {
  if (refreshTimers.has(raffleId)) return;
  const t = setTimeout(() => {
    refreshTimers.delete(raffleId);
    const raffle = getRaffle(raffleId);
    if (!raffle || !raffle.message_id || raffle.status !== 'open') return;
    editChannelMessage(raffle.channel_id, raffle.message_id, renderRaffleCard(raffle, countEntries(raffleId))).catch(() => {});
  }, REFRESH_DEBOUNCE_MS);
  t.unref?.();
  refreshTimers.set(raffleId, t);
}

/* —— 奖品文件下载、落盘与自动清理 —— */
function rafflePrizeDir(raffleId: string): string {
  const root = resolve(deps.prizeDir());
  const dir = resolve(root, sanitizeFileName(raffleId, 'invalid'));
  if (!dir.startsWith(root + '/') && dir !== root) throw new Error('非法奖品目录路径');
  return dir;
}

function resolvePrizePath(raffleId: string, relPath: string): string {
  const dir = rafflePrizeDir(raffleId);
  const full = resolve(dir, relPath);
  if (!full.startsWith(dir + '/')) throw new Error('非法奖品文件路径');
  return full;
}

/** 安全下载附件（强制校验 URL 白名单与最大 10MB 字节上限） */
async function downloadAttachment(url: string): Promise<Buffer> {
  if (!isAllowedAttachmentUrl(url)) throw new Error('附件地址不在允许范围内');
  const r = await deps.fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`下载附件失败（HTTP ${r.status}）`);
  const lenHeader = Number(r.headers.get('content-length') || 0);
  if (lenHeader > MAX_PRIZE_BYTES) throw new Error('附件大小超过 10MB 上限');
  if (!r.body) {
    const ab = await r.arrayBuffer();
    if (ab.byteLength > MAX_PRIZE_BYTES) throw new Error('附件大小超过 10MB 上限');
    return Buffer.from(ab);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of r.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_PRIZE_BYTES) throw new Error('附件大小超过 10MB 上限');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, total);
}

/** 保存附件到容器私有目录，split_zip 模式同时解包校验数量 */
async function storePrizeAttachment(
  raffleId: string,
  att: { url: string; filename: string; size: number },
  mode: PrizeMode,
  winnerCount: number,
): Promise<PrizeFileRecord[]> {
  const buf = await downloadAttachment(att.url);
  const dir = rafflePrizeDir(raffleId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    if (mode === 'split_zip') {
      const rawEntries = readZip(buf, 50, MAX_PRIZE_BYTES).filter((e) => {
        const clean = sanitizeFileName(e.name, '');
        return !!clean && clean !== '.DS_Store' && !clean.startsWith('._');
      });
      if (rawEntries.length < winnerCount) {
        throw new Error(`ZIP 压缩包内只有 ${rawEntries.length} 个有效文件，少于设定的中奖人数（${winnerCount} 人）。`);
      }
      const files: PrizeFileRecord[] = [];
      for (let idx = 0; idx < rawEntries.length; idx++) {
        const entry = rawEntries[idx];
        const safeName = sanitizeFileName(entry.name, `prize_${idx + 1}.bin`);
        const relPath = `${idx}_${safeName}`;
        writeFileSync(resolvePrizePath(raffleId, relPath), entry.data, { mode: 0o600 });
        files.push({ name: safeName, relPath, size: entry.data.byteLength });
      }
      return files;
    }

    const safeName = sanitizeFileName(att.filename, 'prize.bin');
    const relPath = `0_${safeName}`;
    writeFileSync(resolvePrizePath(raffleId, relPath), buf, { mode: 0o600 });
    return [{ name: safeName, relPath, size: buf.byteLength }];
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

/** 清理单场抽奖对应的磁盘奖品文件 */
export function cleanupRaffleFiles(raffleId: string): void {
  try {
    rmSync(rafflePrizeDir(raffleId), { recursive: true, force: true });
  } catch (e) {
    console.error('[raffle-dc] 清理奖品目录失败:', raffleId, (e as Error).message);
  }
  run('UPDATE discord_raffles SET prize_cleaned = 1 WHERE id = ?', raffleId);
}

/** 定期清理已取消或开奖满 7 天的奖品文件 */
export function cleanupExpiredPrizes(nowMs = deps.now()): number {
  const cutoff = nowMs - PRIZE_RETENTION_MS;
  const rows = all(
    `SELECT id FROM discord_raffles
     WHERE prize_mode != 'none' AND prize_cleaned = 0
       AND (status = 'cancelled' OR (status = 'drawn' AND drawn_at IS NOT NULL AND drawn_at <= ?))`,
    cutoff,
  );
  for (const row of rows) cleanupRaffleFiles(String(row.id));
  return rows.length;
}

/* —— 公平洗牌与开奖事务 —— */
function shufflePick<T>(items: T[], count: number): T[] {
  const copy = [...items];
  const take = Math.min(count, copy.length);
  const out: T[] = [];
  for (let i = 0; i < take; i++) {
    const j = i + randomInt(copy.length - i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
    out.push(copy[i]);
  }
  return out;
}

type FinalizeOutcome = {
  raffle: RaffleRow;
  result: RaffleResult;
  deliveries: DeliveryRow[];
  alreadyDrawn: boolean;
};

/**
 * 原子完成一场抽奖的抽签与奖品文件分配（防并发重复开奖）。
 * allowEmpty=true 时允许 0 人报名直接流拍（供定时到点开奖使用）。
 */
export function finalizeRaffle(raffleId: string, allowEmpty: boolean): FinalizeOutcome | null {
  return tx(() => {
    const raffle = getRaffle(raffleId);
    if (!raffle || raffle.status === 'cancelled') return null;
    if (raffle.status === 'drawn') {
      const result = parseResult(raffle.result) || { entrants: 0, winners: [] };
      const deliveries = all('SELECT * FROM discord_raffle_deliveries WHERE raffle_id = ?', raffleId) as DeliveryRow[];
      return { raffle, result, deliveries, alreadyDrawn: true };
    }

    const entrants = getEntries(raffleId).map((e) => e.user_id);
    if (!entrants.length && !allowEmpty) return null;

    const winners = shufflePick(entrants, Number(raffle.winner_count));
    const result: RaffleResult = { entrants: entrants.length, winners, ...(winners.length ? {} : { empty: true }) };
    const ts = deps.now();

    run(
      "UPDATE discord_raffles SET status = 'drawn', drawn_at = ?, result = ? WHERE id = ? AND status = 'open'",
      ts,
      JSON.stringify(result),
      raffleId,
    );

    const deliveries: DeliveryRow[] = [];
    if (winners.length > 0 && raffle.prize_mode !== 'none') {
      const files = parsePrizeFiles(raffle.prize_meta);
      if (files.length > 0) {
        const assigned = raffle.prize_mode === 'split_zip'
          ? shufflePick(files, winners.length)
          : winners.map(() => files[0]);
        for (let idx = 0; idx < winners.length; idx++) {
          const file = assigned[idx];
          if (!file) continue;
          const uid = winners[idx];
          run(
            `INSERT OR IGNORE INTO discord_raffle_deliveries (raffle_id, user_id, file_name, stored_path, dm_status, dm_error)
             VALUES (?, ?, ?, ?, 'pending', '')`,
            raffleId,
            uid,
            file.name,
            file.relPath,
          );
          deliveries.push({
            raffle_id: raffleId,
            user_id: uid,
            file_name: file.name,
            stored_path: file.relPath,
            dm_status: 'pending',
            dm_error: '',
            claimed_at: null,
          });
        }
      }
    }

    const updated = getRaffle(raffleId)!;
    return { raffle: updated, result, deliveries, alreadyDrawn: false };
  });
}

/* —— 私信自动发奖与开奖公告 —— */
function buildFileFormData(payload: Record<string, unknown>, fileName: string, fileBuf: Buffer): FormData {
  const fd = new FormData();
  fd.append('payload_json', JSON.stringify(payload));
  fd.append('files[0]', new Blob([Uint8Array.from(fileBuf)]), fileName);
  return fd;
}

/** 尝试通过 Discord 私信给单个中奖人发送奖品文件 */
async function sendPrizeDM(raffle: RaffleRow, delivery: DeliveryRow): Promise<boolean> {
  const fullPath = resolvePrizePath(raffle.id, delivery.stored_path);
  if (!existsSync(fullPath)) {
    run("UPDATE discord_raffle_deliveries SET dm_status = 'failed', dm_error = ? WHERE raffle_id = ? AND user_id = ?",
      'file_missing', raffle.id, delivery.user_id);
    return false;
  }

  const dmRes = await botFetch('/users/@me/channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient_id: delivery.user_id }),
  });
  if (!dmRes || !dmRes.ok) {
    const err = dmRes ? `dm_channel_${dmRes.status}` : 'dm_network_error';
    run("UPDATE discord_raffle_deliveries SET dm_status = 'failed', dm_error = ? WHERE raffle_id = ? AND user_id = ?",
      err, raffle.id, delivery.user_id);
    return false;
  }
  const dmJson: any = await dmRes.json().catch(() => null);
  const dmChannelId = String(dmJson?.id || '');
  if (!dmChannelId) {
    run("UPDATE discord_raffle_deliveries SET dm_status = 'failed', dm_error = 'dm_no_channel' WHERE raffle_id = ? AND user_id = ?",
      raffle.id, delivery.user_id);
    return false;
  }

  const buf = readFileSync(fullPath);
  const fd = buildFileFormData({
    content: `🎉 恭喜你在抽奖 **#${raffle.short_id} ${raffle.prize}** 中获奖！\n你的奖品文件已附在本条消息下方（也可在原抽奖卡片点「领取奖品」重新获取，保留 7 天）。`,
  }, delivery.file_name, buf);

  const msgRes = await botFetch(`/channels/${dmChannelId}/messages`, { method: 'POST', body: fd });
  if (!msgRes || !msgRes.ok) {
    const errText = msgRes ? `dm_send_${msgRes.status}` : 'dm_send_network';
    run("UPDATE discord_raffle_deliveries SET dm_status = 'failed', dm_error = ? WHERE raffle_id = ? AND user_id = ?",
      errText, raffle.id, delivery.user_id);
    return false;
  }
  run("UPDATE discord_raffle_deliveries SET dm_status = 'sent', dm_error = '' WHERE raffle_id = ? AND user_id = ?",
    raffle.id, delivery.user_id);
  return true;
}

/** 开奖后发送频道公告（真正 @ 中奖人）并异步私信发奖品文件 */
async function broadcastAndDeliver(outcome: FinalizeOutcome, updateCard: boolean): Promise<void> {
  const { raffle, result, deliveries } = outcome;
  if (updateCard && raffle.message_id) {
    await editChannelMessage(raffle.channel_id, raffle.message_id, renderRaffleCard(raffle, result.entrants));
  }

  if (!result.winners.length) {
    if (raffle.prize_mode !== 'none') cleanupRaffleFiles(raffle.id);
    await postChannelMessage(raffle.channel_id, {
      content: `⏰ 抽奖 **#${raffle.short_id} ${raffle.prize}** 已到开奖时间，因无人报名本轮流拍。`,
      allowed_mentions: noMention,
    });
    return;
  }

  const mentions = result.winners.map((uid) => `<@${uid}>`).join(' ');
  const fileTip = raffle.prize_mode !== 'none'
    ? '\n📦 奖品文件正在通过私信自动发送；如果因隐私设置没收到私信，请直接点击抽奖卡片上的 **「领取奖品」** 按钮私密领取。'
    : '';
  await postChannelMessage(raffle.channel_id, {
    content: `🎉 **抽奖开奖 · #${raffle.short_id} ${raffle.prize}**\n共 ${result.entrants} 人报名，恭喜 ${mentions} 中奖！${fileTip}`,
    allowed_mentions: { parse: [], users: result.winners },
  });

  if (deliveries.length) {
    for (const d of deliveries) {
      await sendPrizeDM(raffle, d).catch((e) => console.error('[raffle-dc] DM 发奖异常:', (e as Error).message));
    }
  }
}

/* —— 定时自动开奖扫描 —— */
const processingDue = new Set<string>();
export async function processDueRaffles(nowMs = deps.now()): Promise<number> {
  const due = all(
    "SELECT id FROM discord_raffles WHERE status = 'open' AND draw_at IS NOT NULL AND draw_at <= ?",
    nowMs,
  );
  let count = 0;
  for (const row of due) {
    const id = String(row.id);
    if (processingDue.has(id)) continue;
    processingDue.add(id);
    try {
      const outcome = finalizeRaffle(id, true);
      if (outcome && !outcome.alreadyDrawn) {
        count++;
        await broadcastAndDeliver(outcome, true);
      }
    } catch (e) {
      console.error('[raffle-dc] 自动开奖失败:', id, (e as Error).message);
    } finally {
      processingDue.delete(id);
    }
  }
  return count;
}

let started = false;
/** 启动定时自动开奖与过期奖品文件清理任务 */
export function startRaffleDc(): void {
  if (started) return;
  started = true;
  setInterval(() => {
    processDueRaffles().catch((e) => console.error('[raffle-dc] 定时扫描异常:', (e as Error).message));
  }, TICK_MS).unref();
  setInterval(() => {
    try { cleanupExpiredPrizes(); } catch (e) { console.error('[raffle-dc] 清理任务异常:', (e as Error).message); }
  }, CLEANUP_MS).unref();
  // 启动后快速补扫一次，防止容器重启期间错过的定时抽奖久等
  setTimeout(() => {
    processDueRaffles().catch(() => {});
    try { cleanupExpiredPrizes(); } catch { /* ignore */ }
  }, 3000).unref();
}

/* —— 交互处理：/抽奖 —— */
export function handleCommand(i: any): any {
  const creatorIdCheck = userIdOf(i);
  if (!i.guild_id || !i.channel_id || !creatorIdCheck) {
    return privateReply('请在服务器频道内发起抽奖。');
  }
  if (!isAdmin(i)) {
    const openMine = Number(one("SELECT COUNT(*) AS c FROM discord_raffles WHERE guild_id = ? AND creator_id = ? AND status = 'open'", String(i.guild_id), creatorIdCheck)?.c || 0);
    if (openMine >= 3) return privateReply('你当前已有 3 场进行中的抽奖，请先结束或取消后再发起新的。');
  }
  const options = new Map<string, unknown>((i.data?.options ?? []).map((o: any) => [o.name, o.value]));
  const prize = String(options.get('奖品') ?? '').replace(/\s+/g, ' ').trim();
  const count = Number(options.get('人数') ?? 1);
  const timeRaw = String(options.get('开奖时间') ?? '').trim();
  const desc = String(options.get('说明') ?? '').trim().slice(0, 300);
  const attId = options.get('奖品文件') ? String(options.get('奖品文件')) : '';
  const modeOpt = String(options.get('发奖方式') ?? 'same');

  if (!prize || prize.length > 100 || !Number.isInteger(count) || count < 1 || count > MAX_WINNERS) {
    return privateReply(`请输入 1–100 字的奖品名称，中奖人数可填 1–${MAX_WINNERS}。`);
  }

  let drawAt: number | null = null;
  if (timeRaw) {
    const parsed = parseDrawTime(timeRaw);
    if (!parsed.ok) return privateReply(`❌ ${parsed.error}`);
    drawAt = parsed.ts;
  }

  const creatorId = userIdOf(i);
  const appId = String(i.application_id || deps.discord().clientId || '');
  const token = String(i.token || '');

  // 无附件：直接同步落库并立即发出抽奖卡片
  if (!attId) {
    const raffle = tx(() => {
      const shortId = nextShortId();
      const createdAt = deps.now();
      run(
        `INSERT INTO discord_raffles (id, short_id, guild_id, channel_id, creator_id, prize, description, winner_count, draw_at, status, created_at, prize_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 'none')`,
        String(i.id), shortId, String(i.guild_id), String(i.channel_id), creatorId, prize, desc, count, drawAt, createdAt,
      );
      return getRaffle(String(i.id))!;
    });
    if (appId && token) {
      setTimeout(() => adoptMessageId(raffle.id, appId, token).catch(() => {}), 300).unref?.();
    }
    return { type: 4, data: renderRaffleCard(raffle, 0) };
  }

  // 有附件：先同步校验附件元信息，再延迟响应后台下载落盘
  const att = i.data?.resolved?.attachments?.[attId];
  if (!att || !att.url) return privateReply('❌ 未能读取上传的奖品文件，请重试。');
  const fileSize = Number(att.size || 0);
  const fileName = String(att.filename || 'prize.bin');
  if (fileSize <= 0 || fileSize > MAX_PRIZE_BYTES) {
    return privateReply('❌ 奖品文件大小需在 10MB 以内。');
  }
  if (!isAllowedAttachmentUrl(String(att.url))) {
    return privateReply('❌ 附件来源异常，已拒绝处理。');
  }
  const prizeMode: PrizeMode = modeOpt === 'split_zip' ? 'split_zip' : 'same';
  if (prizeMode === 'split_zip' && !fileName.toLowerCase().endsWith('.zip')) {
    return privateReply('❌ 选择「ZIP 内文件一人分一份」时，必须上传 `.zip` 压缩包。');
  }

  const raffleId = String(i.id);
  const guildId = String(i.guild_id);
  const channelId = String(i.channel_id);

  // 后台完成附件下载、解包、入库并更新占位卡片
  const task = (async () => {
    try {
      const files = await storePrizeAttachment(
        raffleId,
        { url: String(att.url), filename: fileName, size: fileSize },
        prizeMode,
        count,
      );
      const raffle = tx(() => {
        const shortId = nextShortId();
        const createdAt = deps.now();
        run(
          `INSERT INTO discord_raffles (id, short_id, guild_id, channel_id, creator_id, prize, description, winner_count, draw_at, status, created_at, prize_mode, prize_meta)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
          raffleId, shortId, guildId, channelId, creatorId, prize, desc, count, drawAt, createdAt,
          prizeMode, JSON.stringify({ originalName: sanitizeFileName(fileName), files }),
        );
        return getRaffle(raffleId)!;
      });
      const msg = await editWebhookOriginal(appId, token, renderRaffleCard(raffle, 0));
      if (msg?.id) run('UPDATE discord_raffles SET message_id = ? WHERE id = ?', String(msg.id), raffleId);
    } catch (e) {
      cleanupRaffleFiles(raffleId);
      await deleteWebhookOriginal(appId, token);
      await postWebhookFollowup(appId, token, {
        content: `❌ 发起抽奖失败：${(e as Error).message || '附件处理异常'}`,
        flags: 64,
        allowed_mentions: noMention,
      });
    }
  })();
  pendingTasks.add(task);
  task.finally(() => pendingTasks.delete(task));

  return { type: 5 };
}

/* —— 交互处理：/查看抽奖 —— */
export function handleViewCommand(i: any): any {
  if (!i.guild_id || !i.channel_id) return privateReply('请在服务器频道内使用此命令。');
  const options = new Map<string, unknown>((i.data?.options ?? []).map((o: any) => [o.name, o.value]));
  const shortId = options.get('编号') != null ? Number(options.get('编号')) : null;
  const scope = String(options.get('范围') ?? 'open');

  // 1. 按编号精准查询
  if (shortId !== null) {
    const raffle = one(
      'SELECT * FROM discord_raffles WHERE guild_id = ? AND short_id = ?',
      String(i.guild_id), shortId,
    ) as RaffleRow | undefined;
    if (!raffle) return privateReply(`未找到编号 **#${shortId}** 的抽奖记录。`);
    return { type: 4, data: renderEntryListPayload(raffle, 0) };
  }

  // 2. 查看历史记录
  if (scope === 'history') {
    const rows = all(
      `SELECT * FROM discord_raffles WHERE guild_id = ? AND channel_id = ? AND status != 'open'
       ORDER BY COALESCE(drawn_at, created_at) DESC LIMIT 8`,
      String(i.guild_id), String(i.channel_id),
    ) as RaffleRow[];
    if (!rows.length) return privateReply('当前频道还没有历史抽奖记录。');
    const lines = ['📜 **本频道最近抽奖历史**（可用 `/查看抽奖 编号:数字` 查完整报名名单）', ''];
    for (const r of rows) {
      const res = parseResult(r.result);
      const count = res ? res.entrants : countEntries(r.id);
      const tag = r.status === 'cancelled'
        ? '已取消'
        : res?.winners.length
          ? `中奖：${res.winners.map((u) => `<@${u}>`).join('、')}`
          : '无人报名流拍';
      const timeStr = r.drawn_at ? `<t:${Math.floor(r.drawn_at / 1000)}:d>` : fmtTime(r.created_at);
      lines.push(`• **#${r.short_id}** ${clip(r.prize, 36)} · ${count} 人报名 · ${tag} · ${timeStr}`);
    }
    return privateReply(lines.join('\n'));
  }

  // 3. 默认：查看当前进行中抽奖 + 最新一场的报名名单
  const openRows = all(
    `SELECT * FROM discord_raffles WHERE guild_id = ? AND channel_id = ? AND status = 'open'
     ORDER BY created_at DESC LIMIT 5`,
    String(i.guild_id), String(i.channel_id),
  ) as RaffleRow[];

  if (!openRows.length) {
    const recent = all(
      `SELECT * FROM discord_raffles WHERE guild_id = ? AND channel_id = ? AND status != 'open'
       ORDER BY COALESCE(drawn_at, created_at) DESC LIMIT 5`,
      String(i.guild_id), String(i.channel_id),
    ) as RaffleRow[];
    if (!recent.length) return privateReply('当前频道没有进行中的抽奖。');
    const lines = ['当前频道没有进行中的抽奖。以下是最近几场记录：', ''];
    for (const r of recent) {
      const res = parseResult(r.result);
      const count = res ? res.entrants : countEntries(r.id);
      const tag = r.status === 'cancelled'
        ? '已取消'
        : res?.winners.length
          ? `中奖：${res.winners.map((u) => `<@${u}>`).join('、')}`
          : '流拍';
      lines.push(`• **#${r.short_id}** ${clip(r.prize, 36)} · ${count} 人报名 · ${tag}`);
    }
    lines.push('', '提示：输入 `/查看抽奖 编号:数字` 可回看某场完整报名名单。');
    return privateReply(lines.join('\n'));
  }

  let header = '';
  if (openRows.length > 1) {
    const summary = openRows.map((r) => {
      const c = countEntries(r.id);
      const due = r.draw_at ? `<t:${Math.floor(r.draw_at / 1000)}:R>开奖` : '手动开奖';
      const link = jumpLink(r.guild_id, r.channel_id, r.message_id);
      return `• **#${r.short_id}** ${clip(r.prize, 32)}（${c} 人报名 · ${due}）${link ? ` [直达](${link})` : ''}`;
    });
    header = `📌 **本频道有 ${openRows.length} 场进行中的抽奖**（可用 \`/查看抽奖 编号:数字\` 切换查看）：\n${summary.join('\n')}`;
  }
  return { type: 4, data: renderEntryListPayload(openRows[0], 0, header) };
}

/* —— 交互处理：按钮点击 —— */
const pendingTasks = new Set<Promise<unknown>>();

export function handleComponent(i: any): any {
  const customId = String(i.data?.custom_id ?? '');
  const uid = userIdOf(i);
  if (!i.guild_id || !i.channel_id || !uid) return privateReply('这个按钮已失效。');

  // 兼容旧版 custom_id：raffle:join:<id> 等同于报名
  const m = /^raffle:(toggle|join|draw|cancel|list|listpage|claim):(\d+)(?::(-?\d+))?$/.exec(customId);
  if (!m) return privateReply('这个抽奖按钮已失效。');
  const [, action, id, pageStr] = m;

  // 查看报名名单允许在同服务器任意频道翻页，其余操作限定在抽奖原频道
  const raffle = (action === 'list' || action === 'listpage'
    ? one('SELECT * FROM discord_raffles WHERE id = ? AND guild_id = ?', id, String(i.guild_id))
    : one('SELECT * FROM discord_raffles WHERE id = ? AND guild_id = ? AND channel_id = ?', id, String(i.guild_id), String(i.channel_id))
  ) as RaffleRow | undefined;
  if (!raffle) return privateReply('这个抽奖按钮已失效。');

  // 顺手补录 message_id（避免之前 adopt 尚未完成）
  if (i.message?.id && !raffle.message_id && (action === 'toggle' || action === 'join' || action === 'draw' || action === 'cancel')) {
    run('UPDATE discord_raffles SET message_id = ? WHERE id = ?', String(i.message.id), id);
    raffle.message_id = String(i.message.id);
  }

  // 查看 / 翻页报名名单
  if (action === 'list' || action === 'listpage') {
    const page = Number(pageStr || 0);
    const data = renderEntryListPayload(raffle, Number.isFinite(page) ? page : 0);
    return { type: action === 'listpage' ? 7 : 4, data };
  }

  // 报名 / 取消报名
  if (action === 'toggle' || action === 'join') {
    if (raffle.status !== 'open') return privateReply('本轮抽奖已结束，报名已截止。');
    if (raffle.draw_at && deps.now() >= raffle.draw_at) {
      const t = processDueRaffles();
      pendingTasks.add(t);
      t.finally(() => pendingTasks.delete(t));
      return privateReply('开奖时间已到，报名已截止，正在开奖中。');
    }
    const res = tx(() => {
      const latest = getRaffle(id);
      if (!latest || latest.status !== 'open') return { closed: true, joined: false, total: 0 };
      const exists = one('SELECT 1 FROM discord_raffle_entries WHERE raffle_id = ? AND user_id = ?', id, uid);
      if (exists) {
        if (action === 'join') return { closed: false, already: true, joined: true, total: countEntries(id) };
        run('DELETE FROM discord_raffle_entries WHERE raffle_id = ? AND user_id = ?', id, uid);
        return { closed: false, joined: false, total: countEntries(id) };
      }
      run(
        'INSERT INTO discord_raffle_entries (raffle_id, user_id, user_name, joined_at) VALUES (?, ?, ?, ?)',
        id, uid, userNameOf(i), deps.now(),
      );
      return { closed: false, joined: true, total: countEntries(id) };
    });
    if (res.closed) return privateReply('本轮抽奖已结束，报名已截止。');
    if ('already' in res && res.already) return privateReply(`你已经报名了（当前共 ${res.total} 人参与）。`);
    scheduleCardRefresh(id);
    return privateReply(res.joined
      ? `✅ 报名成功！当前共 **${res.total}** 人参与（再次点击按钮可取消报名）。`
      : `已取消报名，当前共 **${res.total}** 人参与。`);
  }

  // 手动立即开奖
  if (action === 'draw') {
    if (!canManage(i, raffle)) return privateReply('只有发起人或服务器管理员可以开奖。');
    if (raffle.status === 'cancelled') return privateReply('本轮抽奖已取消。');
    const outcome = finalizeRaffle(id, false);
    if (!outcome) return privateReply('目前还没有人报名，等有人报名后再开奖（如需结束请点取消）。');
    if (!outcome.alreadyDrawn) {
      const t = broadcastAndDeliver(outcome, false);
      pendingTasks.add(t);
      t.finally(() => pendingTasks.delete(t));
    }
    return { type: 7, data: renderRaffleCard(outcome.raffle, outcome.result.entrants) };
  }

  // 取消抽奖
  if (action === 'cancel') {
    if (!canManage(i, raffle)) return privateReply('只有发起人或服务器管理员可以取消抽奖。');
    if (raffle.status !== 'open') return privateReply('本轮抽奖已结束，无法取消。');
    const updated = tx(() => {
      run("UPDATE discord_raffles SET status = 'cancelled', drawn_at = ? WHERE id = ? AND status = 'open'", deps.now(), id);
      return getRaffle(id)!;
    });
    if (updated.prize_mode !== 'none') cleanupRaffleFiles(id);
    return { type: 7, data: renderRaffleCard(updated, countEntries(id)) };
  }

  // 领取奖品文件（仅中奖者本人可见）
  if (action === 'claim') {
    if (raffle.status !== 'drawn') return privateReply('本轮抽奖尚未开奖。');
    const delivery = one(
      'SELECT * FROM discord_raffle_deliveries WHERE raffle_id = ? AND user_id = ?',
      id, uid,
    ) as DeliveryRow | undefined;
    if (!delivery) return privateReply('只有本轮中奖者可以领取奖品文件。');

    let fullPath: string;
    try {
      fullPath = resolvePrizePath(id, delivery.stored_path);
    } catch {
      return privateReply('奖品文件路径异常，请联系发起人。');
    }
    if (raffle.prize_cleaned || !existsSync(fullPath)) {
      return privateReply('奖品文件已超过 7 天保存期并已自动清理，请联系发起人。');
    }

    const appId = String(i.application_id || deps.discord().clientId || '');
    const token = String(i.token || '');
    const task = (async () => {
      try {
        const buf = readFileSync(fullPath);
        const fd = buildFileFormData({
          content: `🎁 **#${raffle.short_id} ${raffle.prize}** — 这是你的专属奖品文件（仅你可见，请妥善保存）：`,
          flags: 64,
          allowed_mentions: noMention,
        }, delivery.file_name, buf);
        const ok = await editWebhookOriginal(appId, token, fd);
        if (ok) run('UPDATE discord_raffle_deliveries SET claimed_at = ? WHERE raffle_id = ? AND user_id = ?', deps.now(), id, uid);
      } catch (e) {
        console.error('[raffle-dc] 按钮发奖失败:', (e as Error).message);
        await editWebhookOriginal(appId, token, {
          content: '❌ 发送奖品文件时出错，请稍后再点一次重试，或联系发起人。',
          flags: 64,
          allowed_mentions: noMention,
        });
      }
    })();
    pendingTasks.add(task);
    task.finally(() => pendingTasks.delete(task));

    return { type: 5, data: { flags: 64 } };
  }

  return privateReply('不支持的操作。');
}

/** 测试辅助接口：替换网络/时钟/目录依赖与等待异步任务，不对外业务暴露 */
export const _internal = {
  setDeps(patch: Partial<RuntimeDeps>) {
    Object.assign(deps, patch);
  },
  resetDeps() {
    Object.assign(deps, defaultDeps);
  },
  async flush() {
    while (pendingTasks.size) await Promise.all([...pendingTasks]);
  },
  getRaffle,
  getEntries,
  refreshTimers,
};
