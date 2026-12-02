// 已认罪（403 申诉蹲审中）凭证的阶梯低频探狱调度器与单号手动探狱接口：
// - 认罪后前 12 小时冷静装死不探测
// - 12 小时 ~ 7 天：每 6 小时探 1 次（高概率解封期）
// - 7 天 ~ 30 天：每 24 小时探 1 次
// - 30 天以上：每 72 小时探 1 次
// 叠加按 auth_id 哈希的 0~45 分钟稳定错峰抖动，且批量探狱逐号串行慢速间隔，杜绝扎堆撞墙。
import { createHash } from 'node:crypto';
import { all, one, run, now, type Row } from './db.ts';
import * as agm from './agm.ts';
import { HttpError, sleep } from './util.ts';

export const APPEAL_COOL_MS = 12 * 3600e3;        // 认罪后 12 小时内完全静默
export const APPEAL_TIER1_AGE_MS = 7 * 86400e3;   // 7 天内每 6 小时探一次
export const APPEAL_TIER1_GAP_MS = 6 * 3600e3;
export const APPEAL_TIER2_AGE_MS = 30 * 86400e3;  // 7~30 天每 24 小时探一次
export const APPEAL_TIER2_GAP_MS = 24 * 3600e3;
export const APPEAL_TIER3_GAP_MS = 72 * 3600e3;   // 超过 30 天每 72 小时探一次
export const APPEAL_JITTER_MAX_MS = 45 * 60e3;    // 单号 0~45 分钟稳定错峰偏移
export const MANUAL_PROBE_COOLDOWN_MS = 60 * 1000; // 手动点「探一下」冷却 60 秒
const SWEEP_TICK_MS = 15 * 60e3;                  // 每 15 分钟检查本地数据库有没有到期账号

/** 根据已蹲审时长返回自动探狱间隔；处于前 12 小时冷静期返回 null */
export function appealProbeIntervalMs(appealedAt: number, refNow = Date.now()): number | null {
  if (!Number.isFinite(appealedAt) || appealedAt <= 0) return null;
  const age = Math.max(0, refNow - appealedAt);
  if (age < APPEAL_COOL_MS) return null;
  if (age < APPEAL_TIER1_AGE_MS) return APPEAL_TIER1_GAP_MS;
  if (age < APPEAL_TIER2_AGE_MS) return APPEAL_TIER2_GAP_MS;
  return APPEAL_TIER3_GAP_MS;
}

/** 为每个账号生成 0 ~ APPEAL_JITTER_MAX_MS 之间的确定性错峰偏移，防止批量认罪号同时齐射 */
export function appealJitterMs(authId: string): number {
  if (!authId) return 0;
  const digest = createHash('sha256').update(String(authId)).digest();
  const n = digest.readUInt32BE(0);
  return n % (APPEAL_JITTER_MAX_MS + 1);
}

/** 计算指定蹲审号的下一次自动探狱时间戳（毫秒）；非蹲审态返回 null */
export function nextAppealProbeAt(
  row: { auth_id?: unknown; appealed_at?: unknown; appeal_checked_at?: unknown; appeal_released_at?: unknown },
  refNow = Date.now(),
): number | null {
  const appealedAt = Number(row?.appealed_at || 0);
  if (!appealedAt || row?.appeal_released_at != null) return null;
  const jitter = appealJitterMs(String(row.auth_id || ''));
  const checkedAt = Number(row?.appeal_checked_at || 0);
  const firstEligible = appealedAt + APPEAL_COOL_MS + jitter;
  if (!checkedAt || checkedAt < appealedAt) {
    return firstEligible;
  }
  const gap = appealProbeIntervalMs(appealedAt, Math.max(refNow, checkedAt)) ?? APPEAL_TIER1_GAP_MS;
  return Math.max(firstEligible, checkedAt + gap);
}

/** 判断指定认罪号当前是否到达自动探狱时间 */
export function isAppealDueForProbe(
  row: { auth_id?: unknown; appealed_at?: unknown; appeal_checked_at?: unknown; appeal_released_at?: unknown; suspended?: unknown },
  refNow = Date.now(),
): boolean {
  if (row?.suspended) return false;
  const nextAt = nextAppealProbeAt(row, refNow);
  return nextAt != null && refNow >= nextAt;
}

export type AppealProbeResult = {
  status: 'released' | 'still_banned' | 'error';
  message: string;
  checkedAt: number;
  releasedAt: number | null;
  nextProbeAt: number | null;
};

const manualProbeLastAt = new Map<string, number>();

/** 单测或重置场景清空手动探狱冷却缓存 */
export function resetManualProbeCooldowns() {
  manualProbeLastAt.clear();
}

const FORBIDDEN_MARK_RE = /\b403\b|forbidden|tos_violation|violation of terms|terms of service|verify your account|validation_required|account.{0,20}(banned|disabled|suspended)/i;

/** 将用户自行申诉过的 403 账号手动加入「已认罪」蹲审池：自动关号、记录 appealed_at、纳入阶梯低频探狱与解封报喜 */
export async function markAccountAppealed(
  userId: number,
  accountId: string,
  opts: { isForbidden?: boolean } = {},
): Promise<{ appealedAt: number; alreadyMarked: boolean }> {
  const row = one(
    "SELECT auth_id, appealed_at, appeal_released_at, quota_err, auto_disabled_reason, action_url FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
    accountId, userId,
  );
  if (!row) throw new HttpError(404, 'not_found', '未找到该个人凭证');

  const creds = await agm.listUserAccounts(userId, { wake: true });
  const cred = creds.byId.get(accountId);
  if (!cred) throw new HttpError(404, 'not_found', '未找到该个人凭证');

  // 已处于认罪蹲审中且已停用：幂等返回，绝不重置已有蹲审计时
  if (row.appealed_at != null && row.appeal_released_at == null && cred.disabled) {
    return { appealedAt: Number(row.appealed_at), alreadyMarked: true };
  }

  const forbidden = Boolean(
    opts.isForbidden ||
    cred.banned ||
    cred.validationBlocked ||
    row.action_url ||
    FORBIDDEN_MARK_RE.test(
      `${String(row.quota_err || '')} ${String(row.auto_disabled_reason || '')} ${String(cred.statusMessage || '')}`,
    ),
  );
  if (!forbidden) {
    throw new HttpError(400, 'not_forbidden', '该凭证当前未处于 403 受限状态，无需标记已认罪');
  }

  if (!cred.disabled) {
    await agm.setAccountEnabled(userId, accountId, false, '已认罪😭，等待解封');
  }
  const appealedAt = now();
  run(
    `UPDATE accounts
     SET appealed_at = ?, appeal_checked_at = NULL, appeal_released_at = NULL,
         appeal_notified_at = NULL, appeal_check_err = NULL,
         auto_disabled_at = NULL, auto_disabled_reason = NULL, sleep_at = NULL
     WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'`,
    appealedAt, accountId, userId,
  );
  return { appealedAt, alreadyMarked: false };
}

/** 对单个已认罪凭证发起实时探狱（支持自动低频调度与手动点击「探一下」） */
export async function probeAppealedAccount(
  userId: number,
  accountId: string,
  opts: { manual?: boolean; timeoutMs?: number; deferReleaseNotify?: boolean } = {},
): Promise<AppealProbeResult> {
  const row = one(
    "SELECT auth_id, appealed_at, appeal_checked_at, appeal_released_at, appeal_check_err FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
    accountId, userId,
  );
  if (!row) throw new HttpError(404, 'not_found', '未找到该个人凭证');
  if (row.appeal_released_at != null) {
    return {
      status: 'released',
      message: '该号已确认解封放出，已保持关闭，随时可点击启用回池',
      checkedAt: Number(row.appeal_checked_at || row.appeal_released_at),
      releasedAt: Number(row.appeal_released_at),
      nextProbeAt: null,
    };
  }
  if (row.appealed_at == null) {
    throw new HttpError(400, 'not_appealing', '该凭证当前未处于已认罪蹲审状态');
  }

  if (opts.manual) {
    const cdKey = `${userId}:${accountId}`;
    const last = manualProbeLastAt.get(cdKey) || 0;
    const elapsed = Date.now() - last;
    if (elapsed < MANUAL_PROBE_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((MANUAL_PROBE_COOLDOWN_MS - elapsed) / 1000));
      throw new HttpError(429, 'too_soon', `刚刚探过一次，请 ${waitSec} 秒后再试（避免频繁撞风控）`);
    }
    manualProbeLastAt.set(cdKey, Date.now());
  }

  try {
    await agm.refreshSingleAccountQuota(userId, accountId, opts.timeoutMs ?? 45000, {
      deferReleaseNotify: opts.deferReleaseNotify,
    });
  } catch (e) {
    const afterErr = one(
      "SELECT auth_id, appealed_at, appeal_checked_at, appeal_released_at, appeal_check_err FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
      accountId, userId,
    );
    const errMsg = String(afterErr?.appeal_check_err || (e as Error)?.message || '探测请求失败').slice(0, 160);
    return {
      status: 'error',
      message: `本次探狱未连通上游（${errMsg}），已维持认罪蹲审状态`,
      checkedAt: Number(afterErr?.appeal_checked_at || now()),
      releasedAt: null,
      nextProbeAt: afterErr ? nextAppealProbeAt(afterErr) : null,
    };
  }

  const fresh = one(
    "SELECT auth_id, appealed_at, appeal_checked_at, appeal_released_at, appeal_check_err, quota_err FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'",
    accountId, userId,
  );
  if (fresh?.appeal_released_at != null) {
    return {
      status: 'released',
      message: '🎉 好消息！该号已解封放出，已按设置保持关闭，点击启用即可回池',
      checkedAt: Number(fresh.appeal_checked_at || fresh.appeal_released_at),
      releasedAt: Number(fresh.appeal_released_at),
      nextProbeAt: null,
    };
  }
  const checkErr = String(fresh?.appeal_check_err || '').trim();
  if (checkErr) {
    return {
      status: 'error',
      message: checkErr,
      checkedAt: Number(fresh?.appeal_checked_at || now()),
      releasedAt: null,
      nextProbeAt: fresh ? nextAppealProbeAt(fresh) : null,
    };
  }
  return {
    status: 'still_banned',
    message: '😭 还在关禁闭（上游仍返回 403），已记录本次探狱时间，后续会继续低频观察',
    checkedAt: Number(fresh?.appeal_checked_at || now()),
    releasedAt: null,
    nextProbeAt: fresh ? nextAppealProbeAt(fresh) : null,
  };
}

let sweeping = false;

/** 后台阶梯低频探狱巡检：筛选到期认罪号逐个错峰探测，本轮结束后合并发送解封报喜 */
export async function runAppealProbeSweep(opts: { nowMs?: number; gapMs?: number; timeoutMs?: number } = {}): Promise<{ checked: number; released: number }> {
  if (sweeping) return { checked: 0, released: 0 };
  sweeping = true;
  let checked = 0;
  let released = 0;
  try {
    const refNow = opts.nowMs ?? now();
    const rows = all(
      `SELECT a.auth_id, a.owner_id, a.appealed_at, a.appeal_checked_at, a.appeal_released_at, a.suspended
       FROM accounts a JOIN users u ON u.id = a.owner_id
       WHERE u.active = 1 AND a.backend = 'agm' AND COALESCE(a.suspended, 0) = 0
         AND a.appealed_at IS NOT NULL AND a.appeal_released_at IS NULL
       ORDER BY COALESCE(a.appeal_checked_at, 0) ASC, a.appealed_at ASC`,
    ) as Row[];

    const due = rows.filter((r) => isAppealDueForProbe(r, refNow));
    for (let i = 0; i < due.length; i++) {
      const r = due[i];
      const uid = Number(r.owner_id);
      const aid = String(r.auth_id);
      try {
        const res = await probeAppealedAccount(uid, aid, {
          manual: false,
          timeoutMs: opts.timeoutMs ?? 45000,
          deferReleaseNotify: true,
        });
        checked++;
        if (res.status === 'released') released++;
      } catch (e) {
        console.error('[appealprobe] 探狱异常:', aid.slice(0, 8), (e as Error)?.message || e);
      }
      if (i < due.length - 1) {
        const gap = opts.gapMs !== undefined ? opts.gapMs : 4000 + Math.floor(Math.random() * 4000);
        if (gap > 0) await sleep(gap);
      }
    }

    if (released > 0) {
      const bot = await import('./bot.ts');
      await bot.notifyAppealReleases().catch((e) => console.error('[appealprobe] 报喜发送失败:', (e as Error)?.message || e));
    }
    return { checked, released };
  } finally {
    sweeping = false;
  }
}

/** 启动后台阶梯低频探狱定时器 */
export function startAppealProber(): void {
  const tick = () => runAppealProbeSweep().catch((e) => console.error('[appealprobe] 巡检失败:', (e as Error)?.message || e));
  setInterval(tick, SWEEP_TICK_MS).unref();
  setTimeout(tick, 2 * 60e3).unref();
}
