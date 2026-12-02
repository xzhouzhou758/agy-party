// 在账号记录（accounts.action_*）上保存上游 403 返回的验证/申诉链接，并在账号恢复可用后自动清除，防止陈旧链接残留
import { run, now } from './db.ts';
import { extractAction, safeGoogleURL, type Action } from './accerr.ts';

/** 提取并保存上游错误响应体中的 Google 验证或申诉链接 */
export function noteAction(authId: string, body: string | null | undefined): Action | null {
  const a = extractAction(body);
  if (a) run('UPDATE accounts SET action_url = ?, action_kind = ?, action_at = ? WHERE auth_id = ?', a.url, a.kind, now(), authId);
  return a;
}

/** 清除账号已保存的验证/申诉链接 */
export function clearAction(authId: string): void {
  run('UPDATE accounts SET action_url = NULL, action_kind = NULL, action_at = NULL WHERE auth_id = ? AND action_url IS NOT NULL', authId);
}

/** 读取数据库账号行上的有效安全验证/申诉动作信息 */
export function actionOf(row: { action_url?: unknown; action_kind?: unknown } | null | undefined): Action | null {
  const url = row?.action_url ? safeGoogleURL(String(row.action_url)) : null;
  return url ? { kind: row!.action_kind === 'appeal' ? 'appeal' : 'verify', url } : null;
}
