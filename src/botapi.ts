// 机器人独立站外 API（绝不接入站内共享/个人号池）
import { getSetting } from './db.ts';
import { HttpError, unseal } from './util.ts';
import { searchWeb } from './botsearch.ts';

export async function botWebSearch(query: string): Promise<string> {
  const { url } = botAPISettings(), key = unseal(getSetting('bot_api_key'));
  if (!url || !key) return '尚未配置机器人独立 API，无法联网搜索。';
  return searchWeb(url, key, query);
}

export function botAPISettings() {
  return { url: getSetting('bot_api_url') || '', keySet: !!getSetting('bot_api_key'), model: getSetting('bot_api_model') || '' };
}

/** 规范化机器人独立 API 根地址（自动补全 /v1，并剥离误填的 /chat/completions 或 /models 后缀） */
export function normalizeBotURL(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('API 地址无效');
  const u = new URL(value.trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw new Error('API 地址只支持 HTTP / HTTPS，不能包含密码或查询参数');
  }
  let path = u.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|models)$/, '');
  if (!path) path = '/v1';
  return u.origin + path;
}

/** 从站外 API 上游 GET /models 响应体中提取并去重排序模型 ID */
function extractModelIds(payload: unknown): string[] {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? (Array.isArray((payload as { data?: unknown }).data)
        ? (payload as { data: unknown[] }).data
        : Array.isArray((payload as { models?: unknown }).models)
          ? (payload as { models: unknown[] }).models
          : [])
      : [];
  const out = new Set<string>();
  for (const item of rawList) {
    let id = '';
    if (typeof item === 'string') {
      id = item.trim();
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec.id === 'string' && rec.id.trim()) id = rec.id.trim();
      else if (typeof rec.name === 'string' && rec.name.trim()) id = rec.name.trim().replace(/^models\//, '');
    }
    if (id && /^[\w.:\/+-]{1,160}$/.test(id)) out.add(id);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

/** 从非 2xx 响应体中提取简短错误摘要 */
function shortErrorMessage(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const j = JSON.parse(trimmed) as { error?: { message?: unknown } | string; message?: unknown };
    const m = typeof j?.error === 'string' ? j.error : j?.error?.message ?? j?.message;
    if (typeof m === 'string' && m.trim()) return m.trim().replace(/\s+/g, ' ').slice(0, 140);
  } catch {}
  return trimmed.replace(/\s+/g, ' ').slice(0, 140);
}

/** 拉取站外 API 的可用模型列表（支持传入未保存的地址/密钥，留空自动复用已保存配置） */
export async function fetchBotAPIModels(opts?: { url?: unknown; key?: unknown }): Promise<string[]> {
  const saved = botAPISettings();
  const rawUrl = typeof opts?.url === 'string' && opts.url.trim() ? opts.url.trim() : saved.url;
  if (!rawUrl) throw new HttpError(400, 'bot_api_url_missing', '请先填写 API 地址');

  let url: string;
  try {
    url = normalizeBotURL(rawUrl);
  } catch {
    throw new HttpError(400, 'bot_api_url_invalid', '请填写有效的 API 地址，例如 https://example.com/v1');
  }

  let key = '';
  if (opts?.key !== undefined && opts.key !== '') {
    if (typeof opts.key !== 'string' || !opts.key.trim() || opts.key.length > 8192 || /[\r\n]/.test(opts.key)) {
      throw new HttpError(400, 'bot_api_key_invalid', 'API 密钥无效');
    }
    key = opts.key.trim();
  } else {
    key = unseal(getSetting('bot_api_key')) || '';
  }
  if (!key) throw new HttpError(400, 'bot_api_key_missing', '请先填写 API 密钥');

  let r: Response;
  try {
    r = await fetch(url + '/models', {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new HttpError(502, 'bot_api_unreachable', `无法连接站外 API：${msg.slice(0, 120)}`);
  }

  const text = await r.text();
  if (!r.ok) {
    const detail = shortErrorMessage(text);
    throw new HttpError(502, 'bot_api_http_error', `拉取模型失败（HTTP ${r.status}）${detail ? '：' + detail : ''}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HttpError(502, 'bot_api_bad_json', '站外 API 返回的不是有效 JSON');
  }

  const models = extractModelIds(json);
  if (!models.length) throw new HttpError(502, 'bot_api_no_models', '站外 API 未返回任何可用模型');
  return models;
}

export async function botAPIPost(body: string): Promise<{ status: number; trace: undefined; body: string }> {
  const { url } = botAPISettings(), key = unseal(getSetting('bot_api_key'));
  if (!url || !key) throw new Error('upstream');
  const r = await fetch(url + '/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + key },
    body, redirect: 'error', signal: AbortSignal.timeout(90000),
  });
  return { status: r.status, trace: undefined, body: await r.text() };
}
