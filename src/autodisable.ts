// 403 / 401 异常账号状态判定与自动停用辅助模块（基于 AGM 原生风控标记与错误文本）
import { all, one, run, now, type Row } from './db.ts';
import * as agm from './agm.ts';
import { clearAction } from './accaction.ts';

const QUOTA_ERR_FRESH_MS = 20 * 60000;

const NOT_403 = /"code"\s*:\s*(429|401)\b|RESOURCE_EXHAUSTED|UNAUTHENTICATED|invalid_grant/i;
const STRONG_403 = /"code"\s*:\s*403\b|PERMISSION_DENIED|verify your account|VALIDATION_REQUIRED/i;
const LOOSE_NOT = /\b(429|401)\b|quota|rate.?limit|cool.?down|too many requests|unauthori[sz]ed|expired/i;
const LOOSE_403 = /\b403\b|forbidden|\b(account|user|project)\b.{0,40}\b(disabled|suspended)\b|has been (disabled|suspended)|\bsuspended\b/i;

function match403(s: string): string | null {
  if (!s || NOT_403.test(s)) return null;
  if (!STRONG_403.test(s) && (LOOSE_NOT.test(s) || !LOOSE_403.test(s))) return null;
  const m = /"message"\s*:\s*"([^"]{1,160})"/.exec(s);
  return ('403 ' + (m ? m[1] : s.replace(/\s+/g, ' ').trim())).slice(0, 160);
}

const NOT_401 = /"code"\s*:\s*(429|403)\b|RESOURCE_EXHAUSTED|PERMISSION_DENIED/i;
const IS_401 = /"code"\s*:\s*401\b|UNAUTHENTICATED|invalid_grant|invalid_token|\b401\b|unauthori[sz]ed|token.{0,20}revoked|refresh.{0,20}fail/i;
function match401(s: string): string | null {
  if (!s || NOT_401.test(s) || !IS_401.test(s)) return null;
  return /invalid_grant|refresh.{0,20}fail|revoked/i.test(s) ? '401 授权已失效，需要重新登录' : '401 登录失效';
}

function quota401(err: string): string | null {
  const m = /^(?:fetchAvailableModels\s+)?401[:\s]+([\s\S]*)/i.exec(err);
  return m ? match401('401 ' + m[1]) || '401 登录失效' : null;
}

/** 识别账号是否处于 403 / 401 异常状态（排除普通 429 配额限流） */
export function forbiddenReason(row: Row, cred: agm.Cred): string | null {
  if (cred.banned || cred.validationBlocked || cred.status === 'error' || cred.unavailable) {
    const r = match403(cred.statusMessage) || match401(cred.statusMessage);
    if (r) return r;
    if (cred.validationBlocked) return '403 需要验证账号';
    if (cred.banned) return '403 账号受限或被封禁';
  }
  if (row.quota_err && (!row.quota_at || Number(row.quota_at) > now() - QUOTA_ERR_FRESH_MS)) {
    return match403(String(row.quota_err)) || quota401(String(row.quota_err));
  }
  return null;
}

/** 将检测到持续 403 的凭证在所属用户的 AGM 槽位中标记自动停用 */
export async function disableForbidden(cred: agm.Cred, reason: string): Promise<void> {
  const row = one('SELECT owner_id, auto_disabled_at FROM accounts WHERE auth_id = ?', cred.id);
  if (!row || !row.owner_id || row.auto_disabled_at != null || cred.disabled) return;
  await agm.setAccountEnabled(Number(row.owner_id), cred.id, false, reason);
  run('UPDATE accounts SET auto_disabled_at = ?, auto_disabled_reason = ? WHERE auth_id = ?', now(), reason, cred.id);
}

let running = false;
export async function sweep(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const creds = await agm.listAllOwnedAccounts(true);
    const rows = all("SELECT * FROM accounts WHERE owner_id IS NOT NULL AND backend = 'agm' AND suspended = 0");
    for (const row of rows) {
      const cred = creds.byId.get(String(row.auth_id));
      if (!cred) continue;
      if (row.auto_disabled_at == null) {
        if (cred.disabled) continue;
        const reason = forbiddenReason(row, cred);
        if (!reason) continue;
        await agm.setAccountEnabled(Number(row.owner_id), cred.id, false, reason);
        run('UPDATE accounts SET auto_disabled_at = ?, auto_disabled_reason = ? WHERE auth_id = ?', now(), reason, cred.id);
      } else if (!cred.disabled) {
        // 用户或管理员已手动重新开启该账号，清理自动停用标记
        run('UPDATE accounts SET auto_disabled_at = NULL, auto_disabled_reason = NULL WHERE auth_id = ?', cred.id);
        clearAction(cred.id);
      }
    }
  } finally {
    running = false;
  }
}

export function startAutoDisable(): void {
  const tick = () => sweep().catch((e) => console.error('[autodisable] 巡检失败:', (e as Error).message));
  setInterval(tick, 5 * 60000).unref();
  setTimeout(tick, 60000).unref();
}
