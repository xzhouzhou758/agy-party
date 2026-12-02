// AI Studio 2 pool ("AI Studio（新后端）"): backed by Mag1cFall/AIStudio2API (Go + SpiderMonkey WAA).
// Cookies live only inside AIStudio2API; the portal stores ownership (ais2_<16hex> -> email -> owner_id),
// enforces the same none / own / full sharing rules, pins each gateway request via X-AIStudio-Account,
// Global sharing policy restricts all protocols to the owner when disabled.
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { one, all, run, now, getSetting, type Row } from './db.ts';
import { HttpError } from './util.ts';
import { errText, safeGoogleURL } from './accerr.ts';

export const aistudio2On = () => !!config.aistudio2Key;
export const NOT_ELIGIBLE_2 = '你在 AI Studio（新后端）池里没有有效的号，上传一个有效 Cookie 后即可使用';
export const ALL_DISABLED_2 = '你在 AI Studio 池中的有效账号均已停用，请先在页面开启至少一个账号';
const MAX_PER_USER = 20;

export type AIS2Strategy = 'round_robin' | 'drain';
export const AIS2_STRATEGIES: readonly AIS2Strategy[] = ['round_robin', 'drain'];
export const DEFAULT_AIS2_STRATEGY: AIS2Strategy = 'round_robin';
export const MIN_WEIGHT = 0;
export const MAX_WEIGHT = 100;
export const DEFAULT_WEIGHT = 50;
export const AIS2_VERIFY_URL = 'https://aistudio.google.com/verify-account';

/** 归一化 AI Studio 调度模式（轮询 / 单号优先） */
export function normalizeStrategy(v: unknown): AIS2Strategy {
  return v === 'drain' ? 'drain' : DEFAULT_AIS2_STRATEGY;
}

/** 归一化单账号优先级权重至 0..100 整数（数字越小越优先，缺省 50） */
export function normalizeWeight(v: unknown): number {
  if (v === null || v === undefined || v === '') return DEFAULT_WEIGHT;
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_WEIGHT;
  return Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, Math.round(n)));
}

/** 严格校验用户输入权重，必须为 0..100 的整数（数字越小越优先） */
export function parseWeightInput(v: unknown): number {
  const raw = typeof v === 'number' ? v : String(v ?? '').trim();
  if (raw === '') {
    throw new HttpError(400, 'invalid_weight', `权重必须为 ${MIN_WEIGHT} 到 ${MAX_WEIGHT} 之间的整数（数字越小越优先）`);
  }
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(n) || n < MIN_WEIGHT || n > MAX_WEIGHT) {
    throw new HttpError(400, 'invalid_weight', `权重必须为 ${MIN_WEIGHT} 到 ${MAX_WEIGHT} 之间的整数（数字越小越优先）`);
  }
  return n;
}

export type AIS2Reason = {
  kind: 'verify' | 'region' | 'auth' | 'restricted' | 'error';
  label: string;
  summary: string;
  actionUrl: string | null;
  actionLabel: string | null;
};

const AIS2_VERIFY_RE = /verify-account|先验证该账户|verify your account|account verification/i;
const AIS2_AUTH_RE = /隔离登录态失效|auth_required|signed.?out|cookie|login|unauthenticated|\b401\b/i;
const AIS2_RESTRICTED_RE = /has been disabled|suspended|banned|terms of service|服务受限|restricted|violat/i;

function extractSafeGoogleUrl(text: string): string | null {
  const matches = String(text || '').match(/https:\/\/[^\s"'<>）)]+/gi) || [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?。，；！？]+$/, '');
    const safe = safeGoogleURL(cleaned);
    if (safe) return safe;
  }
  return null;
}

/**
 * 将 AI Studio 账号的原始错误信息翻译为结构化中文诊断与可执行跳转链接，
 * 供前端「我的号」、管理后台与仪表盘直接展示给用户。
 */
export function diagnoseAccountError(status: string, rawError: string | null | undefined): AIS2Reason | null {
  const raw = String(rawError || '').replace(/\s+/g, ' ').trim();
  if (status === 'valid' && !raw) return null;

  if (AIS2_VERIFY_RE.test(raw)) {
    const url = extractSafeGoogleUrl(raw) || AIS2_VERIFY_URL;
    return {
      kind: 'verify',
      label: '需官网验证',
      summary: 'Google 要求先在官网完成账号验证才能调用 API，验证后重新导入即可',
      actionUrl: url,
      actionLabel: '去验证',
    };
  }
  if (REGION_UNSUPPORTED.test(raw)) {
    const url = extractSafeGoogleUrl(raw);
    return {
      kind: 'region',
      label: '地区不支持',
      summary: '当前出口地区不支持 AI Studio，请为该号切换美国出口节点后重试',
      actionUrl: url,
      actionLabel: url ? '支持地区' : null,
    };
  }
  if (AIS2_AUTH_RE.test(raw)) {
    return {
      kind: 'auth',
      label: '登录态失效',
      summary: 'Cookie / 登录态已过期或失效，请重新自动登录或重新导出 Cookie 上传',
      actionUrl: null,
      actionLabel: null,
    };
  }
  if (AIS2_RESTRICTED_RE.test(raw)) {
    const url = extractSafeGoogleUrl(raw);
    return {
      kind: 'restricted',
      label: '账号受限',
      summary: errText(raw) || '该 Google 账号在 AI Studio 访问受限',
      actionUrl: url,
      actionLabel: url ? '查看详情' : null,
    };
  }
  if (status !== 'valid' || raw) {
    const url = extractSafeGoogleUrl(raw);
    const shortReason = errText(raw) || (raw ? raw.slice(0, 120) : '账号已失效，请重新导入');
    return {
      kind: 'error',
      label: status === 'valid' ? '异常提示' : '已失效',
      summary: shortReason,
      actionUrl: url,
      actionLabel: url ? '查看链接' : null,
    };
  }
  return null;
}

export const ais2Id = (email: string) =>
  'ais2_' + createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16);

export const isAIS2 = (id: string | null | undefined) => !!id && /^ais2_[0-9a-f]{16}$/.test(id);

export const sharingEnabled = () => false;

export type Access = 'none' | 'own' | 'full';
export function access(userId: number): Access {
  const r = one(`SELECT COUNT(*) AS n, MAX(shared) AS s FROM aistudio2_accounts WHERE owner_id = ? AND status = 'valid' AND enabled = 1`, userId);
  if (!r || !Number(r.n)) return 'none';
  return 'own';
}

export type AllowedAcc = { id: string; email: string; ownerId: number; tier: string | null; weight: number; createdAt: number };
export function allowFor(userId: number): { access: Access; owners: Map<string, AllowedAcc>; hasValidDisabled: boolean } {
  const a = access(userId);
  const owners = new Map<string, AllowedAcc>();
  if (a === 'none') {
    const dis = one(`SELECT 1 FROM aistudio2_accounts WHERE owner_id = ? AND status = 'valid' AND enabled = 0 LIMIT 1`, userId);
    return { access: a, owners, hasValidDisabled: !!dis };
  }
  const rows = all(`SELECT a.account_id, a.email, a.owner_id, a.tier, a.weight, a.created_at FROM aistudio2_accounts a JOIN users u ON u.id = a.owner_id
    WHERE a.status = 'valid' AND a.enabled = 1 AND (a.owner_id = ? OR (? = 1 AND a.shared = 1 AND u.active = 1))
    ORDER BY a.weight ASC, a.created_at ASC, a.account_id ASC`,
    userId, a === 'full' ? 1 : 0);
  for (const r of rows) {
    const id = String(r.account_id);
    owners.set(id, {
      id,
      email: String(r.email),
      ownerId: Number(r.owner_id),
      tier: normTier(r.tier),
      weight: normalizeWeight(r.weight),
      createdAt: Number(r.created_at || 0),
    });
  }
  return { access: a, owners, hasValidDisabled: false };
}

// ---------- 模型权益目录缓存与套餐匹配 ----------
export type AIS2ModelRequirement = 'free' | 'pro' | 'ultra' | 'paid_key';

// 上游 /v1/models 尚未加载或模型不在列表时的静态保底表；只要动态目录命中，一律以动态 access_modes 为准
const FALLBACK_PRO_MODELS = new Set([
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-3.1-pro-preview',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
  'gemini-pro-latest',
  'lyria-3.5',
  'lyria-3-pro-preview',
  'lyria-3-clip-preview',
  'gemini-omni-1.2-flash',
  'gemini-omni-1.1-flash',
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
]);
const FALLBACK_ULTRA_MODELS = new Set(['gemini-4-carbon']);

/** 将 AIStudio2API /v1/models 中的 access_modes 映射为最低订阅要求（1=Paid API key, 3=Pro/Ultra, 4=Ultra） */
export function requirementFromAccessModes(modes: unknown): AIS2ModelRequirement {
  if (!Array.isArray(modes) || !modes.length) return 'free';
  const nums = new Set(modes.map((x) => Number(x)).filter((n) => Number.isFinite(n)));
  if (!nums.size) return 'free';
  if (nums.has(3)) return 'pro';
  if (nums.has(4)) return 'ultra';
  if (nums.has(1)) return 'paid_key';
  return 'free';
}

const MODEL_CATALOG_TTL_MS = 5 * 60_000;
let modelReqCache = new Map<string, AIS2ModelRequirement>();
let modelReqLoaded = false;
let modelReqUpdatedAt = 0;
let modelReqInflight: Promise<void> | null = null;

/** 解析上游 /v1/models JSON 响应并原子刷新内存中的模型权益缓存 */
export function ingestModelCatalog(rawJsonText: string): number {
  let j: any;
  try { j = JSON.parse(rawJsonText); } catch { return 0; }
  const arr = Array.isArray(j?.data) ? j.data : null;
  if (!arr || !arr.length) return 0;
  const next = new Map<string, AIS2ModelRequirement>();
  for (const m of arr) {
    const id = String(m?.id || '').replace(/^models\//i, '').trim().toLowerCase();
    if (!id) continue;
    const req = requirementFromAccessModes(m?.access_modes);
    next.set(id, req);
  }
  // 补充别名（不覆盖已明确声明的主模型条目）
  for (const m of arr) {
    const id = String(m?.id || '').replace(/^models\//i, '').trim().toLowerCase();
    const req = id ? next.get(id) : undefined;
    const aliases = m?.capability_options?.aliases;
    if (req && Array.isArray(aliases)) {
      for (const a of aliases) {
        const alias = String(a || '').replace(/^models\//i, '').trim().toLowerCase();
        if (alias && !next.has(alias)) next.set(alias, req);
      }
    }
  }
  if (!next.size) return 0;
  modelReqCache = next;
  modelReqLoaded = true;
  modelReqUpdatedAt = now();
  return next.size;
}

/** 主动向 AIStudio2API 拉取一次 /v1/models 刷新模型权益缓存（并发去重） */
export function refreshModelCatalog(): Promise<void> {
  if (!aistudio2On()) return Promise.resolve();
  if (modelReqInflight) return modelReqInflight;
  const job = (async () => {
    try {
      const r = await fetch(config.aistudio2URL.replace(/\/+$/, '') + '/v1/models', {
        headers: { Authorization: 'Bearer ' + config.aistudio2Key, 'x-api-key': config.aistudio2Key },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) ingestModelCatalog(await r.text());
    } catch {}
  })().finally(() => {
    if (modelReqInflight === job) modelReqInflight = null;
  });
  modelReqInflight = job;
  return job;
}

/** 确保模型权益缓存就绪：已加载且未过期 0ms 返回；已过期后台 SWR 刷新；首次最多等待 waitMs */
export async function ensureModelCatalog(waitMs = 1500): Promise<void> {
  if (!aistudio2On()) return;
  if (modelReqLoaded) {
    if (now() - modelReqUpdatedAt >= MODEL_CATALOG_TTL_MS) {
      void refreshModelCatalog();
    }
    return;
  }
  const job = refreshModelCatalog();
  if (waitMs <= 0) return;
  await Promise.race([job, sleep(waitMs)]);
}

/** 拆解模型名可能附带的思考档位、-search 与 -build 派生后缀，生成查找候选列表 */
function modelLookupCandidates(rawModel: string): string[] {
  const clean = String(rawModel || '').trim().replace(/^models\//i, '').toLowerCase();
  if (!clean) return [];
  const out: string[] = [];
  const add = (s: string) => { if (s && !out.includes(s)) out.push(s); };
  add(clean);
  const tm = /^((?:gemini|gemma)-[a-z0-9._-]+?)-(minimal|low|medium|high|xhigh|extra_high|extra-high|max)(-search)?$/i.exec(clean);
  if (tm) {
    add(tm[1] + (tm[3] ? '-search' : ''));
    add(tm[1]);
  }
  const snapshot = [...out];
  for (const s of snapshot) {
    if (s.endsWith('-search')) add(s.slice(0, -7));
  }
  const snapshot2 = [...out];
  for (const s of snapshot2) {
    if (s.endsWith('-build')) add(s.slice(0, -6));
  }
  return out;
}

/** 判定目标模型所需的最低账号套餐权益（动态目录优先，未命中回退静态保底表） */
export function requiredTierForModel(rawModel: string): AIS2ModelRequirement {
  const cands = modelLookupCandidates(rawModel);
  if (!cands.length) return 'free';
  if (modelReqLoaded) {
    for (const c of cands) {
      const hit = modelReqCache.get(c);
      if (hit !== undefined) return hit;
    }
  }
  for (const c of cands) {
    if (FALLBACK_ULTRA_MODELS.has(c)) return 'ultra';
    if (FALLBACK_PRO_MODELS.has(c)) return 'pro';
  }
  return 'free';
}

export function normalizeAccountTier(tier: string | null | undefined): 'free' | 'pro' | 'ultra' | 'unknown' {
  const t = String(tier || '').trim().toUpperCase();
  if (t === 'ULTRA') return 'ultra';
  if (t === 'PRO') return 'pro';
  if (t === 'FREE') return 'free';
  return 'unknown';
}

/** 检查单个账号的已知套餐是否满足目标模型要求 */
export function tierSatisfies(tier: string | null | undefined, req: AIS2ModelRequirement): 'match' | 'unknown' | 'mismatch' {
  if (req === 'free' || req === 'paid_key') return 'match';
  const t = normalizeAccountTier(tier);
  if (t === 'unknown') return 'unknown';
  if (req === 'pro') return t === 'pro' || t === 'ultra' ? 'match' : 'mismatch';
  if (req === 'ultra') return t === 'ultra' ? 'match' : 'mismatch';
  return 'match';
}

/** 识别上游返回的“账号缺少该模型所需订阅/付费权益” 403 错误 */
export const AIS2_ENTITLEMENT_ERR = /requires one of these entitlements|do not have:.*(?:Paid API key|Google AI Pro|Google AI Ultra)/i;
export function isEntitlementError(text: string): boolean {
  return AIS2_ENTITLEMENT_ERR.test(String(text || ''));
}

// 按（账号 + 权益级别）记录临时权益冷却，避免误伤该号继续服务免费模型（如 4h / 3.8 Flash）
const tierBlockedUntil = new Map<string, number>();
export function markTierBlocked(accountId: string, req: AIS2ModelRequirement, ms = 300_000): void {
  if (req !== 'pro' && req !== 'ultra') return;
  tierBlockedUntil.set(`${accountId}:${req}`, now() + ms);
}
export function isTierBlocked(accountId: string, req: AIS2ModelRequirement): boolean {
  if (req !== 'pro' && req !== 'ultra') return false;
  const cur = now();
  if (req === 'pro') return (tierBlockedUntil.get(`${accountId}:pro`) || 0) > cur;
  return (tierBlockedUntil.get(`${accountId}:ultra`) || 0) > cur || (tierBlockedUntil.get(`${accountId}:pro`) || 0) > cur;
}
export function clearTierBlock(accountId: string): void {
  tierBlockedUntil.delete(`${accountId}:pro`);
  tierBlockedUntil.delete(`${accountId}:ultra`);
}

export function ais2Anon(accountId: string): string {
  const r = one('SELECT rowid AS n FROM aistudio2_accounts WHERE account_id = ?', accountId);
  return '#' + String(r?.n || 0).padStart(2, '0');
}

export function ais2Email(accountId: string): string {
  const r = one('SELECT email FROM aistudio2_accounts WHERE account_id = ?', accountId);
  return r?.email ? String(r.email) : accountId;
}

// ---------- AIStudio2API admin client ----------
type ApiReply = { status: number; j: any; text: string };
let adminCookie = '';

async function loginAdmin(): Promise<string> {
  if (!config.aistudio2AdminPass) return '';
  const r = await fetch(config.aistudio2URL + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: config.aistudio2AdminUser || 'admin',
      password: config.aistudio2AdminPass,
      remember: true,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error('aistudio2 login ' + r.status);
  for (const c of r.headers.getSetCookie()) {
    if (c.startsWith('aistudio_admin=')) {
      adminCookie = c.split(';')[0];
      return adminCookie;
    }
  }
  return adminCookie;
}

async function adminReq(method: string, path: string, body?: unknown, timeoutMs = 30000): Promise<ApiReply> {
  if (config.aistudio2AdminPass && !adminCookie) await loginAdmin();
  const once = async (): Promise<ApiReply> => {
    const headers: Record<string, string> = {};
    if (adminCookie) headers.Cookie = adminCookie;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const r = await fetch(config.aistudio2URL + path, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    let j: any = null;
    try { j = text ? JSON.parse(text) : null; } catch {}
    return { status: r.status, j, text };
  };
  let rep = await once();
  if (rep.status === 401 && config.aistudio2AdminPass) {
    adminCookie = '';
    await loginAdmin();
    rep = await once();
  }
  return rep;
}

const apiMsg = (j: any) =>
  String(j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || j?.message || '').replace(/\s+/g, ' ').trim();

async function backendRemove(email: string) {
  const r = await adminReq('DELETE', '/api/accounts/' + encodeURIComponent(email), undefined, 15000);
  if (r.status !== 204 && r.status !== 200 && r.status !== 404) {
    throw new Error('aistudio2 remove ' + r.status);
  }
}

async function ensureStarted() {
  try {
    const st = await adminReq('GET', '/api/status', undefined, 10000);
    if (st.status === 200 && st.j && st.j.running === false) {
      await adminReq('POST', '/api/control/start', {}, 15000);
    }
  } catch {}
}

/** Support Cookie-Editor JSON, raw header, Netscape, AND the old/new Tampermonkey {cookies, authUser} wrappers. */
export function unwrapCookieInput(raw: string): { cookieText: string; preferredAuthUser: number | null } {
  const t = raw.trim();
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t);
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        const au = Number(j.authUser ?? j.auth_user);
        const preferredAuthUser = Number.isInteger(au) && au >= 0 ? au : null;
        if (typeof j.cookies === 'string' && j.cookies.trim()) {
          return { cookieText: j.cookies.trim(), preferredAuthUser };
        }
        if (Array.isArray(j.cookies) && j.cookies.length) {
          return { cookieText: JSON.stringify(j.cookies), preferredAuthUser };
        }
      }
    } catch {}
  }
  return { cookieText: t, preferredAuthUser: null };
}

export type Verdict = { state: 'alive' | 'dead' | 'unknown'; tier?: string | null; error?: string };
const TRANSIENT = /network error|fetch failed|timed? ?out|timeout|aborted|socket|ECONN|ENOTFOUND|EAI_AGAIN|EPIPE|\bHTTP 5\d\d\b|temporarily unavailable/i;
// 出口代理地区暂不被 AI Studio 支持属于节点环境问题，不应判为账号失效并删除
const REGION_UNSUPPORTED = /region not supported|不支持当前出口地区|available-regions/i;
// 后端目录或账号已存在冲突，不能误判为“号无效”或盲目删除后端账号
const ACCOUNT_EXISTS = /账户已存在|already exists/i;

function normTier(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  return v.trim().toUpperCase().slice(0, 20);
}

async function refreshAccount(email: string): Promise<Verdict> {
  let r: ApiReply;
  try {
    r = await adminReq('POST', `/api/accounts/${encodeURIComponent(email)}/refresh`, {}, 90000);
  } catch (e) {
    return { state: 'unknown', error: (e as Error).message };
  }
  if (r.status === 404) return { state: 'dead', error: '新后端里找不到这个号' };
  if (r.status >= 500) {
    const msg = apiMsg(r.j) || `新后端返回 ${r.status}`;
    return TRANSIENT.test(msg) || r.status === 502 || r.status === 503 || r.status === 504
      ? { state: 'unknown', error: msg }
      : { state: 'unknown', error: msg };
  }
  const acc = r.j?.account;
  if (r.status === 200 && acc) {
    if (acc.state === 'ready' && acc.enabled !== false) {
      return { state: 'alive', tier: normTier(acc.benefit_tier || r.j?.tier) };
    }
    const accMsg = String(acc.message || acc.state || '账号已失效').slice(0, 200);
    if (REGION_UNSUPPORTED.test(accMsg)) {
      return { state: 'unknown', error: accMsg };
    }
    if (acc.state === 'auth_required' || acc.state === 'restricted' || acc.enabled === false) {
      return { state: 'dead', error: accMsg };
    }
  }
  const msg = apiMsg(r.j) || `新后端返回 ${r.status}`;
  if (REGION_UNSUPPORTED.test(msg)) return { state: 'unknown', error: msg };
  if (r.status === 400 || r.status === 401 || r.status === 403) return { state: 'dead', error: msg };
  return { state: 'unknown', error: msg };
}

// Serialize mutations & checks so imports, refreshes and deletes do not interleave.
let lock: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const job = lock.then(fn);
  lock = job.catch(() => {});
  return job;
}

// ---------- views ----------
export function view(r: Row) {
  const status = String(r.status || 'valid');
  const err = r.last_error || null;
  return {
    id: r.account_id,
    email: r.email || null,
    tier: r.tier || null,
    label: r.label || r.email || null,
    status,
    enabled: r.enabled !== 0,
    weight: normalizeWeight(r.weight),
    shared: !!r.shared,
    checkedAt: r.last_checked_at || null,
    error: err,
    reason: diagnoseAccountError(status, err),
    created: r.created_at,
  };
}
export function listFor(userId: number) {
  return all('SELECT * FROM aistudio2_accounts WHERE owner_id = ? ORDER BY created_at', userId).map(view);
}
export function listAll() {
  return all(`SELECT a.*, u.name AS owner_name FROM aistudio2_accounts a LEFT JOIN users u ON u.id = a.owner_id ORDER BY a.status DESC, a.created_at`)
    .map((r) => ({ ...view(r), ownerId: r.owner_id, owner: r.owner_name || '' }));
}

const short = (s: string | undefined) => (s ? s.slice(0, 200) : null);
function markDead(accountId: string, error: string | undefined, inRelay: boolean) {
  run(`UPDATE aistudio2_accounts SET status = 'dead', in_relay = ?, last_checked_at = ?, last_error = ?, updated_at = ? WHERE account_id = ?`,
    inRelay ? 1 : 0, now(), short(error), now(), accountId);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function upload(userId: number, cookies: string, shared = false) {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const text = cookies.trim();
  if (!text) throw new HttpError(400, 'aistudio_cookie', '请粘贴 Cookie');
  if (text.length > 131072) throw new HttpError(400, 'aistudio_cookie', 'Cookie 太长');
  const { cookieText, preferredAuthUser } = unwrapCookieInput(text);

  return serial(async () => {
    // Step 1: Discover Google account(s) without mutating backend state yet.
    let disc: ApiReply;
    try {
      disc = await adminReq('POST', '/api/accounts/import/cookies/discover', { cookies: cookieText }, 45000);
    } catch {
      throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）暂时连不上，请稍后再试');
    }
    if (disc.status === 401 || disc.status === 403) {
      throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）鉴权异常，请联系管理员');
    }
    if (disc.status !== 200 || !Array.isArray(disc.j?.accounts)) {
      throw new HttpError(400, 'aistudio_cookie', apiMsg(disc.j) || 'Cookie 格式无效');
    }

    const found: any[] = disc.j.accounts;
    let cand: any = null;
    if (preferredAuthUser !== null) {
      cand = found.find((a) => Number(a?.auth_user) === preferredAuthUser) || null;
      if (cand) {
        if (cand.restricted) {
          const detail = String(cand.message || cand.error || '').replace(/\s+/g, ' ').trim();
          throw new HttpError(400, 'aistudio_dead', detail ? `这个号在 Google AI Studio 受限：${detail.slice(0, 160)}` : '这个号在 Google AI Studio 受限，无法使用');
        }
        if (cand.signed_out) throw new HttpError(400, 'aistudio_cookie', 'Cookie 已退出登录，请重新登录 AI Studio 后导出');
        if (cand.error || !cand.email) throw new HttpError(400, 'aistudio_cookie', 'Cookie 无效：' + String(cand.error || '无法识别邮箱').slice(0, 160));
      }
    }
    if (!cand) {
      const usable = found.filter((a) => a && typeof a.email === 'string' && a.email.trim() && !a.signed_out && !a.restricted && !a.error);
      if (!usable.length) {
        const resAcc = found.find((a) => a?.restricted);
        if (resAcc) {
          const detail = String(resAcc.message || resAcc.error || '').replace(/\s+/g, ' ').trim();
          throw new HttpError(400, 'aistudio_dead', detail ? `这个号在 Google AI Studio 受限：${detail.slice(0, 160)}` : '这个号在 Google AI Studio 受限，无法使用');
        }
        if (found.some((a) => a?.signed_out)) throw new HttpError(400, 'aistudio_cookie', 'Cookie 已退出登录，请重新登录 AI Studio 后导出');
        const firstErr = found.find((a) => a?.error)?.error;
        throw new HttpError(400, 'aistudio_cookie', firstErr ? 'Cookie 校验失败：' + String(firstErr).slice(0, 160) : '未识别到有效的 Google 账号，请导出完整 Cookie 后重试');
      }
      cand = usable.find((a) => Number(a.auth_user) === 0) || usable[0];
    }

    const email = String(cand.email).trim().toLowerCase();
    const authUser = Number.isInteger(Number(cand.auth_user)) ? Number(cand.auth_user) : 0;
    const id = ais2Id(email);

    // Step 2: Check ownership in new pool AND cross-check old AI Studio pool BEFORE writing cookies!
    const existing = one('SELECT * FROM aistudio2_accounts WHERE account_id = ? OR email = ?', id, email);
    if (existing && existing.owner_id !== userId) {
      throw new HttpError(409, 'aistudio_taken', '这个号已经被别人上传过');
    }
    if (!existing && Number(one('SELECT COUNT(*) AS n FROM aistudio2_accounts WHERE owner_id = ?', userId)?.n || 0) >= MAX_PER_USER) {
      throw new HttpError(400, 'aistudio_too_many', `每人最多 ${MAX_PER_USER} 个号`);
    }

    // Step 3: Import into AIStudio2API and wait for async validation task.
    let imp: ApiReply;
    try {
      imp = await adminReq('POST', '/api/accounts/import/cookies', {
        items: [{ email, cookies: cookieText, auth_user: authUser }],
      }, 30000);
    } catch {
      throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）暂时连不上，请稍后再试');
    }
    if ((imp.status !== 202 && imp.status !== 200) || !imp.j?.task?.id) {
      throw new HttpError(400, 'aistudio_cookie', apiMsg(imp.j) || '导入任务创建失败');
    }

    const taskId = String(imp.j.task.id);
    let doneTask: any = imp.j.task;
    const deadline = Date.now() + 120000;
    try {
      while (doneTask?.state === 'running' && Date.now() < deadline) {
        await sleep(600);
        const tr = await adminReq('GET', '/api/accounts/tasks', undefined, 15000);
        if (tr.status === 200 && Array.isArray(tr.j?.tasks)) {
          const foundTask = tr.j.tasks.find((t: any) => String(t?.id) === taskId);
          if (foundTask) doneTask = foundTask;
          else break;
        }
      }
    } finally {
      await adminReq('DELETE', '/api/accounts/tasks/' + encodeURIComponent(taskId), undefined, 10000).catch(() => {});
    }

    if (doneTask?.state === 'running') {
      if (!existing || existing.status !== 'valid') await backendRemove(email).catch(() => {});
      throw new HttpError(503, 'aistudio_check_failed', '账号校验超时，请稍后再试');
    }

    const item = Array.isArray(doneTask?.items) ? doneTask.items[0] : null;
    if (doneTask?.state === 'failed' || item?.state === 'failed') {
      const err = String(item?.error || doneTask?.error || '校验未通过').replace(/\s+/g, ' ').trim();
      if (ACCOUNT_EXISTS.test(err)) {
        // 避免误删后台有效账号，区分“残留空壳目录冲突”与“后端已有同邮箱账号”
        const curList = await adminReq('GET', '/api/accounts', undefined, 15000).catch(() => ({ status: 0, j: null, text: '' }));
        const rawList = Array.isArray(curList.j) ? curList.j : (curList.j?.accounts || curList.j?.items || []);
        const inBackend = Array.isArray(rawList)
          && rawList.some((a: any) => String(a?.id || '').toLowerCase() === email);
        if (inBackend) {
          throw new HttpError(409, 'aistudio_taken', '这个号已存在于后端池中，请联系管理员处理');
        }
        throw new HttpError(503, 'aistudio_conflict', '后端存在旧缓存目录冲突，系统正在自动清理，请 1～2 分钟后重试');
      }
      if (REGION_UNSUPPORTED.test(err)) {
        if (!existing || existing.status !== 'valid') await backendRemove(email).catch(() => {});
        throw new HttpError(503, 'aistudio_region_unsupported', '当前出口地区暂不支持 AI Studio，请稍后重试或联系管理员切换出口节点');
      }
      if (TRANSIENT.test(err) && existing?.status === 'valid') {
        throw new HttpError(503, 'aistudio_check_failed', '暂时无法检测这个号，请稍后再试');
      }
      let removed = true;
      try { await backendRemove(email); } catch { removed = false; }
      if (existing) markDead(existing.account_id, err, !removed);
      if (TRANSIENT.test(err)) throw new HttpError(503, 'aistudio_check_failed', '暂时无法检测这个号，请稍后再试');
      throw new HttpError(400, 'aistudio_dead', '这个号无效：' + err.slice(0, 160));
    }

    // Step 4: Read account state & tier from AIStudio2API and ensure generation plane is running.
    const listRep = await adminReq('GET', '/api/accounts', undefined, 15000).catch(() => ({ status: 0, j: null, text: '' }));
    const backendAcc = Array.isArray(listRep.j?.accounts)
      ? listRep.j.accounts.find((a: any) => String(a?.id || '').toLowerCase() === email)
      : null;
    if (backendAcc?.state !== 'ready' && backendAcc?.state !== 'busy') {
      const err = String(backendAcc?.message || backendAcc?.state || '导入后账号未就绪').slice(0, 160);
      let removed = true;
      try { await backendRemove(email); } catch { removed = false; }
      if (existing) markDead(existing.account_id, err, !removed);
      throw new HttpError(400, 'aistudio_dead', '这个号无效：' + err);
    }

    await ensureStarted();

    const tier = normTier(backendAcc.benefit_tier);
    run(`INSERT INTO aistudio2_accounts(account_id, email, owner_id, tier, label, status, in_relay, last_checked_at, last_error, created_at, updated_at, shared, enabled, weight)
         VALUES(?,?,?,?,?,'valid',1,?,NULL,?,?,?,1,?)
         ON CONFLICT(account_id) DO UPDATE SET email = excluded.email, tier = COALESCE(excluded.tier, aistudio2_accounts.tier), label = excluded.label,
           status = 'valid', enabled = 1, in_relay = 1, last_checked_at = excluded.last_checked_at, last_error = NULL, updated_at = excluded.updated_at`,
      id, email, userId, tier, email, now(), now(), now(), shared ? 1 : 0, DEFAULT_WEIGHT);
    clearTierBlock(id);

    return {
      ...view(one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', id)!),
      deviceBound: !!cand.device_bound,
    };
  });
}

// ---------- 启用开关、调用权重与共享 ----------
export function updateAccount(
  userId: number,
  accountId: string,
  patch: { enabled?: boolean; weight?: number },
  admin = false,
) {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const row = one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId);
  if (!row || (!admin && row.owner_id !== userId)) throw new HttpError(404, 'not_found');
  if (patch.enabled === undefined && patch.weight === undefined) {
    throw new HttpError(400, 'invalid_body', '请提供要更新的字段');
  }
  const sets: string[] = [];
  const params: any[] = [];
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') throw new HttpError(400, 'invalid_enabled', '开关状态必须为布尔值');
    if (patch.enabled && row.status !== 'valid') {
      throw new HttpError(400, 'aistudio_dead', '该账号已失效，请先按提示处理并重新导入后再启用');
    }
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.weight !== undefined) {
    const w = parseWeightInput(patch.weight);
    sets.push('weight = ?');
    params.push(w);
  }
  sets.push('updated_at = ?');
  params.push(now(), accountId);
  run(`UPDATE aistudio2_accounts SET ${sets.join(', ')} WHERE account_id = ?`, ...params);
  return view(one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId)!);
}

export function setShared(userId: number, accountId: string, shared: boolean) {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const row = one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId);
  if (!row || row.owner_id !== userId) throw new HttpError(404, 'not_found');
  run('UPDATE aistudio2_accounts SET shared = ?, updated_at = ? WHERE account_id = ?', shared ? 1 : 0, now(), accountId);
  return view(one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId)!);
}

// ---------- re-check & sweep ----------
async function checkLocked(accountId: string): Promise<Verdict['state'] | 'skip'> {
  const row = one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId);
  if (!row || row.status !== 'valid') return 'skip';
  const v = await refreshAccount(String(row.email));
  if (v.state === 'alive') {
    run('UPDATE aistudio2_accounts SET tier = COALESCE(?, tier), last_checked_at = ?, last_error = NULL, updated_at = ? WHERE account_id = ?',
      v.tier ?? null, now(), now(), accountId);
    if (v.tier === 'PRO' || v.tier === 'ULTRA') clearTierBlock(accountId);
  } else if (v.state === 'dead') {
    let removed = true;
    try { await backendRemove(String(row.email)); } catch { removed = false; }
    markDead(accountId, v.error, !removed);
  } else {
    if (v.error && REGION_UNSUPPORTED.test(v.error)) {
      run('UPDATE aistudio2_accounts SET last_checked_at = ?, last_error = ?, updated_at = ? WHERE account_id = ?',
        now(), short(v.error), now(), accountId);
    }
    console.warn('[aistudio2] check inconclusive', accountId, v.error);
  }
  return v.state;
}

export async function recheck(userId: number, accountId: string, admin = false) {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const row = one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId);
  if (!row || (!admin && row.owner_id !== userId)) throw new HttpError(404, 'not_found');
  if (row.status !== 'valid') throw new HttpError(400, 'aistudio_dead', '这个号已失效，请重新上传');
  const state = await serial(() => checkLocked(accountId));
  return { state, account: view(one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId)!) };
}

const recentReactive = new Map<string, number>();
/** Non-blocking reactive check when gateway sees 401/403 from a pinned account. */
export function notifyAuthSuspect(accountId: string) {
  if (!aistudio2On()) return;
  const last = recentReactive.get(accountId) || 0;
  if (now() - last < 180000) return;
  recentReactive.set(accountId, now());
  void serial(() => checkLocked(accountId)).catch(() => {});
}

export async function sweep() {
  if (!aistudio2On()) return { checked: 0, dead: 0 };
  return serial(async () => {
    let checked = 0, dead = 0;
    for (const r of all(`SELECT account_id FROM aistudio2_accounts WHERE status = 'valid' AND enabled = 1 ORDER BY last_checked_at`)) {
      const s = await checkLocked(String(r.account_id));
      if (s !== 'skip') checked++;
      if (s === 'dead') dead++;
    }
    for (const r of all(`SELECT account_id, email FROM aistudio2_accounts WHERE status != 'valid' AND in_relay = 1`)) {
      try {
        await backendRemove(String(r.email));
        run('UPDATE aistudio2_accounts SET in_relay = 0 WHERE account_id = ?', r.account_id);
      } catch {}
    }
    const validCount = Number(one(`SELECT COUNT(*) AS n FROM aistudio2_accounts WHERE status = 'valid'`)?.n || 0);
    if (validCount > 0) await ensureStarted().catch(() => {});
    return { checked, dead };
  });
}

// ---------- delete ----------
export async function remove(userId: number, accountId: string, admin = false) {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const row = one('SELECT * FROM aistudio2_accounts WHERE account_id = ?', accountId);
  if (!row || (!admin && row.owner_id !== userId)) throw new HttpError(404, 'not_found');
  await serial(async () => {
    try {
      await backendRemove(String(row.email));
    } catch {
      throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）暂时连不上，请稍后再试');
    }
    run('DELETE FROM exit_bindings WHERE kind = ? AND (acc_id = ? OR lower(acc_id) = ?)', 'ais2', accountId, String(row.email).toLowerCase());
    run('DELETE FROM aistudio2_accounts WHERE account_id = ?', accountId);
  });
  return { ok: true };
}

let lastTierSyncAt = 0;
let tierSyncInflight: Promise<number> | null = null;
/** 轻量读取后端本地 /api/accounts 同步最新 benefit_tier 至门户库（不触发上游 Google refresh） */
export async function syncTiersFromBackend(force = false): Promise<number> {
  if (!aistudio2On()) return 0;
  if (!force && now() - lastTierSyncAt < 5_000) return 0;
  if (tierSyncInflight) return tierSyncInflight;
  lastTierSyncAt = now();
  const job = (async () => {
    try {
      const list = await listRawAccounts();
      let updated = 0;
      const ts = now();
      for (const a of list) {
        if (!a.id || !a.benefitTier) continue;
        const email = a.id.trim().toLowerCase();
        const r = run(
          `UPDATE aistudio2_accounts SET tier = ?, updated_at = ?
           WHERE lower(email) = ? AND status = 'valid' AND COALESCE(tier, '') != ?`,
          a.benefitTier, ts, email, a.benefitTier,
        );
        if (r.changes) {
          updated++;
          if (a.benefitTier === 'PRO' || a.benefitTier === 'ULTRA') {
            clearTierBlock(ais2Id(email));
          }
        }
      }
      return updated;
    } catch {
      return 0;
    }
  })().finally(() => {
    if (tierSyncInflight === job) tierSyncInflight = null;
  });
  tierSyncInflight = job;
  return job;
}

export function startAIStudio2Recheck(): void {
  if (!aistudio2On()) return;
  // 启动时异步热身拉取一次模型权益目录，使首个付费模型请求即可精准跳过不合资格的账号
  void refreshModelCatalog();
  if (config.aistudio2RecheckMinutes <= 0) return;
  const tick = () => sweep().catch((e) => console.error('[aistudio2] recheck failed', (e as Error).message));
  setInterval(tick, config.aistudio2RecheckMinutes * 60000).unref();
  setInterval(() => { void refreshModelCatalog(); }, MODEL_CATALOG_TTL_MS).unref();
  setInterval(() => { void syncTiersFromBackend(true); }, 10 * 60_000).unref();
}

export type RawAccount = {
  id: string;
  label: string;
  enabled: boolean;
  state: string;
  proxy: string;
  locale: string;
  timezone: string;
  /** 后端附带的状态说明（如隔离登录态失效、验证提示等） */
  message?: string;
  /** 后端探测到的账号套餐等级（FREE / PRO / ULTRA） */
  benefitTier?: string | null;
  /** 当前后端为该号拉取到的可用模型数量 */
  modelCount?: number;
  /** 当前正在进行的并发请求数 */
  activeRequests?: number;
  /** 是否为 Google 设备绑定会话（更易出现登录态失效） */
  deviceBound?: boolean;
};
export async function listRawAccounts(): Promise<RawAccount[]> {
  if (!aistudio2On()) return [];
  let rep: ApiReply;
  try {
    rep = await adminReq('GET', '/api/accounts', undefined, 15000);
  } catch {
    throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）暂时连不上，请稍后再试');
  }
  if (rep.status !== 200) throw new HttpError(502, 'aistudio_unreachable', 'AI Studio（新后端）暂时连不上，请稍后再试');
  const arr = Array.isArray(rep.j) ? rep.j : (rep.j?.accounts || rep.j?.items || []);
  return arr.map((a: any) => ({
    id: String(a.id || a.email || ''),
    label: String(a.label || a.id || ''),
    enabled: a.enabled !== false,
    state: String(a.state || ''),
    proxy: String(a.proxy || ''),
    locale: String(a.locale || ''),
    timezone: String(a.timezone || ''),
    message: String(a.message || '').trim(),
    benefitTier: normTier(a.benefit_tier ?? a.benefitTier),
    modelCount: Array.isArray(a.models) ? a.models.length : 0,
    activeRequests: Number(a.active_requests) || 0,
    deviceBound: Boolean(a.device_bound_session ?? a.device_bound),
  }));
}

export async function setAccountProxy(idOrEmail: string, proxyUrl: string): Promise<void> {
  if (!aistudio2On()) throw new HttpError(404, 'not_found');
  const resolved = isAIS2(idOrEmail)
    ? String(one('SELECT email FROM aistudio2_accounts WHERE account_id = ?', idOrEmail)?.email || '')
    : idOrEmail.trim();
  if (!resolved) throw new HttpError(404, 'not_found');
  const list = await listRawAccounts();
  const cur = list.find((a) => a.id.toLowerCase() === resolved.toLowerCase());
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.proxy === proxyUrl) return;
  let rep: ApiReply;
  try {
    rep = await adminReq('PUT', '/api/accounts/' + encodeURIComponent(cur.id), {
      label: cur.label || cur.id,
      enabled: cur.enabled,
      proxy: proxyUrl,
      locale: cur.locale,
      timezone: cur.timezone,
    }, 35000);
  } catch (e) {
    const verify = await listRawAccounts().catch(() => [] as RawAccount[]);
    const after = verify.find((a) => a.id.toLowerCase() === cur.id.toLowerCase());
    if (after && after.proxy === proxyUrl) return;
    const isTimeout = (e as Error)?.name === 'TimeoutError' || /timeout|aborted/i.test(String((e as Error)?.message || ''));
    throw new HttpError(
      isTimeout ? 504 : 502,
      isTimeout ? 'aistudio_proxy_timeout' : 'aistudio_proxy_failed',
      isTimeout ? '切换出口节点超时（该账号可能正在处理请求），请稍后再试' : 'AI Studio（新后端）暂时连不上，请稍后再试',
    );
  }
  if (rep.status !== 200) throw new HttpError(502, 'aistudio_proxy_failed', apiMsg(rep.j) || '更新 AI Studio 代理失败');
}
