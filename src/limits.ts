// 日期零点与订阅等级判定工具函数
import { storedQuota } from './quota.ts';

/** 判断凭证是否为付费订阅（Pro / Ultra） */
export const isPaid = (row: any) => /pro|ultra/i.test(String(storedQuota(row)?.tier || ''));

export function dayStart(t = Date.now()): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function secondsToMidnight(): number {
  return Math.max(1, Math.ceil((dayStart() + 86400e3 - Date.now()) / 1000));
}
