// 用户个人中心「闲置自动休眠」开关支持：小锅饭凭证闲置满 60 分钟自动在 AGM 槽位内暂停代理，请求到达时自动恢复启用
import { all, run, now } from './db.ts';
import * as agm from './agm.ts';

export const IDLE_MS = 60 * 60000;
const EVERY_MS = 5 * 60000;

export async function sweep() {
  const rows = all(`SELECT a.auth_id, a.owner_id, a.created_at,
      (SELECT MAX(ts) FROM usage x WHERE x.auth_id = a.auth_id) AS last_used
    FROM accounts a JOIN users u ON u.id = a.owner_id
    WHERE u.active = 1 AND u.auto_sleep = 1 AND a.backend = 'agm'
      AND a.sleep_at IS NULL AND a.auto_disabled_at IS NULL AND a.suspended = 0`);
  const cut = now() - IDLE_MS;
  const byOwner = new Map<number, typeof rows>();
  for (const r of rows) {
    if (Math.max(Number(r.last_used) || 0, Number(r.created_at) || 0) > cut) continue;
    const uid = Number(r.owner_id);
    byOwner.set(uid, [...(byOwner.get(uid) || []), r]);
  }

  for (const [uid, list] of byOwner) {
    try {
      const creds = await agm.listUserAccounts(uid, { wake: false });
      for (const r of list) {
        const aid = String(r.auth_id);
        const cred = creds.byId.get(aid);
        if (!cred || cred.disabled) continue;
        await agm.setAccountEnabled(uid, aid, false, 'auto_sleep');
        run('UPDATE accounts SET sleep_at = ? WHERE auth_id = ? AND owner_id = ?', now(), aid, uid);
      }
    } catch (e) {
      console.error('[autosleep] 休眠处理失败:', uid, (e as Error).message);
    }
  }
}

/** 唤醒指定用户因闲置自动休眠的所有小锅饭凭证，返回唤醒数量 */
export async function wakeFor(userId: number): Promise<number> {
  const rows = all("SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm' AND sleep_at IS NOT NULL", userId);
  let n = 0;
  for (const r of rows) {
    const aid = String(r.auth_id);
    try {
      await agm.setAccountEnabled(userId, aid, true);
      run('UPDATE accounts SET sleep_at = NULL WHERE auth_id = ? AND owner_id = ?', aid, userId);
      n++;
    } catch (e) {
      console.error('[autosleep] 唤醒失败:', aid, (e as Error).message);
    }
  }
  return n;
}

export function startAutoSleep(): void {
  const tick = () => sweep().catch((e) => console.error('[autosleep] 巡检失败:', (e as Error).message));
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 90000).unref();
}
