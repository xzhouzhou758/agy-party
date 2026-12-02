// 网关错误方言格式化器（OpenAI / Anthropic / Gemini JSON 及已提交 SSE 流式错误帧）与中文原因解释
import type { ServerResponse } from 'node:http';
import { all } from './db.ts';
import { modelGroup } from './util.ts';
import { storedQuota } from './quota.ts';
import type { Creds } from './agm.ts';

export type Why = {
  status: number;
  result: 'no_account' | 'quota' | 'rate_limited' | 'no_model' | 'input_limit';
  message: string;
  retryAfter?: number;
};

/** 将秒数格式化为中文可读时长，如「2 小时 15 分」 */
export function humanWait(sec: number): string {
  const m = Math.max(1, Math.ceil(sec / 60));
  if (m < 60) return `${m} 分钟`;
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d} 天${h ? ` ${h} 小时` : ''}`;
  return `${h} 小时${mm ? ` ${mm} 分` : ''}`;
}
const after = (sec: number | undefined) => (sec && sec > 0 ? `，约 ${humanWait(sec)}后恢复` : '');

export function groupLabel(model: string): string {
  const g = modelGroup(model);
  return g === 'cl' ? 'Claude' : g === 'gp' ? 'Gemini Pro' : g === 'gf' ? 'Gemini Flash' : '';
}

/** 计算指定账号在目标模型族上的配额恢复剩余秒数（未耗尽返回 0） */
export function exhaustedFor(row: any, model: string): number {
  const q = storedQuota(row);
  if (!q) return 0;
  const g = modelGroup(model);
  const winKey = g === 'cl' ? 'claude' : g ? 'gemini' : null;
  let until = 0;
  const consider = (frac: number, reset: string | null) => {
    if (frac > 0.0001) return;
    const t = reset ? Date.parse(reset) : NaN;
    const s = Number.isFinite(t) ? Math.ceil((t - Date.now()) / 1000) : 0;
    until = Math.max(until, s > 0 ? s : 1);
  };
  for (const w of q.windows || []) {
    if (winKey && w.key === winKey && !/argon/i.test(w.label || '')) {
      for (const b of w.buckets) consider(b.frac, b.reset);
    }
  }
  for (const [gg, frac, reset] of q.groups || []) {
    if (g && gg === g) consider(frac, reset);
  }
  return until;
}

/** 诊断用户个人凭证不可用的中文原因 */
export function explainPrivateUnavailable(userId: number, model: string, creds: Creds | null): Why {
  const list = creds ? creds.list : [];
  if (!list.length) {
    return {
      status: 503,
      result: 'no_account',
      message: '你还没有添加个人凭证：小锅饭 Key 只调用你自己的账号，请先在「我的凭证」页面添加',
    };
  }
  const enabled = list.filter((c) => !c.disabled);
  if (!enabled.length) {
    return { status: 503, result: 'no_account', message: '你的个人凭证均已停用，请先在「我的凭证」启用后再试' };
  }

  const dbRows = new Map(all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm'", userId).map((r) => [String(r.auth_id), r]));
  const label = groupLabel(model);
  const ex = enabled.map((c) => exhaustedFor(dbRows.get(c.id) || { quota_json: c.quota ? JSON.stringify(c.quota) : null }, model));
  if (ex.every((s) => s > 0)) {
    const s = Math.min(...ex);
    return { status: 429, result: 'quota', message: `你的账号${label ? ' ' + label + ' ' : ''}额度已用完${after(s)}`, retryAfter: s };
  }

  const nowMs = Date.now();
  const cool = enabled.map((c) => {
    const t = c.nextRetryAfter ? Date.parse(c.nextRetryAfter) : NaN;
    if (Number.isFinite(t) && t > nowMs) return Math.ceil((t - nowMs) / 1000);
    return c.unavailable ? 60 : 0;
  });
  const usable = enabled.filter((_, i) => !(ex[i] > 0) && !(cool[i] > 0));
  if (!usable.length) {
    const waits = cool.filter((s) => s > 0).concat(ex.filter((s) => s > 0));
    const s = waits.length ? Math.min(...waits) : undefined;
    return { status: 429, result: 'quota', message: `你的账号${label ? ' ' + label + ' ' : ''}暂时被上游限流，正在冷却${after(s)}`, retryAfter: s };
  }
  return { status: 503, result: 'no_account', message: '你的账号暂时都不可用，请稍后重试', retryAfter: 30 };
}

// ---------- 三大协议方言错误体与流式 SSE 终止错误帧 ----------
export type Dialect = 'openai' | 'anthropic' | 'gemini';

export function dialectOf(path: string): Dialect {
  if (/^\/v1\/messages(\/|$)/.test(path)) return 'anthropic';
  if (/^\/(v1beta|v1alpha|v1internal)\//.test(path) || /:(stream)?generateContent|:countTokens/i.test(path)) return 'gemini';
  return 'openai';
}

const ANTH: Record<number, string> = {
  400: 'invalid_request_error',
  401: 'authentication_error',
  403: 'permission_error',
  404: 'not_found_error',
  413: 'request_too_large',
  429: 'rate_limit_error',
  502: 'api_error',
  503: 'overloaded_error',
  504: 'api_error',
};

const GSTAT: Record<number, string> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  413: 'INVALID_ARGUMENT',
  429: 'RESOURCE_EXHAUSTED',
  502: 'UNAVAILABLE',
  503: 'UNAVAILABLE',
  504: 'DEADLINE_EXCEEDED',
};

export function errorBody(path: string, status: number, code: string, message: string): string {
  switch (dialectOf(path)) {
    case 'anthropic':
      return JSON.stringify({ type: 'error', error: { type: ANTH[status] || (status >= 500 ? 'api_error' : 'invalid_request_error'), message } });
    case 'gemini':
      return JSON.stringify({ error: { code: status, message, status: GSTAT[status] || (status >= 500 ? 'INTERNAL' : 'FAILED_PRECONDITION') } });
    default:
      return JSON.stringify({ error: { message, type: code, code } });
  }
}

/**
 * 当流式请求已超过 15 秒提前提交 HTTP 200 text/event-stream 后，上游才返回非 200 错误时，
 * 按 OpenAI / Claude / Gemini 协议方言构造标准 SSE 错误事件帧写入流中并关闭连接。
 */
export function sseErrorFrame(path: string, status: number, code: string, message: string): string {
  switch (dialectOf(path)) {
    case 'anthropic': {
      const payload = JSON.stringify({
        type: 'error',
        error: { type: ANTH[status] || (status >= 500 ? 'api_error' : 'invalid_request_error'), message },
      });
      return `event: error\ndata: ${payload}\n\n`;
    }
    case 'gemini': {
      const payload = JSON.stringify({
        error: { code: status, message, status: GSTAT[status] || (status >= 500 ? 'INTERNAL' : 'FAILED_PRECONDITION') },
      });
      return `data: ${payload}\n\n`;
    }
    default: {
      const payload = JSON.stringify({
        error: { message, type: code, code: status },
      });
      return `data: ${payload}\n\ndata: [DONE]\n\n`;
    }
  }
}

export function sendGatewayError(res: ServerResponse, path: string, status: number, code: string, message: string, retryAfter?: number) {
  if (res.headersSent) return res.destroy();
  const body = errorBody(path, status, code, message);
  const h: Record<string, string | number> = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
  if (retryAfter && retryAfter > 0) h['Retry-After'] = String(Math.ceil(retryAfter));
  res.writeHead(status, h);
  res.end(body);
}

/** 流量日志列表展示用的简短中文状态说明 */
export function reasonText(r: { result: string; status: number; reason?: string | null; upstream_status?: number | null }): string {
  if (r.reason) return r.reason;
  const up = r.upstream_status && r.upstream_status !== r.status ? `，上游 ${r.upstream_status}` : '';
  switch (r.result) {
    case 'ok': return r.upstream_status ? `成功（重试前上游 ${r.upstream_status}）` : '成功';
    case 'quota': return `额度不足或被限流（${r.status}${up}）`;
    case 'no_account': return '没有可用账号';
    case 'no_model': return '没有支持该模型的账号';
    case 'rate_limited': return '触发限速';
    case 'blocked': return '请求已拦截';
    case 'client': return r.status === 499 ? '客户端断开' : `请求被拒（${r.status}${up}）`;
    case 'upstream': return `上游错误（${r.status}${up}）`;
    default: return String(r.result || r.status);
  }
}
