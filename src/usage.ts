// 用量与告警历史记录定期清理（网关通过 usageSniffer + x-account-email 实时写入 portal.db usage 表）
import { config } from './config.ts';
import { run, now } from './db.ts';

export function pruneUsage() {
  run('DELETE FROM usage WHERE ts < ?', now() - config.usageRetentionDays * 86400000);
  run('DELETE FROM alarms WHERE ts < ?', now() - 90 * 86400000);
}
