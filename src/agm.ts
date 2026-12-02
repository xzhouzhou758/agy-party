// 单共享总 AGM 容器（agy-pot-agm）多租户安全客户端：
// 严格通过 portal.db accounts(owner_id, backend='agm') 隔离多用户凭证归属，提供串行认领锁、全局邮箱防重与代理池增量合并。
import { config } from './config.ts';
import { all, one, run, now } from './db.ts';
import { HttpError, sleep, str } from './util.ts';
import { safeGoogleURL, extractAction, type Cooldown } from './accerr.ts';
import { agmQuotaToPortalQuota, matchModelToPoolKey, poolView, storedQuota, type Quota } from './quota.ts';
import { saveCredentialsFromJsonObject } from './autologin.ts';

export type Cred = {
  id: string;
  userId: number;
  type: string;
  email: string;
  name: string;
  note: string;
  disabled: boolean;
  manualDisabled: boolean;
  status: string; // 'active' | 'error' | 'cooldown' | 'disabled'
  statusMessage: string;
  unavailable: boolean;
  nextRetryAfter: string | null;
  cooldowns: Cooldown[];
  banned: boolean;
  validationBlocked: boolean;
  validationUrl: string | null;
  banAppealUrl: string | null;
  quota: Quota | null;
  rawModels: string[];
  lastUsed: number;
  success: number;
  failed: number;
  lastRefresh: string | null;
};

export type Creds = {
  list: Cred[];
  byId: Map<string, Cred>;
  byEmail: Map<string, Cred>;
};

export type UploadResult = {
  name: string;
  ok: boolean;
  error?: string;
  account?: string;
  email?: string;
  credSaved?: boolean;
};

export type AgmProxyPoolEntry = {
  id: string;
  name: string;
  url: string;
  auth: { username: string; password: string } | null;
  enabled: boolean;
  priority: number;
  tags: string[];
  max_accounts: number | null;
  health_check_url: string | null;
  last_check_time: number | null;
  is_healthy: boolean;
  latency: number | null;
};

const numOr = (v: unknown, d: number | null) => (v == null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));

/** 归一化冷却列表：同时支持数组格式与 AGM live_limited_models 字典格式 */
export function mapCooldowns(raw: unknown): Cooldown[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter((c) => c && typeof c === 'object').map((c: any) => {
      const rem = numOr(c.remaining_seconds ?? c.remainingSeconds, 0)!;
      const at = c.retry_at ?? c.retryAt;
      return {
        scope: String(c.scope || 'auth'),
        model: String(c.model_key ?? c.modelKey ?? c.model ?? ''),
        reason: String(c.reason || ''),
        retryAt: at ? String(at) : rem > 0 ? new Date(Date.now() + rem * 1000).toISOString() : null,
        remainingSeconds: rem,
        backoffLevel: numOr(c.backoff_level ?? c.backoffLevel, null),
        httpStatus: numOr(c.http_status ?? c.httpStatus, null),
      };
    });
  }
  if (typeof raw === 'object') {
    const out: Cooldown[] = [];
    const nowMs = Date.now();
    for (const [modelKey, info] of Object.entries<any>(raw as Record<string, any>)) {
      if (!info || typeof info !== 'object') continue;
      const rawUntil = Number(info.until ?? info.reset_at ?? info.retry_at ?? 0);
      const untilMs = rawUntil > 1e12 ? rawUntil : rawUntil > 0 ? rawUntil * 1000 : 0;
      const rem = Number.isFinite(Number(info.remaining_seconds))
        ? Number(info.remaining_seconds)
        : untilMs > nowMs ? Math.ceil((untilMs - nowMs) / 1000) : 0;
      const retryAt = typeof info.retryAt === 'string'
        ? info.retryAt
        : untilMs > 0 ? new Date(untilMs).toISOString() : (rem > 0 ? new Date(nowMs + rem * 1000).toISOString() : null);
      out.push({
        scope: 'model',
        model: modelKey,
        reason: String(info.reason || 'rate_limited'),
        retryAt,
        remainingSeconds: Math.max(0, rem),
        backoffLevel: numOr(info.backoff_level ?? info.backoffLevel, null),
        httpStatus: numOr(info.status ?? info.http_status, 429),
      });
    }
    return out;
  }
  return [];
}

/** 将 AGM 单条账号 JSON 归一化为门户统一的 Cred 视图对象 */
export function mapCred(f: any, userId = 0, storedNote = ''): Cred {
  const id = String(f?.id || f?.name || '');
  const email = String(f?.email || f?.account || '').trim().toLowerCase();
  const manualDisabled = Boolean(f?.proxy_disabled || f?.manual_proxy_disabled);
  const disabled = Boolean(f?.disabled || manualDisabled);
  const banned = Boolean(f?.banned || f?.quota?.is_forbidden);
  const validationBlocked = Boolean(f?.validation_blocked);
  const validationUrl = f?.validation_url ? safeGoogleURL(String(f.validation_url)) : null;
  const banAppealUrl = f?.ban_appeal_url ? safeGoogleURL(String(f.ban_appeal_url)) : null;

  const cds = [
    ...mapCooldowns(f?.cooldowns),
    ...mapCooldowns(f?.live_limited_models),
  ];

  let nextRetryAfter: string | null = f?.next_retry_after ? String(f.next_retry_after) : null;
  const qosSec = Number(f?.qos_reset_seconds || 0);
  if (!nextRetryAfter && qosSec > 0) {
    nextRetryAfter = new Date(Date.now() + qosSec * 1000).toISOString();
  }
  if (!nextRetryAfter && validationBlocked && Number(f?.validation_blocked_until) > 0) {
    const u = Number(f.validation_blocked_until);
    const ms = u > 1e12 ? u : u * 1000;
    if (ms > Date.now()) nextRetryAfter = new Date(ms).toISOString();
  }
  if (!nextRetryAfter && cds.length) {
    const future = cds.map((c) => (c.retryAt ? Date.parse(c.retryAt) : NaN)).filter((t) => Number.isFinite(t) && t > Date.now());
    if (future.length) nextRetryAfter = new Date(Math.min(...future)).toISOString();
  }

  let statusMessage = String(f?.status_message || '');
  if (!statusMessage) {
    if (validationBlocked) statusMessage = String(f?.validation_blocked_reason || 'VALIDATION_REQUIRED: Verify your account');
    else if (banned) statusMessage = String(f?.banned_reason || f?.banned_code || f?.quota?.forbidden_reason || '403 Account suspended or forbidden');
    else if (f?.disabled && f?.disabled_reason) statusMessage = String(f.disabled_reason);
    else if (manualDisabled && f?.proxy_disabled_reason) statusMessage = String(f.proxy_disabled_reason);
  }

  const isCooling = Boolean(nextRetryAfter && Date.parse(nextRetryAfter) > Date.now()) || f?.qos_status === 'jailed';
  const hasHardError = Boolean(banned || validationBlocked || f?.status === 'error');
  const status = disabled
    ? 'disabled'
    : hasHardError
      ? 'error'
      : isCooling || f?.unavailable
        ? 'cooldown'
        : String(f?.status || 'active');

  const rawLabel = String(f?.custom_label ?? f?.note ?? (f?.name && f.name !== f.email ? f.name : '') ?? storedNote ?? '').trim();
  const quota = f?.quota ? agmQuotaToPortalQuota(f.quota) : null;
  const rawModels = Array.isArray(f?.quota?.models)
    ? f.quota.models.filter((m: any) => m?.name && !/disabled/i.test(String(m.name))).map((m: any) => String(m.name))
    : [];

  return {
    id,
    userId,
    type: 'antigravity',
    email,
    name: rawLabel,
    note: rawLabel,
    disabled,
    manualDisabled,
    status,
    statusMessage,
    unavailable: Boolean(f?.unavailable || isCooling),
    nextRetryAfter,
    cooldowns: cds,
    banned,
    validationBlocked,
    validationUrl,
    banAppealUrl,
    quota,
    rawModels,
    lastUsed: Number(f?.last_used || 0),
    success: Number(f?.success) || 0,
    failed: Number(f?.failed) || 0,
    lastRefresh: f?.last_refresh ? String(f.last_refresh) : null,
  };
}

/** 向共享总 AGM 实例发起管理端 HTTP 请求 */
export async function agmReq(method: string, path: string, body?: unknown, timeoutMs = 15000): Promise<any> {
  const baseUrl = (process.env.AGM_BASE_URL || config.agmBaseUrl).replace(/\/+$/, '');
  const apiKey = process.env.AGM_API_KEY !== undefined ? process.env.AGM_API_KEY : config.agmApiKey;
  const adminPwd = process.env.AGM_ADMIN_PASSWORD !== undefined ? process.env.AGM_ADMIN_PASSWORD : config.agmAdminPassword;
  const token = path.startsWith('/api/') && adminPwd ? adminPwd : apiKey;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = 'Bearer ' + token;
    headers['x-api-key'] = token;
  }
  let rawBody: string | undefined;
  if (body !== undefined) {
    rawBody = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(baseUrl + path, {
      method,
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new HttpError(502, 'agm_unreachable', `总凭证服务连接失败：${String((e as Error)?.message || e).slice(0, 160)}`);
  }
  const text = await res.text();
  let data: any = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const msg = (typeof data === 'object' && data ? data.error?.message || data.error || data.message : text) || `HTTP ${res.status}`;
    throw new HttpError(res.status === 404 ? 404 : res.status === 400 ? 400 : 502, 'agm_error', String(msg).slice(0, 200));
  }
  return data;
}

// ============================================================================
// 总 AGM 账号快照短时缓存与多租户归属隔离
// ============================================================================
type MasterEntry = { id: string; email: string; raw: any };
type MasterSnapshot = {
  at: number;
  list: MasterEntry[];
  byId: Map<string, MasterEntry>;
  byEmail: Map<string, MasterEntry>;
};

let masterCache: MasterSnapshot | null = null;
let masterInflight: Promise<MasterSnapshot> | null = null;

/** 使总 AGM 内存快照缓存立即失效 */
export function invalidateAgmCache() {
  masterCache = null;
}

async function fetchMasterSnapshot(maxAgeMs = 1500): Promise<MasterSnapshot> {
  if (maxAgeMs > 0 && masterCache && Date.now() - masterCache.at <= maxAgeMs) {
    return masterCache;
  }
  if (maxAgeMs > 0 && masterInflight) {
    return masterInflight;
  }
  const p = (async (): Promise<MasterSnapshot> => {
    const data = await agmReq('GET', '/api/accounts', undefined, 10000);
    const rawList: any[] = Array.isArray(data?.accounts) ? data.accounts : Array.isArray(data) ? data : [];
    const list: MasterEntry[] = [];
    const byId = new Map<string, MasterEntry>();
    const byEmail = new Map<string, MasterEntry>();
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const id = String(item.id);
      const email = String(item.email || '').trim().toLowerCase();
      const entry: MasterEntry = { id, email, raw: item };
      list.push(entry);
      byId.set(id, entry);
      if (email) byEmail.set(email, entry);
    }
    const snap: MasterSnapshot = { at: Date.now(), list, byId, byEmail };
    masterCache = snap;
    return snap;
  })().finally(() => {
    if (masterInflight === p) masterInflight = null;
  });

  if (maxAgeMs > 0) masterInflight = p;
  return p;
}

/** 将属于指定用户的 AGM 账号最新状态与配额同步回门户 portal.db（绝不改写已有其他用户的 owner_id） */
function syncOwnedCredToDb(userId: number, cred: Cred, rawItem?: any) {
  if (!cred.id) return;
  const t = now();
  const existing = one('SELECT owner_id, backend FROM accounts WHERE auth_id = ?', cred.id);
  if (existing && existing.backend === 'agm' && existing.owner_id != null && Number(existing.owner_id) !== userId) {
    // 硬防护：绝不允许跨用户覆盖已有凭证的归属权
    return;
  }

  run(
    `INSERT INTO accounts(auth_id, owner_id, email, shared, backend, note, created_at)
     VALUES(?, ?, ?, 0, 'agm', ?, ?)
     ON CONFLICT(auth_id) DO UPDATE SET
       owner_id = CASE WHEN accounts.backend = 'agm' AND accounts.owner_id IS NOT NULL THEN accounts.owner_id ELSE excluded.owner_id END,
       email = CASE WHEN excluded.email != '' THEN excluded.email ELSE accounts.email END,
       backend = 'agm'`,
    cred.id, userId, cred.email, cred.note || null, t,
  );

  if (cred.note) {
    run("UPDATE accounts SET note = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", cred.note, cred.id, userId);
  }

  // 同步原生配额快照（仅当 AGM 配额更新时间不早于数据库已有记录时覆盖，避免冲掉刚写入的刷新报错）
  if (cred.quota) {
    const qUpdatedSec = Number(rawItem?.quota?.last_updated ?? rawItem?.quota?.updated_at ?? 0);
    const qAt = qUpdatedSec > 1e12 ? qUpdatedSec : qUpdatedSec > 0 ? qUpdatedSec * 1000 : 0;
    const prev = one("SELECT quota_at FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", cred.id, userId);
    const prevAt = Number(prev?.quota_at || 0);
    if (prevAt === 0 || (qAt > 0 && qAt >= prevAt)) {
      const forbiddenErr = rawItem?.quota?.is_forbidden
        ? ('403 ' + String(rawItem?.quota?.forbidden_reason || 'Account forbidden')).slice(0, 200)
        : null;
      run(
        "UPDATE accounts SET quota_json = ?, quota_at = ?, quota_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
        JSON.stringify(cred.quota), qAt || t, forbiddenErr, cred.id, userId,
      );
    }
  }

  // 同步 Google 403 验证或申诉链接
  const actionUrl = cred.validationUrl || cred.banAppealUrl;
  const actionKind = cred.validationUrl ? 'verify' : cred.banAppealUrl ? 'appeal' : null;
  if (actionUrl && actionKind) {
    run(
      "UPDATE accounts SET action_url = ?, action_kind = ?, action_at = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
      actionUrl, actionKind, t, cred.id, userId,
    );
  } else if (cred.statusMessage) {
    const extracted = extractAction(cred.statusMessage);
    if (extracted) {
      run(
        "UPDATE accounts SET action_url = ?, action_kind = ?, action_at = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
        extracted.url, extracted.kind, t, cred.id, userId,
      );
    }
  } else if (!cred.banned && !cred.validationBlocked && !cred.disabled) {
    run(
      `UPDATE accounts
       SET action_url = NULL, action_kind = NULL, action_at = NULL,
           appealed_at = NULL, appeal_checked_at = NULL, appeal_released_at = NULL,
           appeal_notified_at = NULL, appeal_check_err = NULL
       WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'
         AND (action_url IS NOT NULL OR appealed_at IS NOT NULL OR appeal_released_at IS NOT NULL)`,
      cred.id, userId,
    );
  }
}

function buildCredsMap(list: Cred[]): Creds {
  const byId = new Map<string, Cred>();
  const byEmail = new Map<string, Cred>();
  for (const c of list) {
    if (c.id) byId.set(c.id, c);
    if (c.email) byEmail.set(c.email.toLowerCase(), c);
  }
  return { list, byId, byEmail };
}

/** 校验指定 AGM 凭证必须严格归属于当前用户，否则立即抛 404 拒绝越权访问 */
function assertAccountOwnedBy(userId: number, accountId: string) {
  const row = one("SELECT auth_id, email FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", accountId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该个人凭证或无权操作');
  return row;
}

/**
 * 获取指定用户名下已认领的真实 AGM 凭证列表（严格按 owner_id 过滤，绝不返回他人或未认领账号）。
 */
export async function listUserAccounts(userId: number, opts: { wake?: boolean; maxAgeMs?: number } = {}): Promise<Creds> {
  const maxAgeMs = opts.maxAgeMs ?? (opts.wake === true ? 0 : 1500);
  const snap = await fetchMasterSnapshot(maxAgeMs);
  const ownedRows = all("SELECT auth_id, note, quota_json FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", userId);

  const list: Cred[] = [];
  for (const r of ownedRows) {
    const aid = String(r.auth_id);
    const entry = snap.byId.get(aid);
    if (!entry) {
      // 该账号已在总 AGM 实例中被物理移除，清理对应的 backend='agm' 行（保留 backend IS NULL 的历史旧记录不动）
      run("DELETE FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, userId);
      run("DELETE FROM exit_bindings WHERE kind = 'agm' AND acc_id = ?", aid);
      continue;
    }
    const cred = mapCred(entry.raw, userId, String(r.note || ''));
    syncOwnedCredToDb(userId, cred, entry.raw);
    if (!cred.quota) cred.quota = storedQuota(r);
    list.push(cred);
  }

  return buildCredsMap(list);
}

/** 汇总全站所有门户用户已登记认领的 AGM 凭证（管理后台与定时任务使用） */
export async function listAllOwnedAccounts(useCache = true): Promise<Creds> {
  const snap = await fetchMasterSnapshot(useCache ? 1500 : 0);
  const ownedRows = all("SELECT auth_id, owner_id, note, quota_json FROM accounts WHERE owner_id IS NOT NULL AND backend = 'agm' ORDER BY created_at");
  const list: Cred[] = [];
  for (const r of ownedRows) {
    const aid = String(r.auth_id);
    const uid = Number(r.owner_id);
    const entry = snap.byId.get(aid);
    if (!entry) continue;
    const cred = mapCred(entry.raw, uid, String(r.note || ''));
    syncOwnedCredToDb(uid, cred, entry.raw);
    if (!cred.quota) cred.quota = storedQuota(r);
    list.push(cred);
  }
  return buildCredsMap(list);
}

/** 双重验真：确认 AGM 实时配额返回无 403 封禁且带有真实可用模型/配额桶，防止空响应误判解封 */
export function isQuotaProvenHealthy(rawQuota: any, q: Quota | null): boolean {
  if (!rawQuota || typeof rawQuota !== 'object' || !q) return false;
  if (rawQuota.is_forbidden === true) return false;
  const reason = String(rawQuota.forbidden_reason || '').trim();
  if (reason && /\b403\b|forbidden|tos_violation|violat|suspend|disabl|validation_required/i.test(reason)) return false;
  const hasModels = Array.isArray(q.models) && q.models.length > 0;
  const hasWindows = Array.isArray(q.windows) && q.windows.length > 0;
  const hasGroups = Array.isArray(q.groups) && q.groups.length > 0;
  return hasModels || hasWindows || hasGroups;
}

/** 刷新指定用户名下全部非认罪凭证的配额（跳过蹲审中/已放出待启用的认罪号，避免批量撞 403） */
export async function refreshUserQuotas(userId: number): Promise<Creds> {
  const owned = all(
    "SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm' AND appealed_at IS NULL AND appeal_released_at IS NULL",
    userId,
  );
  for (const r of owned) {
    await refreshSingleAccountQuota(userId, String(r.auth_id), 30000).catch(() => {});
  }
  return listUserAccounts(userId, { maxAgeMs: 0 });
}

/** 刷新指定用户名下单个 AGM 凭证的实时配额并落库；若认罪号经双重验真已解封，保持关闭并触发报喜 */
export async function refreshSingleAccountQuota(
  userId: number,
  accountId: string,
  timeoutMs = 45000,
  opts: { deferReleaseNotify?: boolean } = {},
): Promise<Quota | null> {
  assertAccountOwnedBy(userId, accountId);
  const prev = one(
    "SELECT appealed_at, appeal_released_at FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
    accountId, userId,
  );
  const isAppealing = prev?.appealed_at != null && prev?.appeal_released_at == null;
  const alreadyReleased = prev?.appeal_released_at != null;
  try {
    const rawQuota = await agmReq('GET', `/api/accounts/${encodeURIComponent(accountId)}/quota`, undefined, timeoutMs);
    invalidateAgmCache();
    const q = agmQuotaToPortalQuota(rawQuota);
    const t = now();
    const healthy = isQuotaProvenHealthy(rawQuota, q);
    if (q) {
      const err = rawQuota?.is_forbidden ? ('403 ' + String(rawQuota?.forbidden_reason || 'Account forbidden')).slice(0, 200) : null;
      run(
        "UPDATE accounts SET quota_json = ?, quota_at = ?, quota_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
        JSON.stringify(q), t, err, accountId, userId,
      );
      if (isAppealing) {
        if (healthy) {
          // 认罪号经双重验真已放出：先查底层快照确认若被 AGM 自动开启则立即关停（绝不先触发同步误清 appealed_at）
          const snap = await fetchMasterSnapshot(0).catch(() => null);
          const rawAcc = snap?.byId.get(accountId)?.raw;
          if (rawAcc && !rawAcc.disabled && !rawAcc.proxy_disabled && !rawAcc.manual_proxy_disabled) {
            await setAccountEnabled(userId, accountId, false, '已解封放出，保持关闭待启用').catch(() => {});
          }
          run(
            `UPDATE accounts
             SET action_url = NULL, action_kind = NULL, action_at = NULL,
                 auto_disabled_at = NULL, auto_disabled_reason = NULL,
                 appeal_checked_at = ?, appeal_released_at = ?, appeal_check_err = NULL
             WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'`,
            t, t, accountId, userId,
          );
          await listUserAccounts(userId, { maxAgeMs: 0 }).catch(() => {});
          if (!opts.deferReleaseNotify) {
            import('./bot.ts').then((b) => b.notifyAppealReleases()).catch(() => {});
          }
          return q;
        }
        // 仍在关禁闭或上游未返回有效模型列表：仅记录本次探狱时间，绝不误清 appealed_at
        const checkErr = rawQuota?.is_forbidden ? null : '上游未返回有效模型额度，暂维持蹲审状态';
        run(
          "UPDATE accounts SET appeal_checked_at = ?, appeal_check_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
          t, checkErr, accountId, userId,
        );
      } else if (healthy && !alreadyReleased) {
        run(
          "UPDATE accounts SET action_url = NULL, action_kind = NULL, action_at = NULL WHERE auth_id = ? AND owner_id = ? AND backend = 'agm' AND action_url IS NOT NULL",
          accountId, userId,
        );
      }
    } else if (isAppealing) {
      run(
        "UPDATE accounts SET appeal_checked_at = ?, appeal_check_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
        t, '上游返回空配额响应，暂维持蹲审状态', accountId, userId,
      );
    }
    await listUserAccounts(userId, { maxAgeMs: 0 }).catch(() => {});
    return q;
  } catch (e) {
    const t = now();
    const msg = String((e as Error)?.message || e).slice(0, 200);
    if (isAppealing) {
      run(
        "UPDATE accounts SET quota_at = ?, quota_err = ?, appeal_checked_at = ?, appeal_check_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
        t, msg, t, msg, accountId, userId,
      );
    } else {
      run("UPDATE accounts SET quota_at = ?, quota_err = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", t, msg, accountId, userId);
    }
    throw e;
  }
}

// ============================================================================
// 全局串行认领互斥锁（oauthFinalizeLock）+ 操作前后快照比对与全局邮箱防重
// ============================================================================
let oauthFinalizeLock: Promise<void> = Promise.resolve();

/** 在全局串行互斥锁内执行账号写入与归属认领，彻底杜绝多用户同池并发抢绑或交叉混淆 */
function withClaimLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = oauthFinalizeLock.then(fn, fn);
  oauthFinalizeLock = next.then(() => {}, () => {});
  return next;
}

/** 查询指定邮箱在门户中已绑定的 owner_id（未绑定返回 null） */
function getPortalOwnerByEmail(email: string): number | null {
  if (!email) return null;
  const r = one("SELECT owner_id FROM accounts WHERE lower(email) = ? AND backend = 'agm' AND owner_id IS NOT NULL", email.trim().toLowerCase());
  return r?.owner_id != null ? Number(r.owner_id) : null;
}

/** 查询指定 AGM account_id 在门户中已绑定的 owner_id（未绑定返回 null） */
function getPortalOwnerById(accountId: string): number | null {
  if (!accountId) return null;
  const r = one("SELECT owner_id FROM accounts WHERE auth_id = ? AND backend = 'agm' AND owner_id IS NOT NULL", accountId);
  return r?.owner_id != null ? Number(r.owner_id) : null;
}

const STANDARD_OAUTH_CLIENT_KEY = 'antigravity_enterprise';
const UNSUPPORTED_GCP_CLIENT_ID_PREFIX = '884354919052-';

/** 发起 Google OAuth 授权流程（强制指定标准反重力客户端，防止复用 AGM 内存残留的 GCP 客户端缓存） */
export async function oauthStart(_userId: number): Promise<{ url: string; state: string }> {
  return withClaimLock(async () => {
    const requestUrl = async (): Promise<string> => {
      // 优先使用 AGM 同步准备接口 /api/accounts/oauth/prepare，回退兼容 /api/auth/url
      let data: any;
      try {
        data = await agmReq('POST', '/api/accounts/oauth/prepare', { oauth_client_key: STANDARD_OAUTH_CLIENT_KEY }, 10000);
      } catch {
        data = await agmReq('GET', `/api/auth/url?oauth_client_key=${encodeURIComponent(STANDARD_OAUTH_CLIENT_KEY)}`, undefined, 10000);
      }
      return String(data?.url || '').trim();
    };

    let urlStr = await requestUrl();
    // 兜底校验：若 AGM 仍返回已下线的 GCP 客户端（884354919052-...，Google 会因未注册 aicode scope 报 403 restricted_client），取消缓存后重试一次
    try {
      const cid = new URL(urlStr).searchParams.get('client_id') || '';
      if (cid.startsWith(UNSUPPORTED_GCP_CLIENT_ID_PREFIX)) {
        await agmReq('POST', '/api/accounts/oauth/cancel', {}, 10000).catch(() => {});
        urlStr = await requestUrl();
      }
    } catch {}

    if (!urlStr) throw new HttpError(502, 'agm_oauth_failed', '未能生成 Google 授权链接');
    let state = '';
    let clientId = '';
    try {
      const parsed = new URL(urlStr);
      state = parsed.searchParams.get('state') || '';
      clientId = parsed.searchParams.get('client_id') || '';
    } catch {}
    if (!state) throw new HttpError(502, 'agm_oauth_failed', '授权链接缺少 state 参数');
    if (clientId.startsWith(UNSUPPORTED_GCP_CLIENT_ID_PREFIX)) {
      throw new HttpError(502, 'agm_oauth_client_mismatch', '授权客户端异常（命中已停用 GCP 客户端），请稍后重试');
    }
    return { url: urlStr, state };
  });
}

/**
 * 解析用户粘贴的 OAuth 回调地址并在串行认领锁（oauthFinalizeLock）内提交换码：
 * 通过比对操作前后的 AGM /api/accounts 快照精确识别目标账号，严防跨用户抢绑或覆盖他人凭证。
 */
export async function oauthSubmitCallback(
  userId: number,
  callbackUrlRaw: string,
  expectedState: string,
): Promise<{ status: 'ok' | 'duplicate' | 'error'; account?: string; email?: string; message?: string }> {
  const trimmed = callbackUrlRaw.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : 'http://' + trimmed);
  } catch {
    throw new HttpError(400, 'invalid_callback', '回调链接格式无效，请完整复制浏览器地址栏链接');
  }

  const errParam = parsedUrl.searchParams.get('error');
  if (errParam) {
    return { status: 'error', message: parsedUrl.searchParams.get('error_description') || errParam };
  }

  const state = parsedUrl.searchParams.get('state') || '';
  const code = parsedUrl.searchParams.get('code') || '';
  if (!state || state !== expectedState) {
    throw new HttpError(400, 'state_mismatch', '授权 state 不匹配或已过期，请重新发起授权');
  }
  if (!code) {
    throw new HttpError(400, 'invalid_callback', '回调链接中未包含授权 code');
  }

  return withClaimLock(async () => {
    const beforeSnap = await fetchMasterSnapshot(0);

    const submitRes = await agmReq('POST', '/api/accounts/oauth/submit-code', { code, state }, 30000);
    let directAcc: any = submitRes && typeof submitRes === 'object' ? (submitRes.account || (submitRes.id ? submitRes : null)) : null;

    // 若 submit-code 仅推进了异步队列而未直接返回账号，尝试调用 /api/accounts/oauth/complete 完成入库
    if (!directAcc) {
      try {
        const comp = await agmReq('POST', '/api/accounts/oauth/complete', {}, 30000);
        if (comp && typeof comp === 'object') directAcc = comp.account || (comp.id ? comp : null);
      } catch {
        // 若由 GET /api/auth/url 后台协程处理，轮询快照差集等待入库完成
      }
    }

    invalidateAgmCache();
    let afterSnap = await fetchMasterSnapshot(0);
    if (!directAcc) {
      for (let i = 0; i < 20; i++) {
        const added = afterSnap.list.find((e) => !beforeSnap.byId.has(e.id));
        if (added) {
          directAcc = added.raw;
          break;
        }
        await sleep(250);
        afterSnap = await fetchMasterSnapshot(0);
      }
    }

    // 综合接口返回与前后快照 diff 定位本次新增或重授权的账号
    let targetRaw = directAcc;
    if (!targetRaw) {
      const freshItems = afterSnap.list.filter((e) => !beforeSnap.byId.has(e.id));
      if (freshItems.length === 1) {
        targetRaw = freshItems[0].raw;
      } else if (freshItems.length === 0) {
        const updatedItems = afterSnap.list.filter((e) => {
          const prev = beforeSnap.byId.get(e.id)?.raw;
          return prev && (prev.last_refresh !== e.raw.last_refresh || prev.disabled !== e.raw.disabled);
        });
        if (updatedItems.length === 1) targetRaw = updatedItems[0].raw;
      }
    }

    const accId = String(targetRaw?.id || '').trim();
    const email = String(targetRaw?.email || '').trim().toLowerCase();
    if (!accId || !email) {
      return { status: 'error', message: '未能识别授权产生的账号，请重新发起授权' };
    }

    const existedBefore = beforeSnap.byId.has(accId) || beforeSnap.byEmail.has(email);
    const prevOwnerById = getPortalOwnerById(accId);
    const prevOwnerByEmail = getPortalOwnerByEmail(email);

    // 冲突判定：
    // 1) 已被门户其他用户拥有（owner_id != userId）；
    // 2) 或在总 AGM 池中原本已存在但并不归属于当前用户（例如站长在 :8890 总后台自用的未登记号）。
    const ownedByOther =
      (prevOwnerById !== null && prevOwnerById !== userId) ||
      (prevOwnerByEmail !== null && prevOwnerByEmail !== userId) ||
      (existedBefore && prevOwnerById !== userId && prevOwnerByEmail !== userId);

    if (ownedByOther) {
      // 仅当本次操作在 AGM 中生成了一个全新的孤立条目时才回滚删除；若原本就在池中则严禁误删原主人的号，并恢复原启停状态！
      if (!beforeSnap.byId.has(accId)) {
        await agmReq('DELETE', `/api/accounts/${encodeURIComponent(accId)}`, undefined, 8000).catch(() => {});
      } else {
        const prevRaw = beforeSnap.byId.get(accId)?.raw;
        const curRaw = afterSnap.byId.get(accId)?.raw;
        const prevDisabled = Boolean(prevRaw?.disabled || prevRaw?.proxy_disabled);
        const curDisabled = Boolean(curRaw?.disabled || curRaw?.proxy_disabled);
        if (prevDisabled !== curDisabled) {
          await agmReq('POST', `/api/accounts/${encodeURIComponent(accId)}/toggle-proxy`, {
            enable: !prevDisabled,
            reason: prevRaw?.proxy_disabled_reason ?? null,
          }, 8000).catch(() => {});
        }
      }
      invalidateAgmCache();
      return { status: 'duplicate', email, message: '该邮箱已被其他用户绑定' };
    }

    const reauthorized = existedBefore && (prevOwnerById === userId || prevOwnerByEmail === userId);
    const mergedRaw = afterSnap.byId.get(accId)?.raw || targetRaw;
    const cred = mapCred(mergedRaw, userId);
    syncOwnedCredToDb(userId, cred, mergedRaw);
    return {
      status: 'ok',
      account: accId,
      email,
      message: reauthorized ? 'reauthorized' : undefined,
    };
  });
}

const RT_RE = /^1\/\/[A-Za-z0-9_\-]{15,512}$/;

/** 导入单条 Refresh Token 至共享总 AGM（串行锁 + 前置查重 + 快照比对防覆盖他人凭证） */
export async function importRefreshToken(
  userId: number,
  rawToken: string,
  hintEmail?: string,
  displayName?: string,
): Promise<UploadResult> {
  const rt = rawToken.trim();
  const label = displayName || (rt.length > 12 ? `${rt.slice(0, 6)}…${rt.slice(-4)}` : rt || 'token');
  if (!RT_RE.test(rt)) {
    return { name: label, ok: false, error: 'invalid_token' };
  }

  const preEmail = hintEmail ? hintEmail.trim().toLowerCase() : '';
  if (preEmail) {
    if (getPortalOwnerByEmail(preEmail) !== null) {
      return { name: label, ok: false, error: 'duplicate', email: preEmail };
    }
  }

  return withClaimLock(async () => {
    try {
      const beforeSnap = await fetchMasterSnapshot(0);
      if (preEmail && (beforeSnap.byEmail.has(preEmail) || getPortalOwnerByEmail(preEmail) !== null)) {
        return { name: label, ok: false, error: 'duplicate', email: preEmail };
      }

      const added = await agmReq('POST', '/api/accounts', { refreshToken: rt }, 30000);
      invalidateAgmCache();
      const afterSnap = await fetchMasterSnapshot(0);

      let targetRaw = added && typeof added === 'object' && added.id ? added : null;
      if (!targetRaw) {
        const diff = afterSnap.list.filter((e) => !beforeSnap.byId.has(e.id));
        if (diff.length === 1) targetRaw = diff[0].raw;
      }

      const accId = String(targetRaw?.id || '').trim();
      const email = String(targetRaw?.email || preEmail || '').trim().toLowerCase();
      if (!accId || !email) {
        return { name: label, ok: false, error: 'failed' };
      }

      // 若该邮箱在导入前就已经存在于总 AGM 池或已被门户任何用户（含本人或他人）绑定：
      // 严禁改写 portal.db 归属权，若产生新 ID 则回滚删除，已有 ID 则保留原主不动！
      const existedBefore = beforeSnap.byId.has(accId) || beforeSnap.byEmail.has(email);
      const existingOwner = getPortalOwnerByEmail(email) ?? getPortalOwnerById(accId);
      if (existedBefore || existingOwner !== null) {
        if (!beforeSnap.byId.has(accId)) {
          await agmReq('DELETE', `/api/accounts/${encodeURIComponent(accId)}`, undefined, 8000).catch(() => {});
        } else {
          const prevRaw = beforeSnap.byId.get(accId)?.raw;
          const curRaw = afterSnap.byId.get(accId)?.raw;
          const prevDisabled = Boolean(prevRaw?.disabled || prevRaw?.proxy_disabled);
          const curDisabled = Boolean(curRaw?.disabled || curRaw?.proxy_disabled);
          if (prevDisabled !== curDisabled) {
            await agmReq('POST', `/api/accounts/${encodeURIComponent(accId)}/toggle-proxy`, {
              enable: !prevDisabled,
              reason: prevRaw?.proxy_disabled_reason ?? null,
            }, 8000).catch(() => {});
          }
        }
        invalidateAgmCache();
        return { name: label, ok: false, error: 'duplicate', email };
      }

      const mergedRaw = afterSnap.byId.get(accId)?.raw || targetRaw;
      const cred = mapCred(mergedRaw, userId);
      syncOwnedCredToDb(userId, cred, mergedRaw);
      return { name: label, ok: true, account: accId, email };
    } catch (e) {
      const msg = String((e as Error)?.message || e);
      const isInvalid = /invalid_grant|unauthorized|invalid.?token|400|401/i.test(msg);
      return { name: label, ok: false, error: isInvalid ? 'invalid_token' : 'failed', email: preEmail || undefined };
    }
  });
}

/** 解析上传的凭证 JSON 对象并导入共享总 AGM（前置拦截已绑定邮箱，100% 保护已有凭证不被触碰） */
export async function uploadCredentialJson(userId: number, name: string, j: any): Promise<UploadResult> {
  if (!j || typeof j !== 'object' || Array.isArray(j)) {
    return { name, ok: false, error: 'invalid' };
  }
  if (j.type !== undefined && j.type !== 'antigravity') {
    return { name, ok: false, error: 'invalid' };
  }
  const email = typeof j.email === 'string' ? j.email.trim().toLowerCase() : '';
  const rt = String(j.refresh_token ?? j.refreshToken ?? j.token?.refresh_token ?? '').trim();
  if (!email || !email.includes('@') || !rt) {
    return { name, ok: false, error: 'invalid' };
  }

  // 前置快速查重：已在门户登记的邮箱直接拦截；若归属当前用户本人且带账密，顺手同步加密账密
  const existingOwner = getPortalOwnerByEmail(email);
  if (existingOwner !== null) {
    const credSaved = existingOwner === userId ? saveCredentialsFromJsonObject(userId, j) : false;
    return { name, ok: false, error: 'duplicate', email, ...(credSaved ? { credSaved: true } : {}) };
  }

  const res = await importRefreshToken(userId, rt, email, name);
  if (res.ok) {
    const credSaved = saveCredentialsFromJsonObject(userId, j);
    return credSaved ? { ...res, credSaved: true } : res;
  }
  if (!res.ok && res.error === 'invalid_token' && !RT_RE.test(rt)) {
    // 兼容非 1// 前缀的测试或特殊格式 refresh_token
    return withClaimLock(async () => {
      try {
        const beforeSnap = await fetchMasterSnapshot(0);
        const ownerNow = getPortalOwnerByEmail(email);
        if (beforeSnap.byEmail.has(email) || ownerNow !== null) {
          const credSaved = ownerNow === userId ? saveCredentialsFromJsonObject(userId, j) : false;
          return { name, ok: false, error: 'duplicate', email, ...(credSaved ? { credSaved: true } : {}) };
        }
        const added = await agmReq('POST', '/api/accounts', { email, refreshToken: rt }, 25000);
        invalidateAgmCache();
        const accId = String(added?.id || '').trim();
        const gotEmail = String(added?.email || email).trim().toLowerCase();
        if (!accId) return { name, ok: false, error: 'failed', email };
        const ownerGot = getPortalOwnerByEmail(gotEmail);
        if (beforeSnap.byId.has(accId) || beforeSnap.byEmail.has(gotEmail) || ownerGot !== null) {
          if (!beforeSnap.byId.has(accId)) {
            await agmReq('DELETE', `/api/accounts/${encodeURIComponent(accId)}`, undefined, 8000).catch(() => {});
            invalidateAgmCache();
          }
          const credSaved = ownerGot === userId ? saveCredentialsFromJsonObject(userId, j) : false;
          return { name, ok: false, error: 'duplicate', email: gotEmail, ...(credSaved ? { credSaved: true } : {}) };
        }
        const cred = mapCred(added, userId);
        syncOwnedCredToDb(userId, cred, added);
        const credSaved = saveCredentialsFromJsonObject(userId, j);
        return { name, ok: true, account: accId, email: gotEmail, ...(credSaved ? { credSaved: true } : {}) };
      } catch {
        return { name, ok: false, error: 'invalid', email };
      }
    });
  }
  return res;
}

/** 切换用户名下单号代理启用/停用状态（强制校验 owner_id 归属） */
export async function setAccountEnabled(userId: number, accountId: string, enable: boolean, reason?: string): Promise<void> {
  assertAccountOwnedBy(userId, accountId);
  await agmReq('POST', `/api/accounts/${encodeURIComponent(accountId)}/toggle-proxy`, {
    enable,
    reason: reason ?? null,
  }, 10000);
  invalidateAgmCache();
}

/** 更新用户名下单号备注标签（强制校验 owner_id 归属） */
export async function setAccountName(userId: number, accountId: string, name: string): Promise<void> {
  assertAccountOwnedBy(userId, accountId);
  const clean = str(name, 40);
  await agmReq('POST', `/api/accounts/${encodeURIComponent(accountId)}/label`, { label: clean }, 10000);
  invalidateAgmCache();
  run("UPDATE accounts SET note = ? WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", clean || null, accountId, userId);
}

/** 从总 AGM 删除该用户名下的指定账号并清理门户关联绑定（强制校验 owner_id 归属） */
export async function deleteAccount(userId: number, accountId: string): Promise<void> {
  const row = assertAccountOwnedBy(userId, accountId);
  await agmReq('DELETE', `/api/accounts/${encodeURIComponent(accountId)}`, undefined, 10000);
  invalidateAgmCache();
  run("DELETE FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", accountId, userId);
  run("DELETE FROM exit_bindings WHERE kind = 'agm' AND (acc_id = ? OR lower(acc_id) = ?)", accountId, String(row.email || '').toLowerCase());
}

/** 导出该用户名下拥有的凭证（强制过滤只允许导出 owner_id === userId 的账号） */
export async function exportAccounts(userId: number, accountIds: string[]): Promise<Array<{ name: string; data: Buffer }>> {
  if (!accountIds.length) return [];
  const ownedSet = new Set<string>(
    all("SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm'", userId).map((r) => String(r.auth_id)),
  );
  const validIds = accountIds.filter((id) => ownedSet.has(id));
  if (!validIds.length) return [];

  const exp = await agmReq('POST', '/api/accounts/export', { accountIds: validIds }, 20000);
  const items: any[] = Array.isArray(exp) ? exp : Array.isArray(exp?.accounts) ? exp.accounts : [];
  const out: Array<{ name: string; data: Buffer }> = [];
  for (const item of items) {
    const email = String(item?.email || '').trim().toLowerCase();
    const rt = String(item?.refresh_token ?? item?.refreshToken ?? '').trim();
    if (!email || !rt) continue;
    const safeName = `antigravity-${email.replace(/[^A-Za-z0-9@._+-]/g, '_').slice(0, 120)}.json`;
    const payload = { type: 'antigravity', email, refresh_token: rt };
    out.push({ name: safeName, data: Buffer.from(JSON.stringify(payload, null, 2)) });
  }
  return out;
}

export type AccountModelItem = {
  id: string;
  name: string;
  type: string;
  remainingPct?: number | null;
  resetTime?: string | null;
  poolKey?: string | null;
  poolLabel?: string | null;
};

/** 获取指定凭证支持的模型列表，并附带单模型实时剩余百分比与所属共享桶信息（强制校验 owner_id 归属） */
export async function accountModels(userId: number, accountId: string): Promise<AccountModelItem[]> {
  assertAccountOwnedBy(userId, accountId);
  const snap = await fetchMasterSnapshot(1500);
  const entry = snap.byId.get(accountId);
  if (!entry) throw new HttpError(404, 'not_found');

  const rawQuota = entry.raw?.quota;
  const portalQ = rawQuota ? agmQuotaToPortalQuota(rawQuota) : null;
  const pools = poolView(portalQ);
  const poolByKey = new Map(pools.map((p) => [p.key, p]));
  const quotaByModel = new Map<string, { frac: number; pct: number; reset: string | null }>();
  if (Array.isArray(rawQuota?.models)) {
    for (const qm of rawQuota.models) {
      const id = String(qm?.name || '').trim();
      if (!id || /disabled/i.test(id) || qm?.disabled === true) continue;
      const pctNum = Number(qm?.percentage);
      if (!Number.isFinite(pctNum)) continue;
      const clamped = Math.max(0, Math.min(100, Math.round(pctNum)));
      const reset = qm?.reset_time || qm?.resetTime ? String(qm.reset_time ?? qm.resetTime) : null;
      quotaByModel.set(id.toLowerCase(), { frac: clamped / 100, pct: clamped, reset });
    }
  }

  const seen = new Map<string, AccountModelItem>();
  const enrich = (id: string, name: string, type: string): AccountModelItem => {
    const qm = quotaByModel.get(id.toLowerCase());
    const poolKey = matchModelToPoolKey(id, pools, qm ? { frac: qm.frac, reset: qm.reset } : undefined);
    const pool = poolKey ? poolByKey.get(poolKey) : undefined;
    const item: AccountModelItem = { id, name, type };
    if (qm) {
      item.remainingPct = qm.pct;
      item.resetTime = qm.reset;
    }
    if (pool) {
      item.poolKey = pool.key;
      item.poolLabel = pool.label;
    }
    return item;
  };

  // 优先放入该账号上游 quota.models 中实际拉到的模型（保证新模型排在前列且必带真实百分比）
  if (Array.isArray(rawQuota?.models)) {
    for (const qm of rawQuota.models) {
      const id = String(qm?.name || '').trim();
      if (!id || /disabled/i.test(id) || qm?.disabled === true || seen.has(id)) continue;
      seen.set(id, enrich(id, id, 'antigravity'));
    }
  }

  try {
    const mRes = await agmReq('GET', '/v1/models', undefined, 8000);
    const data: any[] = Array.isArray(mRes?.data) ? mRes.data : Array.isArray(mRes?.models) ? mRes.models : [];
    for (const m of data) {
      const id = String(m?.id || m?.name || '').replace(/^models\//, '').trim();
      if (!id) continue;
      const displayName = String(m?.display_name || m?.displayName || id);
      const mType = String(m?.owned_by || m?.type || 'antigravity');
      const prev = seen.get(id);
      if (prev) {
        if (displayName && displayName !== id) prev.name = displayName;
        prev.type = mType;
      } else {
        seen.set(id, enrich(id, displayName, mType));
      }
    }
  } catch {}

  return [...seen.values()];
}

// ============================================================================
// 单实例 AGM 出口代理池按 account_id 增量合并更新（带全局并发互斥锁）
// ============================================================================
let proxyConfigLock: Promise<void> = Promise.resolve();

function withProxyLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = proxyConfigLock.then(fn, fn);
  proxyConfigLock = next.then(() => {}, () => {});
  return next;
}

export type AccountProxyDelta = {
  accountId: string;
  proxy: { id: string; name: string; url: string } | null; // null 表示解绑（恢复本机直连）
};

/**
 * 在并发互斥锁内读取总 AGM 当前 gui_config.proxy.proxy_pool，
 * 仅针对 deltas 中指定的 account_id 执行增量绑定/解绑合并，绝不覆盖其他用户或站长手动配置的 account_bindings！
 */
export async function mergeAgmProxyBindings(deltas: AccountProxyDelta[]): Promise<void> {
  if (!deltas.length) return;
  return withProxyLock(async () => {
    const currentCfg = await agmReq('GET', '/api/config', undefined, 10000);
    if (!currentCfg || typeof currentCfg !== 'object') return;

    const prevProxyCfg = currentCfg.proxy && typeof currentCfg.proxy === 'object' ? currentCfg.proxy : {};
    const prevPool = prevProxyCfg.proxy_pool && typeof prevProxyCfg.proxy_pool === 'object' ? prevProxyCfg.proxy_pool : {};

    const bindings: Record<string, string> = {
      ...(prevPool.account_bindings && typeof prevPool.account_bindings === 'object' ? prevPool.account_bindings : {}),
    };
    const proxyMap = new Map<string, AgmProxyPoolEntry>();
    if (Array.isArray(prevPool.proxies)) {
      for (const p of prevPool.proxies) {
        if (p && typeof p === 'object' && typeof p.id === 'string' && p.id) {
          proxyMap.set(p.id, p as AgmProxyPoolEntry);
        }
      }
    }

    // 1. 按 account_id 增量写入或解绑本次变更的账号
    for (const d of deltas) {
      if (!d.accountId) continue;
      if (!d.proxy || !d.proxy.url) {
        delete bindings[d.accountId];
      } else {
        const entryId = d.proxy.id.startsWith('portal:') ? d.proxy.id : `portal:${d.proxy.id}`;
        bindings[d.accountId] = entryId;
        const prevEntry = proxyMap.get(entryId);
        proxyMap.set(entryId, {
          id: entryId,
          name: d.proxy.name,
          url: d.proxy.url,
          auth: null,
          enabled: true,
          priority: prevEntry?.priority ?? proxyMap.size + 1,
          tags: prevEntry?.tags ?? ['portal'],
          max_accounts: 0,
          health_check_url: null,
          last_check_time: prevEntry?.last_check_time ?? null,
          is_healthy: true,
          latency: prevEntry?.latency ?? null,
        });
      }
    }

    // 2. 清理不再被任何 account_bindings 引用的门户托管代理条目（portal:*），
    //    确保未绑代理的直连账号在 AGM 内部 select_proxy_from_pool 时无空闲池节点可抓，100% 保持本机直连；
    //    同时无损保留站长在 :8890 原生后台手动添加的非 portal:* 代理条目！
    const referencedProxyIds = new Set<string>(Object.values(bindings));
    const mergedProxies: AgmProxyPoolEntry[] = [];
    let prio = 1;
    for (const [id, entry] of proxyMap.entries()) {
      if (id.startsWith('portal:') && !referencedProxyIds.has(id)) continue;
      mergedProxies.push({ ...entry, priority: prio++ });
    }

    const hasActivePool = mergedProxies.length > 0 && Object.keys(bindings).length > 0;
    currentCfg.proxy = {
      ...prevProxyCfg,
      proxy_pool: {
        health_check_interval: 300,
        strategy: 'priority',
        ...prevPool,
        enabled: hasActivePool || (!mergedProxies.every((p) => p.id.startsWith('portal:')) && Boolean(prevPool.enabled)),
        auto_failover: false, // 严格固定绑定节点，禁止故障漂移串 IP
        proxies: mergedProxies,
        account_bindings: bindings,
      },
    };

    await agmReq('POST', '/api/config', { config: currentCfg }, 10000);
  });
}
