// 管理员外站 API 号池（「嫖一点」公共共享池）：加密保存外站上游、拉取/过滤模型与多上游轮询选路
import { all, one, run, now } from './db.ts';
import { HttpError, seal, unseal } from './util.ts';

export type ExternalUpstreamView = {
  id: number;
  name: string;
  baseUrl: string;
  keySet: boolean;
  keyTail: string;
  enabled: boolean;
  modelsAllow: string[];
  createdAt: number;
  updatedAt: number;
};

export type ExternalRuntimeUpstream = {
  id: number;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelsAllow: string[];
  ownerId: number | null;
};

const MODEL_RE = /^[\w.:\/+-]{1,160}$/;

/** 规范化外站 API 根地址（自动补 /v1，并剥离常见端点后缀） */
export function normalizeExternalURL(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) {
    throw new HttpError(400, 'ext_url_invalid', '请填写有效的 API 地址，例如 https://example.com/v1');
  }
  let u: URL;
  try {
    u = new URL(value.trim());
  } catch {
    throw new HttpError(400, 'ext_url_invalid', '请填写有效的 API 地址，例如 https://example.com/v1');
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw new HttpError(400, 'ext_url_invalid', 'API 地址仅支持 HTTP / HTTPS，且不能包含密码或查询参数');
  }
  let path = u.pathname
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|completions|responses|messages|models)$/, '');
  if (!path) path = '/v1';
  return u.origin + path;
}

/** 校验并清洗 API 密钥 */
function normalizeExternalKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192 || /[\r\n]/.test(value)) {
    throw new HttpError(400, 'ext_key_invalid', 'API 密钥无效');
  }
  return value.trim();
}

/** 校验并清洗可选的模型白名单（空数组表示开放该外站全部模型） */
function normalizeModelsAllow(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,]+/)
      : null;
  if (!raw) throw new HttpError(400, 'ext_models_invalid', '允许模型列表格式无效');
  const set = new Set<string>();
  for (const item of raw) {
    const m = String(item || '').trim();
    if (m && MODEL_RE.test(m)) set.add(m);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function parseModelsAllow(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(String(raw));
    if (!Array.isArray(arr)) return [];
    return arr.map((x) => String(x || '').trim()).filter((x) => MODEL_RE.test(x));
  } catch {
    return [];
  }
}

function keyTailOf(enc: unknown): string {
  const plain = unseal(typeof enc === 'string' ? enc : null) || '';
  if (!plain) return '';
  return plain.length <= 4 ? plain : plain.slice(-4);
}

function toView(r: Record<string, any>): ExternalUpstreamView {
  return {
    id: Number(r.id),
    name: String(r.name || ''),
    baseUrl: String(r.base_url || ''),
    keySet: !!r.key_enc,
    keyTail: keyTailOf(r.key_enc),
    enabled: Number(r.enabled) !== 0,
    modelsAllow: parseModelsAllow(r.models_allow),
    createdAt: Number(r.created_at || 0),
    updatedAt: Number(r.updated_at || 0),
  };
}

/** 当前是否至少存在 1 条已启用的外站 API（决定「嫖一点」号池是否对外开放） */
export function externalPoolOn(): boolean {
  return !!one('SELECT 1 FROM external_upstreams WHERE enabled = 1 LIMIT 1');
}

/** 管理员查看全部已保存的外站 API（密钥脱敏，仅返回尾号） */
export function listExternalUpstreams(): ExternalUpstreamView[] {
  return all('SELECT * FROM external_upstreams ORDER BY id ASC').map(toView);
}

/** 新增外站 API 上游 */
export function createExternalUpstream(
  ownerId: number,
  input: { name?: unknown; baseUrl?: unknown; url?: unknown; apiKey?: unknown; key?: unknown; enabled?: unknown; modelsAllow?: unknown },
): ExternalUpstreamView {
  const name = String(input.name ?? '').trim().slice(0, 40);
  if (!name) throw new HttpError(400, 'ext_name_missing', '请填写外站 API 名称');
  const baseUrl = normalizeExternalURL(input.baseUrl ?? input.url);
  const apiKey = normalizeExternalKey(input.apiKey ?? input.key);
  const enabled = input.enabled === false ? 0 : 1;
  const modelsAllow = normalizeModelsAllow(input.modelsAllow);
  const ts = now();
  const r = run(
    `INSERT INTO external_upstreams(name, base_url, key_enc, enabled, models_allow, owner_id, created_at, updated_at)
     VALUES(?,?,?,?,?,?,?,?)`,
    name,
    baseUrl,
    seal(apiKey),
    enabled,
    modelsAllow.length ? JSON.stringify(modelsAllow) : null,
    ownerId,
    ts,
    ts,
  );
  return toView(one('SELECT * FROM external_upstreams WHERE id = ?', r.lastInsertRowid)!);
}

/** 更新已保存的外站 API 上游（密钥留空保持原密钥） */
export function updateExternalUpstream(
  id: number,
  input: { name?: unknown; baseUrl?: unknown; url?: unknown; apiKey?: unknown; key?: unknown; enabled?: unknown; modelsAllow?: unknown },
): ExternalUpstreamView {
  const cur = one('SELECT * FROM external_upstreams WHERE id = ?', id);
  if (!cur) throw new HttpError(404, 'not_found', '外站 API 不存在');

  const name = input.name !== undefined ? String(input.name ?? '').trim().slice(0, 40) : String(cur.name || '');
  if (!name) throw new HttpError(400, 'ext_name_missing', '请填写外站 API 名称');

  const rawUrl = input.baseUrl !== undefined ? input.baseUrl : input.url;
  const baseUrl = rawUrl !== undefined ? normalizeExternalURL(rawUrl) : String(cur.base_url || '');

  const rawKey = input.apiKey !== undefined ? input.apiKey : input.key;
  const keyEnc = rawKey !== undefined && rawKey !== '' ? seal(normalizeExternalKey(rawKey)) : String(cur.key_enc || '');

  const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : Number(cur.enabled);
  const modelsAllow = input.modelsAllow !== undefined ? normalizeModelsAllow(input.modelsAllow) : parseModelsAllow(cur.models_allow);

  run(
    `UPDATE external_upstreams
     SET name = ?, base_url = ?, key_enc = ?, enabled = ?, models_allow = ?, updated_at = ?
     WHERE id = ?`,
    name,
    baseUrl,
    keyEnc,
    enabled,
    modelsAllow.length ? JSON.stringify(modelsAllow) : null,
    now(),
    id,
  );
  return toView(one('SELECT * FROM external_upstreams WHERE id = ?', id)!);
}

/** 删除指定外站 API 上游 */
export function deleteExternalUpstream(id: number): boolean {
  const r = run('DELETE FROM external_upstreams WHERE id = ?', id);
  return Number(r.changes) > 0;
}

/** 判断 auth_id 是否属于外站 API 号池记录 */
export function isExternalAuthId(authId: string | null | undefined): boolean {
  return !!authId && /^ext:\d+$/.test(authId);
}

/** 返回外站上游可读名称（管理员流量日志使用） */
export function externalDisplayName(authId: string): string {
  const m = /^ext:(\d+)$/.exec(authId);
  if (!m) return authId;
  const r = one('SELECT name FROM external_upstreams WHERE id = ?', Number(m[1]));
  return r?.name ? `外站 · ${String(r.name)}` : `外站 #${m[1]}`;
}

/** 从上游 /models 响应体提取去重排序的模型 ID */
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
    if (typeof item === 'string') id = item.trim();
    else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec.id === 'string' && rec.id.trim()) id = rec.id.trim();
      else if (typeof rec.name === 'string' && rec.name.trim()) id = rec.name.trim().replace(/^models\//, '');
    }
    if (id && MODEL_RE.test(id)) out.add(id);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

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

/** 拉取指定外站 API 的模型列表（支持未保存草稿、或传入 id 时留空自动复用已保存地址/密钥） */
export async function fetchExternalModels(opts: { id?: unknown; url?: unknown; baseUrl?: unknown; key?: unknown; apiKey?: unknown }): Promise<string[]> {
  let savedUrl = '';
  let savedKey = '';
  const idNum = Number(opts.id);
  if (Number.isInteger(idNum) && idNum > 0) {
    const row = one('SELECT base_url, key_enc FROM external_upstreams WHERE id = ?', idNum);
    if (!row) throw new HttpError(404, 'not_found', '外站 API 不存在');
    savedUrl = String(row.base_url || '');
    savedKey = unseal(String(row.key_enc || '')) || '';
  }

  const rawUrl = opts.url !== undefined && String(opts.url).trim()
    ? opts.url
    : opts.baseUrl !== undefined && String(opts.baseUrl).trim()
      ? opts.baseUrl
      : savedUrl;
  if (!rawUrl) throw new HttpError(400, 'ext_url_missing', '请先填写 API 地址');
  const baseUrl = normalizeExternalURL(rawUrl);

  const rawKey = opts.key !== undefined && opts.key !== ''
    ? opts.key
    : opts.apiKey !== undefined && opts.apiKey !== ''
      ? opts.apiKey
      : '';
  const apiKey = rawKey !== '' ? normalizeExternalKey(rawKey) : savedKey;
  if (!apiKey) throw new HttpError(400, 'ext_key_missing', '请先填写 API 密钥');

  let r: Response;
  try {
    r = await fetch(baseUrl + '/models', {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + apiKey },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new HttpError(502, 'ext_unreachable', `无法连接外站 API：${msg.slice(0, 120)}`);
  }

  const text = await r.text();
  if (!r.ok) {
    const detail = shortErrorMessage(text);
    throw new HttpError(502, 'ext_http_error', `拉取模型失败（HTTP ${r.status}）${detail ? '：' + detail : ''}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HttpError(502, 'ext_bad_json', '外站 API 返回的不是有效 JSON');
  }

  const models = extractModelIds(json);
  if (!models.length) throw new HttpError(502, 'ext_no_models', '外站 API 未返回任何可用模型');
  return models;
}

/** 获取全部已启用且密钥有效的外站上游运行时对象 */
export function listEnabledExternalUpstreams(): ExternalRuntimeUpstream[] {
  const rows = all('SELECT * FROM external_upstreams WHERE enabled = 1 ORDER BY id ASC');
  const out: ExternalRuntimeUpstream[] = [];
  for (const r of rows) {
    const apiKey = unseal(String(r.key_enc || ''));
    if (!apiKey || !r.base_url) continue;
    out.push({
      id: Number(r.id),
      name: String(r.name || ''),
      baseUrl: String(r.base_url),
      apiKey,
      modelsAllow: parseModelsAllow(r.models_allow),
      ownerId: r.owner_id != null ? Number(r.owner_id) : null,
    });
  }
  return out;
}

let rrCursor = 0;

/** 按模型白名单筛选可用外站上游并做轮询旋转（支持多上游负载均衡与故障转移） */
export function pickExternalCandidates(model: string): { totalEnabled: number; candidates: ExternalRuntimeUpstream[] } {
  const enabled = listEnabledExternalUpstreams();
  if (!enabled.length) return { totalEnabled: 0, candidates: [] };
  const target = model.trim().toLowerCase();
  const matched = target
    ? enabled.filter((u) => !u.modelsAllow.length || u.modelsAllow.some((m) => m.toLowerCase() === target))
    : enabled;
  if (matched.length <= 1) return { totalEnabled: enabled.length, candidates: matched };
  const shift = rrCursor++ % matched.length;
  return {
    totalEnabled: enabled.length,
    candidates: [...matched.slice(shift), ...matched.slice(0, shift)],
  };
}

/** 计算转发到外站 API 的最终目标路径（兼容 /v1、/v1beta 与裸路径，防 /v1/v1 重复拼接） */
export function buildExternalTarget(baseUrl: string, reqPath: string, qs: string): { host: string; port: number; tls: boolean; path: string } {
  const target = new URL(baseUrl);
  const tls = target.protocol === 'https:';
  const basePath = target.pathname.replace(/\/+$/, '');
  let fullPath: string;
  if (basePath.endsWith('/v1') && (reqPath === '/v1' || reqPath.startsWith('/v1/'))) {
    fullPath = basePath + reqPath.slice(3);
  } else if (basePath.endsWith('/v1') && reqPath.startsWith('/v1beta/')) {
    fullPath = basePath.slice(0, -3) + reqPath;
  } else {
    fullPath = basePath + (reqPath.startsWith('/') ? reqPath : '/' + reqPath);
  }
  return {
    host: target.hostname,
    port: Number(target.port) || (tls ? 443 : 80),
    tls,
    path: (fullPath || '/') + qs,
  };
}

/** 聚合所有已启用外站上游的模型列表供客户端 GET /v1/models 使用 */
export async function fetchMergedExternalModels(): Promise<string[]> {
  const enabled = listEnabledExternalUpstreams();
  if (!enabled.length) return [];
  const merged = new Set<string>();
  await Promise.all(
    enabled.map(async (u) => {
      try {
        const r = await fetch(u.baseUrl + '/models', {
          method: 'GET',
          headers: { Accept: 'application/json', Authorization: 'Bearer ' + u.apiKey },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) throw new Error('http_' + r.status);
        const ids = extractModelIds(await r.json());
        const allowLower = u.modelsAllow.length ? new Set(u.modelsAllow.map((m) => m.toLowerCase())) : null;
        for (const id of ids) {
          if (!allowLower || allowLower.has(id.toLowerCase())) merged.add(id);
        }
      } catch {
        // 若远端暂时拉不到列表但管理员配置了显式模型白名单，兜底暴露白名单模型
        for (const id of u.modelsAllow) merged.add(id);
      }
    }),
  );
  return [...merged].sort((a, b) => a.localeCompare(b));
}
