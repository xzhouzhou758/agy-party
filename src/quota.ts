// 个人凭证配额模型与动态共享桶解析器：将 AGM 原生配额响应归一化为动态 5H / 7D 圆环、共享模型清单与套餐视图
import { config } from './config.ts';
import { one, all, now } from './db.ts';
import { modelGroup, type Group, sleep } from './util.ts';
import { clearAction } from './accaction.ts';
import { classify } from './accerr.ts';

export type Bucket = { window: string; frac: number; reset: string | null };
export type Win = {
  key: string;
  label: string;
  desc?: string | null;
  models?: string[];
  buckets: Bucket[];
};
export type ModelQuota = {
  name: string;
  frac: number;
  reset: string | null;
};
export type QuotaIcon = 'gemini' | 'claude' | 'openai' | 'generic';
/** Gemini 4 Argon 状态：'on' 已启用且有配额，'off' 仅列出 disabled 项，null 未列出 */
export type Argon = 'on' | 'off' | null;
export type Quota = {
  tier: string | null;
  credits: number | null;
  groups: [Group, number, string | null][];
  windows?: Win[] | null;
  models?: ModelQuota[] | null;
  argon?: Argon;
  carbon?: Argon;
  carbonQ?: { frac: number; reset: string | null } | null;
  claude55?: boolean;
};

/** 归一化订阅套餐标识：统一归类为 FREE / PRO / ULTRA */
export function normalizeTier(t: string | null | undefined): string | null {
  if (!t) return null;
  const lo = String(t).toLowerCase();
  if (lo.includes('ultra') || lo.includes('helium')) return 'ULTRA';
  if (lo.includes('free') || lo.includes('starter')) return 'FREE';
  if (lo.includes('pro') || lo.includes('premium') || lo.includes('advanced')) return 'PRO';
  if (lo.includes('enterprise') || lo.includes('standard') || lo.includes('business') || lo.startsWith('gcp_') || lo.includes('vertex')) return 'FREE';
  return String(t);
}

export type FamWin = { frac: number; reset: string | null };
export type FamQ = { h5: FamWin | null; week: FamWin | null };
export type FamKey = 'gemini' | 'claude' | 'argon' | 'carbon';

/** 动态配额共享桶前端视图（直接驱动凭证页与仪表盘圆环，不再写死模型名或固定 4 格） */
export type QuotaPool = {
  key: string;
  label: string;
  icon: QuotaIcon;
  h5: FamWin | null;
  week: FamWin | null;
  models: string[];
  desc: string | null;
};

/** 单窗口回退推断：距重置不足 6 小时归为 5H 窗口，否则归为周窗口 */
function single(frac: number, reset: string | null, nowTs: number): FamQ {
  const w = { frac, reset };
  return reset && Date.parse(reset) - nowTs < 6 * 3600e3 ? { h5: w, week: null } : { h5: null, week: w };
}

function famOfWin(w: Win): FamQ {
  const f: FamQ = { h5: null, week: null };
  for (const b of w.buckets) {
    if (b.window === '5h') f.h5 = { frac: b.frac, reset: b.reset };
    else if (b.window === 'weekly') f.week = { frac: b.frac, reset: b.reset };
    else if (!f.week) f.week = { frac: b.frac, reset: b.reset };
  }
  return f;
}

/** 规范化上游配额桶展示名：尽量保留上游原名，仅对过长英文作轻量精简 */
export function formatPoolLabel(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Models';
  const lo = s.toLowerCase();
  if (lo === 'claude and gpt models' || lo === 'claude & gpt models') return 'Claude / GPT';
  return s;
}

/** 根据桶键、上游名称与包含模型自动推断图标 */
export function inferPoolIcon(key: string, label: string, models: string[] = []): QuotaIcon {
  const s = `${key} ${label} ${models.join(' ')}`.toLowerCase();
  if (s.includes('claude')) return 'claude';
  if ((s.includes('gpt') || s.includes('openai')) && !s.includes('gemini')) return 'openai';
  if (s.includes('gemini') || s.includes('argon') || s.includes('neon') || s.includes('carbon') || s.includes('hydrogen') || s.includes('imagen') || s.includes('veo')) {
    return 'gemini';
  }
  return 'generic';
}

/** 从上游桶 description 中提取 "Models within this group: ..." 所列模型名 */
export function extractDescModels(desc: string | null | undefined): string[] {
  if (!desc) return [];
  const m = /models\s+within\s+this\s+group\s*:\s*([^\n.]+)/i.exec(String(desc));
  if (!m) return [];
  return [...new Set(m[1].split(',').map((x) => x.trim()).filter(Boolean))];
}

/** 去除模型名末尾的思考档位/分层后缀，合并同一模型的多个变体以便展示 */
export function modelBaseId(raw: string): string {
  let s = String(raw || '').trim().toLowerCase().replace(/^models\//, '');
  s = s.replace(/\([^)]*\)$/, '').trim();
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s.replace(/-(?:tiered|thinking|minimal|low|medium|high|xhigh|extra[_-]high|max|search|preview)$/i, '').trim();
  }
  return s || String(raw || '').trim().toLowerCase();
}

/** 将模型基名美化为紧凑可读名称（如 gemini-4-neon -> Gemini 4 Neon，claude-opus-5-5 -> Claude Opus 5.5） */
export function formatModelName(raw: string): string {
  const base = modelBaseId(raw);
  if (!base) return String(raw || '').trim();
  // 处理 claude-opus-5-5 / claude-sonnet-4-6 这类连字符版本号
  const verFixed = base.replace(/\b(\d+)-(\d+)\b/g, '$1.$2');
  return verFixed
    .split('-')
    .filter(Boolean)
    .map((tok) => {
      if (tok === 'gpt') return 'GPT';
      if (tok === 'oss') return 'OSS';
      if (/^\d+(?:\.\d+)?[a-z]?$/i.test(tok)) return tok.toUpperCase();
      return tok[0].toUpperCase() + tok.slice(1);
    })
    .join(' ');
}

function poolOrderWeight(key: string): number {
  if (key === 'gemini') return 0;
  if (key === 'claude') return 1;
  if (key === 'argon') return 2;
  return 10;
}

/** 将配额桶数组按主桶优先顺序排列（未知新桶保持原相对顺序排在后面） */
export function sortPools<T extends { key: string }>(arr: T[]): T[] {
  return arr
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => poolOrderWeight(a.item.key) - poolOrderWeight(b.item.key) || a.idx - b.idx)
    .map((x) => x.item);
}

/** 将单个模型名匹配到该账号当前的动态配额共享桶 key（供模型弹窗、归桶与本地已用 Token 统计共用） */
export function matchModelToPoolKey(
  rawModel: string,
  pools: ReadonlyArray<{ key: string; label?: string; models?: string[]; desc?: string | null; h5?: FamWin | null; week?: FamWin | null }>,
  modelMeta?: { frac?: number; reset?: string | null },
): string | null {
  if (!pools.length) return null;
  const lo = String(rawModel || '').trim().toLowerCase().replace(/^models\//, '');
  if (!lo) return null;
  const base = modelBaseId(lo);
  const pretty = formatModelName(base).toLowerCase();
  const has = (k: string) => pools.find((p) => p.key === k);

  // 1. 若有独立 Argon 桶，Argon 模型优先归入独立 Argon 桶
  const argonPool = has('argon');
  if (argonPool && lo.includes('argon')) return argonPool.key;

  // 2. 匹配明确命名的自定义/未来新桶（如某桶 key/label/models 明确包含该模型名，优先于泛 Gemini/Claude 桶）
  for (const p of pools) {
    if (p.key === 'gemini' || p.key === 'claude' || p.key === 'argon') continue;
    const hay = `${p.key} ${p.label || ''} ${(p.models || []).join(' ')}`.toLowerCase();
    if (hay.includes(base) || hay.includes(pretty)) return p.key;
    const tokens = p.key.split('-').filter((t) => t.length >= 3 && t !== 'models' && t !== 'model' && t !== 'gemini');
    if (tokens.length && tokens.every((t) => lo.includes(t))) return p.key;
  }

  // 3. Claude / GPT 第三方共享桶
  const claudePool = has('claude');
  if (claudePool && (lo.includes('claude') || lo.includes('gpt'))) return claudePool.key;

  // 4. Gemini 主共享桶（包含 Neon / Carbon / Hydrogen / Argon(Ultra) / Flash / Pro / Imagen / Orchestrator 等全部 Gemini 模型）
  const geminiPool = has('gemini');
  if (
    geminiPool &&
    (lo.includes('gemini') || lo.includes('orchestrator') || lo.includes('argon') || lo.includes('carbon') || lo.includes('hydrogen') || lo.includes('neon') || lo.includes('imagen'))
  ) {
    return geminiPool.key;
  }

  // 5. 若是全新命名且非上述品牌，尝试比对已列明的共享模型清单或上游重置时间/比例指纹
  for (const p of pools) {
    if ((p.models || []).some((m) => m.toLowerCase() === pretty || modelBaseId(m) === base)) return p.key;
  }
  if (modelMeta && modelMeta.reset) {
    const mt = Date.parse(modelMeta.reset);
    if (Number.isFinite(mt)) {
      for (const p of pools) {
        for (const w of [p.h5, p.week]) {
          if (!w?.reset) continue;
          const wt = Date.parse(w.reset);
          const fracClose = modelMeta.frac == null || Math.abs(w.frac - modelMeta.frac) <= 0.025;
          if (Number.isFinite(wt) && Math.abs(wt - mt) <= 10_000 && fracClose) return p.key;
        }
      }
    }
  }
  return null;
}

/** 清洗模型名列表：去重并保留优雅展示名 */
function dedupeDisplayModels(names: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const k = clean.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
  }
  return out;
}

/** 生成完全由上游驱动的动态配额共享桶列表（兼容 quota_groups、逐模型回退与历史旧缓存） */
export function poolView(q: Quota | null, nowTs = Date.now()): QuotaPool[] {
  if (!q) return [];
  const rawWins = Array.isArray(q.windows) ? q.windows : [];
  // 过滤掉旧库中可能残留的 All Models 汇总伪桶或无时间窗口壳
  const validWins = rawWins.filter((w) => {
    const labelLo = String(w?.label || '').trim().toLowerCase();
    if (labelLo === 'all models' || w?.key === 'all-models') return false;
    return Array.isArray(w?.buckets) && w.buckets.some((b) => Boolean(b?.window));
  });

  if (validWins.length > 0) {
    const pools: QuotaPool[] = validWins.map((w) => {
      const f = famOfWin(w);
      const label = formatPoolLabel(w.label || w.key);
      const desc = w.desc ? String(w.desc).trim() : null;
      const fromDesc = Array.isArray(w.models) && w.models.length ? w.models : extractDescModels(desc);
      return {
        key: String(w.key || 'group'),
        label,
        icon: inferPoolIcon(w.key, label, fromDesc),
        h5: f.h5,
        week: f.week,
        models: dedupeDisplayModels(fromDesc),
        desc,
      };
    });

    // 若账号具备逐模型实时列表，优先按该账号实际可调模型反推每个桶包含的真实模型（准确体现 PRO/ULTRA 差异与新拉到的模型）
    if (Array.isArray(q.models) && q.models.length > 0) {
      const byPool = new Map<string, string[]>();
      for (const m of q.models) {
        const pk = matchModelToPoolKey(m.name, pools, { frac: m.frac, reset: m.reset });
        if (!pk) continue;
        const arr = byPool.get(pk) || [];
        arr.push(formatModelName(m.name));
        byPool.set(pk, arr);
      }
      for (const p of pools) {
        const liveModels = dedupeDisplayModels(byPool.get(p.key) || []);
        if (liveModels.length > 0) {
          p.models = liveModels;
          p.icon = inferPoolIcon(p.key, p.label, liveModels);
        } else if (p.key === 'argon' && !p.models.length) {
          p.models = ['Gemini 4 Argon'];
        }
      }
    } else {
      for (const p of pools) {
        if (p.key === 'argon' && !p.models.length) p.models = ['Gemini 4 Argon'];
      }
    }

    return sortPools(pools);
  }

  // 回退路径 1：上游未返回 quota_groups，但返回了逐模型列表（如部分老缓存/特殊账号）
  if (Array.isArray(q.models) && q.models.length > 0) {
    type BucketAcc = { key: string; label: string; frac: number; reset: string | null; models: string[] };
    const map = new Map<string, BucketAcc>();
    for (const m of q.models) {
      const lo = m.name.toLowerCase();
      let key: string;
      let label: string;
      if (lo.includes('claude') || lo.includes('gpt')) {
        key = 'claude';
        label = 'Claude / GPT';
      } else if (lo.includes('argon')) {
        key = 'argon';
        label = 'Gemini 4 Argon';
      } else if (lo.includes('gemini') || lo.includes('imagen') || lo.includes('orchestrator')) {
        key = 'gemini';
        label = 'Gemini Models';
      } else {
        const seg = lo.split('-')[0] || 'other';
        key = seg.replace(/[^a-z0-9]+/g, '-') || 'other';
        label = seg[0] ? seg[0].toUpperCase() + seg.slice(1) : 'Models';
      }
      const cur = map.get(key);
      const pretty = formatModelName(m.name);
      if (!cur) {
        map.set(key, { key, label, frac: m.frac, reset: m.reset, models: [pretty] });
      } else {
        if (m.frac < cur.frac) {
          cur.frac = m.frac;
          cur.reset = m.reset;
        }
        cur.models.push(pretty);
      }
    }
    const pools: QuotaPool[] = [...map.values()].map((acc) => {
      const f = single(acc.frac, acc.reset, nowTs);
      const models = dedupeDisplayModels(acc.models);
      return {
        key: acc.key,
        label: acc.label,
        icon: inferPoolIcon(acc.key, acc.label, models),
        h5: f.h5,
        week: f.week,
        models,
        desc: null,
      };
    });
    return sortPools(pools);
  }

  // 回退路径 2：纯历史旧 quota_json（仅含 groups 数组），保持零损失兼容
  const legacy: QuotaPool[] = [];
  const g = (k: Group) => q.groups?.find((x) => x[0] === k);
  const gemRows = [g('gp'), g('gf')].filter(Boolean) as [Group, number, string | null][];
  if (gemRows.length) {
    const m = gemRows.reduce((a, b) => (b[1] < a[1] ? b : a));
    const f = single(m[1], m[2], nowTs);
    legacy.push({ key: 'gemini', label: 'Gemini Models', icon: 'gemini', h5: f.h5, week: f.week, models: [], desc: null });
  }
  const cl = g('cl');
  if (cl) {
    const f = single(cl[1], cl[2], nowTs);
    legacy.push({ key: 'claude', label: 'Claude / GPT', icon: 'claude', h5: f.h5, week: f.week, models: [], desc: null });
  }
  const ar = g('ar');
  if (ar && q.argon !== 'off') {
    const f = single(ar[1], ar[2], nowTs);
    legacy.push({ key: 'argon', label: 'Gemini 4 Argon', icon: 'gemini', h5: f.h5, week: f.week, models: ['Gemini 4 Argon'], desc: null });
  }
  return sortPools(legacy);
}

/** 兼容旧版四族结构视图（内部逻辑与旧测试兼容保留） */
export function famView(q: Quota | null, nowTs = Date.now()): Record<FamKey, FamQ | null> {
  const out: Record<FamKey, FamQ | null> = { gemini: null, claude: null, argon: null, carbon: null };
  if (!q) return out;
  const pools = poolView(q, nowTs);
  const gp = pools.find((p) => p.key === 'gemini');
  const cp = pools.find((p) => p.key === 'claude');
  const ap = pools.find((p) => p.key === 'argon');
  if (gp) out.gemini = { h5: gp.h5, week: gp.week };
  if (cp) out.claude = { h5: cp.h5, week: cp.week };
  if (q.argon !== 'off') {
    if (ap) out.argon = { h5: ap.h5, week: ap.week };
    else if (q.argon === 'on') out.argon = { h5: null, week: null };
  }
  if (q.carbon === 'on') {
    out.carbon = gp ? { h5: gp.h5, week: gp.week } : q.carbonQ ? single(q.carbonQ.frac, q.carbonQ.reset, nowTs) : { h5: null, week: null };
  }
  return out;
}

/** 获取 Argon / Carbon 可用状态 */
export function famState(q: Quota | null, k: 'argon' | 'carbon'): Argon {
  if (!q) return null;
  if (k === 'argon') return q.argon === 'off' ? 'off' : q.argon === 'on' || q.groups?.some((x) => x[0] === 'ar') || (q.windows || []).some((w) => w.key === 'argon' || /argon/i.test(w.label || '')) ? 'on' : null;
  return q.carbon ?? null;
}

const WIN_ORDER: Record<string, number> = { '5h': 0, 'five-hour': 0, five_hour: 0, weekly: 1, week: 1 };
export function parseSummary(body: any): Win[] {
  const groups = Array.isArray(body?.groups) ? body.groups : [];
  const out: Win[] = [];
  const seenKeys = new Set<string>();
  for (const g of groups) {
    const label = String(g?.displayName ?? g?.display_name ?? '').trim();
    const l = label.toLowerCase();
    // 跳过上游附带的 All Models 汇总壳（并非独立共享配额桶）
    if (l === 'all models') continue;

    const buckets: Bucket[] = [];
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      const f = Number(b?.remainingFraction ?? b?.remaining_fraction);
      if (!Number.isFinite(f)) continue;
      const wRaw = String(b?.window || '').trim().toLowerCase();
      // 仅保留带时间窗口标识的真实配额桶，剔除 window 为空的单模型扁平清单壳
      if (!wRaw) continue;
      const win = wRaw === 'five-hour' || wRaw === 'five_hour' ? '5h' : wRaw === 'week' ? 'weekly' : wRaw;
      buckets.push({
        window: win,
        frac: Math.max(0, Math.min(1, f)),
        reset: b?.resetTime || b?.reset_time ? String(b.resetTime ?? b.reset_time) : null,
      });
    }
    if (!buckets.length) continue;
    buckets.sort((a, b) => (WIN_ORDER[a.window] ?? 9) - (WIN_ORDER[b.window] ?? 9));

    const baseKey = l.includes('argon')
      ? 'argon'
      : l.includes('gemini') && !l.includes('claude') && !l.includes('gpt') && (l === 'gemini' || l === 'gemini models' || l === 'gemini pro' || l === 'gemini flash')
        ? 'gemini'
        : l.includes('claude') || l.includes('gpt')
          ? 'claude'
          : l.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group';
    let key = baseKey;
    if (seenKeys.has(key)) {
      const slug = l.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `group-${out.length + 1}`;
      key = seenKeys.has(slug) ? `${slug}-${out.length + 1}` : slug;
    }
    seenKeys.add(key);

    const desc = g?.description ? String(g.description).trim() : null;
    const descModels = extractDescModels(desc);
    out.push({
      key,
      label,
      ...(desc ? { desc } : {}),
      ...(descModels.length ? { models: descModels } : {}),
      buckets,
    });
  }
  return sortPools(out);
}

export const REFRESH_TIMEOUT_MS = 90000;

export function parseModels(body: any): [Group, number, string | null][] {
  const models = body?.models && typeof body.models === 'object' ? body.models : {};
  const best = new Map<Group, [number, string | null]>();
  for (const [name, info] of Object.entries<any>(models)) {
    const g = modelGroup(name);
    const qi = info?.quotaInfo;
    if (!g || !qi) continue;
    const frac = typeof qi.remainingFraction === 'number' ? qi.remainingFraction : qi.remainingFraction === undefined ? 0 : Number(qi.remainingFraction);
    if (!Number.isFinite(frac)) continue;
    const cur = best.get(g);
    if (!cur || frac < cur[0]) best.set(g, [Math.max(0, Math.min(1, frac)), qi.resetTime ? String(qi.resetTime) : null]);
  }
  const order: Group[] = ['gp', 'gf', 'ar', 'cl'];
  return order.filter((g) => best.has(g)).map((g) => [g, best.get(g)![0], best.get(g)![1]]);
}

export function parseCarbon(body: any): { state: Argon; q: { frac: number; reset: string | null } | null } {
  const models = body?.models && typeof body.models === 'object' ? body.models : {};
  let state: Argon = null, q: { frac: number; reset: string | null } | null = null;
  for (const [name, info] of Object.entries<any>(models)) {
    const n = name.toLowerCase();
    if (!n.includes('carbon') || n.includes('argon')) continue;
    if (info?.disabled === true || n.includes('disabled')) { if (!state) state = 'off'; continue; }
    state = 'on';
    const qi = info?.quotaInfo;
    if (qi) {
      const f = qi.remainingFraction == null ? 0 : Number(qi.remainingFraction);
      if (Number.isFinite(f) && (!q || f < q.frac)) q = { frac: Math.max(0, Math.min(1, f)), reset: qi.resetTime ? String(qi.resetTime) : null };
    }
  }
  return { state, q };
}

export function hasClaude55(body: any): boolean {
  const models = body?.models && typeof body.models === 'object' ? body.models : {};
  return Object.entries<any>(models).some(([name, info]) => /^claude-.*5-5/i.test(name) && info?.disabled !== true && !/disabled/i.test(name));
}

export function parseArgon(body: any): Argon {
  const models = body?.models && typeof body.models === 'object' ? body.models : {};
  let seen = false;
  for (const [name, info] of Object.entries<any>(models)) {
    if (!/argon/i.test(name)) continue;
    seen = true;
    if (!/disabled/i.test(name) && info?.quotaInfo) return 'on';
  }
  return seen ? 'off' : null;
}

export function parseTier(body: any): { tier: string | null; credits: number | null } {
  const pt = body?.paidTier || body?.currentTier || null;
  const tier = pt?.id ? String(pt.id) : null;
  let credits: number | null = null;
  const list = body?.paidTier?.availableCredits;
  if (Array.isArray(list)) {
    for (const c of list) {
      if (String(c?.creditType || '').toUpperCase() === 'GOOGLE_ONE_AI') credits = Number(c?.creditAmount ?? c?.amount ?? 0) || 0;
    }
  }
  return { tier, credits };
}

/** 将 AGM 返回的原生 quota 字段转换为门户统一的 Quota 结构（保留完整动态配额桶与逐模型快照） */
export function agmQuotaToPortalQuota(rawQuota: any): Quota | null {
  if (!rawQuota || typeof rawQuota !== 'object') return null;
  const modelsMap: Record<string, any> = {};
  const modelList: ModelQuota[] = [];
  if (Array.isArray(rawQuota.models)) {
    for (const m of rawQuota.models) {
      const name = String(m?.name || '').trim();
      if (!name) continue;
      const pct = Number(m?.percentage);
      const frac = Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : 0;
      const reset = m?.reset_time || m?.resetTime ? String(m.reset_time ?? m.resetTime) : null;
      const isDisabled = /disabled/i.test(name) || m?.disabled === true;
      modelsMap[name] = isDisabled ? { disabled: true } : { quotaInfo: { remainingFraction: frac, resetTime: reset } };
      if (!isDisabled) modelList.push({ name, frac, reset });
    }
  }
  const wrapped = { models: modelsMap };
  const groups = parseModels(wrapped);
  const argon = parseArgon(wrapped);
  const claude55 = hasClaude55(wrapped);
  const { state: carbon, q: carbonQ } = parseCarbon(wrapped);
  const rawGroups = Array.isArray(rawQuota.quota_groups) ? rawQuota.quota_groups : Array.isArray(rawQuota.quotaGroups) ? rawQuota.quotaGroups : null;
  const windows = rawGroups ? parseSummary({ groups: rawGroups }) : null;
  const tier = normalizeTier(rawQuota.subscription_tier ?? rawQuota.subscriptionTier ?? null);
  const credits = typeof rawQuota.credits === 'number' && Number.isFinite(rawQuota.credits) ? rawQuota.credits : null;
  return {
    tier,
    credits,
    groups,
    windows: windows && windows.length ? windows : null,
    models: modelList.length ? modelList : null,
    argon,
    carbon,
    carbonQ,
    claude55,
  };
}

const inflight = new Map<string, Promise<Quota | null>>();

/** 刷新单个 AGM 凭证的实时配额并落库（并发请求复用同一 Promise） */
export function refreshQuota(userId: number, authId: string, timeoutMs = REFRESH_TIMEOUT_MS): Promise<Quota | null> {
  const key = `${userId}:${authId}`;
  const existing = inflight.get(key);
  if (existing) return existing;

  const p = (async () => {
    const agm = await import('./agm.ts');
    const q = await agm.refreshSingleAccountQuota(userId, authId, timeoutMs);
    const row = one('SELECT auto_disabled_at, quota_err, appealed_at, appeal_released_at FROM accounts WHERE auth_id = ?', authId);
    if (row && row.auto_disabled_at == null && (row.appealed_at == null || row.appeal_released_at != null) && !classify(String(row.quota_err || ''))) {
      clearAction(authId);
    }
    return q;
  })().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });

  inflight.set(key, p);
  return p;
}

export function storedQuota(row: any): Quota | null {
  if (!row?.quota_json) return null;
  try { return JSON.parse(row.quota_json); } catch { return null; }
}

let ticking = false;
/** 后台定时刷新过期配额：对全站活跃用户的已登记 AGM 凭证温和间隔刷新 */
export async function refreshStale(timeoutMs = REFRESH_TIMEOUT_MS, gapMs = 2000): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const rows = all(
      `SELECT a.auth_id, a.owner_id FROM accounts a JOIN users u ON u.id = a.owner_id
       WHERE u.active = 1 AND a.backend = 'agm' AND a.sleep_at IS NULL
         AND a.appealed_at IS NULL AND a.appeal_released_at IS NULL
         AND (a.quota_at IS NULL OR a.quota_at < ?)
       ORDER BY a.quota_at`,
      now() - config.quotaRefreshMinutes * 60000 + 5000,
    );
    for (const r of rows) {
      const uid = Number(r.owner_id);
      await refreshQuota(uid, String(r.auth_id), timeoutMs).catch(() => {});
      if (gapMs > 0) await sleep(gapMs);
    }
  } finally {
    ticking = false;
  }
}

export function startQuotaRefresher() {
  if (config.quotaRefreshMinutes <= 0) return;
  const tick = () => refreshStale().catch(() => {});
  setInterval(tick, config.quotaRefreshMinutes * 60000).unref();
  setTimeout(tick, 60000).unref();
}

export function lastQuotaAt(authId: string): number {
  return Number(one('SELECT quota_at FROM accounts WHERE auth_id = ?', authId)?.quota_at || 0);
}
