// Vertex AI（赠金 V）多租户隔离模块：
// 复用本机 CLIProxyAPI v8（如 agy-me-cpa :8318），为每位用户强制分配唯一模型前缀 xgf-vtx-u<userId>，
// 配合 CPA 的 routing.force-model-prefix: true 实现双向物理防串号：
// 1) 宿主的无前缀自用请求永远不会命中任何小锅饭用户的 Vertex 凭证；
// 2) 小锅饭用户的请求强制重写为 xgf-vtx-u<userId>/<model>，永远不会命中宿主自用号或他人凭证；
// 3) 仅允许读写符合 ^xgf-vtx-u\d+-[0-9a-f]{12}\.json$ 命名规范的托管文件，绝不触碰宿主任何文件。
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { all, one, run, now, type Row } from './db.ts';
import { dayStart, secondsToMidnight } from './limits.ts';
import { HttpError, str } from './util.ts';

export type VertexKind = 'sa' | 'apikey';

export type VertexUploadResult = {
  name: string;
  ok: boolean;
  error?: string;
  id?: string;
  label?: string;
};

export type VertexAccountView = {
  id: string;
  ownerId: number;
  owner?: string;
  kind: VertexKind;
  label: string;
  projectId: string | null;
  email: string | null;
  keyTail: string | null;
  location: string;
  note: string;
  active: boolean;
  status: 'active' | 'disabled' | 'cooldown' | 'error';
  statusMessage: string;
  nextRetryAfter: string | null;
  lastError: string | null;
  checkedAt: number | null;
  createdAt: number;
  exitNodeId?: string;
  exitProxy?: string;
};

const MAX_PER_USER = 20;
const MANAGED_FILE_RE = /^xgf-vtx-u(\d+)-[0-9a-f]{12}\.json$/;
const LOCATION_RE = /^(global|us|eu|[a-z]{2,12}-[a-z0-9]{2,12}\d)$/;

export const VERTEX_LOCATIONS = [
  'global',
  'us-central1',
  'us-east5',
  'us-east1',
  'us-west1',
  'europe-west1',
  'europe-west4',
  'asia-northeast1',
  'asia-southeast1',
] as const;

export const NOT_ELIGIBLE_VERTEX = '你在 Vertex AI（赠金 V）池里没有已启用的凭证，请先前往「Vertex AI」页面上传 GCP 服务账号 JSON 或添加 Express API Key';

/** 运行时获取 CPA 接入配置（优先读环境变量，方便测试注入） */
export function vertexCpaConfig(): { url: string; apiKey: string; mgmtKey: string } {
  return {
    url: (process.env.VERTEX_CPA_URL !== undefined ? process.env.VERTEX_CPA_URL : config.vertexCpaUrl).trim().replace(/\/+$/, ''),
    apiKey: (process.env.VERTEX_CPA_API_KEY !== undefined ? process.env.VERTEX_CPA_API_KEY : config.vertexCpaApiKey).trim(),
    mgmtKey: (process.env.VERTEX_CPA_MGMT_KEY !== undefined ? process.env.VERTEX_CPA_MGMT_KEY : config.vertexCpaMgmtKey).trim(),
  };
}

/** Vertex AI 池是否已配置并开启 */
export function vertexOn(): boolean {
  const c = vertexCpaConfig();
  return !!(c.url && c.apiKey && c.mgmtKey);
}

/** 每用户唯一的 CPA prefix（不含斜杠） */
export function userVertexPrefix(userId: number): string {
  return `xgf-vtx-u${Math.trunc(Number(userId))}`;
}

/** 判断 auth_id 是否为本模块严格托管的小锅饭 Vertex 文件名 */
export function isManagedVertexFile(authId: string | null | undefined): boolean {
  return !!authId && MANAGED_FILE_RE.test(String(authId));
}

/** 规范化并校验 Vertex AI 区域名（默认 global，兼容全系列 Gemini 2.5/3/4 模型） */
export function normalizeLocation(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'global';
  if (!LOCATION_RE.test(s)) throw new HttpError(400, 'invalid_location', '无效的 Vertex 区域，例如 global 或 us-central1');
  return s;
}

/** 安全护栏：断言操作目标文件必须属于本模块托管且归属目标用户 */
function assertManagedFile(authId: string, expectedUserId?: number) {
  const m = MANAGED_FILE_RE.exec(authId);
  if (!m) throw new HttpError(400, 'invalid_vertex_id', '非托管 Vertex 凭证标识');
  if (expectedUserId !== undefined && Number(m[1]) !== expectedUserId) {
    throw new HttpError(404, 'not_found', '未找到该 Vertex 凭证或无权操作');
  }
}

/** 向复用 CPA 实例发起管理接口请求 */
async function mgmtReq(method: string, path: string, body?: unknown, opts: { rawJson?: string; timeoutMs?: number } = {}): Promise<any> {
  const c = vertexCpaConfig();
  if (!c.url || !c.mgmtKey) throw new HttpError(503, 'vertex_disabled', 'Vertex AI 后端未配置');
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + c.mgmtKey,
    Accept: 'application/json',
  };
  let payload: string | undefined;
  if (opts.rawJson !== undefined) {
    payload = opts.rawJson;
    headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(c.url + path, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
  } catch (e) {
    throw new HttpError(502, 'vertex_unreachable', `Vertex 后端连接失败：${String((e as Error)?.message || e).slice(0, 140)}`);
  }
  const text = await res.text();
  let data: any = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const msg = (typeof data === 'object' && data ? data.error?.message || data.error || data.message : text) || `HTTP ${res.status}`;
    throw new HttpError(res.status === 404 ? 404 : res.status === 400 ? 400 : 502, 'vertex_cpa_error', String(msg).slice(0, 200));
  }
  return data;
}

// CPA auth-files 短时快照缓存（只提取托管的 vertex 文件，绝不暴露宿主 antigravity 文件）
type LiveAuthInfo = {
  disabled: boolean;
  status: string;
  statusMessage: string;
  unavailable: boolean;
  nextRetryAfter: string | null;
};
let liveCache: { at: number; map: Map<string, LiveAuthInfo> } | null = null;

export function invalidateVertexCache() {
  liveCache = null;
}

async function fetchLiveVertexMap(maxAgeMs = 1500): Promise<Map<string, LiveAuthInfo>> {
  if (maxAgeMs > 0 && liveCache && Date.now() - liveCache.at <= maxAgeMs) {
    return liveCache.map;
  }
  const map = new Map<string, LiveAuthInfo>();
  if (!vertexOn()) return map;
  try {
    const data = await mgmtReq('GET', '/v0/management/auth-files', undefined, { timeoutMs: 8000 });
    const files: any[] = Array.isArray(data?.files) ? data.files : Array.isArray(data) ? data : [];
    for (const f of files) {
      const name = String(f?.name || f?.id || '');
      if (!isManagedVertexFile(name)) continue;
      map.set(name, {
        disabled: Boolean(f?.disabled),
        status: String(f?.status || 'active'),
        statusMessage: String(f?.status_message || ''),
        unavailable: Boolean(f?.unavailable),
        nextRetryAfter: f?.next_retry_after ? String(f.next_retry_after) : null,
      });
    }
    liveCache = { at: Date.now(), map };
  } catch {
    if (liveCache) return liveCache.map;
  }
  return map;
}

function vertexLabel(row: Row): string {
  const note = String(row.note || '').trim();
  if (note) return note;
  if (row.kind === 'sa') {
    const pid = String(row.project_id || '').trim();
    const em = String(row.client_email || '').trim();
    return pid || em || String(row.auth_id);
  }
  const tail = String(row.key_tail || '').trim();
  return tail ? `API Key ···${tail}` : String(row.auth_id);
}

/** 查询单条 Vertex 凭证的可读名称（供流量日志与统计使用） */
export function vertexDisplayName(authId: string): string {
  const r = one('SELECT * FROM vertex_accounts WHERE auth_id = ?', authId);
  return r ? vertexLabel(r) : authId;
}

/** 将数据库行与 CPA 实时状态合并为前端视图 */
function buildView(row: Row, live?: LiveAuthInfo, ownerName?: string): VertexAccountView {
  const disabled = Boolean(row.disabled) || Boolean(live?.disabled);
  const nextRetry = live?.nextRetryAfter || null;
  const cooling = Boolean(nextRetry && Date.parse(nextRetry) > Date.now()) || Boolean(live?.unavailable);
  const hasErr = Boolean(live?.status === 'error' || (!disabled && row.last_status === 'error'));
  const status: VertexAccountView['status'] = disabled
    ? 'disabled'
    : hasErr
      ? 'error'
      : cooling
        ? 'cooldown'
        : 'active';
  const statusMessage = live?.statusMessage || (row.last_error ? String(row.last_error) : '');
  return {
    id: String(row.auth_id),
    ownerId: Number(row.owner_id),
    ...(ownerName !== undefined ? { owner: ownerName } : {}),
    kind: (row.kind === 'apikey' ? 'apikey' : 'sa') as VertexKind,
    label: vertexLabel(row),
    projectId: row.project_id ? String(row.project_id) : null,
    email: row.client_email ? String(row.client_email) : null,
    keyTail: row.key_tail ? String(row.key_tail) : null,
    location: String(row.location || 'global'),
    note: String(row.note || ''),
    active: !disabled,
    status,
    statusMessage,
    nextRetryAfter: nextRetry,
    lastError: row.last_error ? String(row.last_error) : null,
    checkedAt: row.checked_at ? Number(row.checked_at) : null,
    createdAt: Number(row.created_at) || 0,
  };
}

/** 列出指定用户名下的所有 Vertex 凭证 */
export async function listUserVertexAccounts(userId: number, maxAgeMs = 1500): Promise<VertexAccountView[]> {
  const rows = all('SELECT * FROM vertex_accounts WHERE owner_id = ? ORDER BY created_at DESC', userId);
  const liveMap = rows.length ? await fetchLiveVertexMap(maxAgeMs) : new Map<string, LiveAuthInfo>();
  return rows.map((r) => buildView(r, liveMap.get(String(r.auth_id))));
}

/** 管理员列出全站所有 Vertex 凭证 */
export async function listAllVertexAccounts(): Promise<VertexAccountView[]> {
  const rows = all(
    `SELECT v.*, u.name AS owner_name
     FROM vertex_accounts v
     LEFT JOIN users u ON u.id = v.owner_id
     ORDER BY v.created_at DESC`,
  );
  const liveMap = rows.length ? await fetchLiveVertexMap(1500) : new Map<string, LiveAuthInfo>();
  return rows.map((r) => buildView(r, liveMap.get(String(r.auth_id)), String(r.owner_name || '—')));
}

/** 获取指定用户当前已启用的 Vertex 凭证行（网关前置准入校验使用） */
export function enabledUserVertexRows(userId: number): Row[] {
  return all('SELECT * FROM vertex_accounts WHERE owner_id = ? AND disabled = 0 ORDER BY created_at', userId);
}

/** 校验并提取 GCP 服务账号 JSON（兼容原始 GCP SA JSON 与 CPA 包装的 vertex JSON） */
function extractServiceAccount(raw: any): { sa: Record<string, any>; projectId: string; email: string; location?: string; note?: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let sa: any = null;
  let locHint: string | undefined;
  let noteHint: string | undefined;

  if (raw.service_account && typeof raw.service_account === 'object' && !Array.isArray(raw.service_account)) {
    sa = raw.service_account;
    if (typeof raw.location === 'string' && raw.location.trim()) locHint = raw.location.trim();
    if (typeof raw.note === 'string' && raw.note.trim()) noteHint = raw.note.trim();
  } else {
    sa = raw;
  }

  const saType = String(sa.type || '').trim();
  const projectId = String(sa.project_id ?? raw.project_id ?? '').trim();
  const email = String(sa.client_email ?? raw.email ?? '').trim();
  const privateKey = String(sa.private_key ?? '').trim();
  if (saType && saType !== 'service_account') return null;
  if (!projectId || !email || !email.includes('@')) return null;
  if (!privateKey || !/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(privateKey)) return null;

  const cleanSa: Record<string, any> = {
    type: 'service_account',
    project_id: projectId,
    private_key_id: String(sa.private_key_id || '').trim(),
    private_key: privateKey.replace(/\\n/g, '\n'),
    client_email: email,
    client_id: String(sa.client_id || '').trim(),
    auth_uri: String(sa.auth_uri || 'https://accounts.google.com/o/oauth2/auth'),
    token_uri: String(sa.token_uri || 'https://oauth2.googleapis.com/token'),
    auth_provider_x509_cert_url: String(sa.auth_provider_x509_cert_url || 'https://www.googleapis.com/oauth2/v1/certs'),
    client_x509_cert_url: String(sa.client_x509_cert_url || ''),
    ...(sa.universe_domain ? { universe_domain: String(sa.universe_domain) } : {}),
  };
  return { sa: cleanSa, projectId, email, location: locHint, note: noteHint };
}

/** 串行变更锁，避免同一用户并发上传超过配额或竞态 */
let mutationLock: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationLock.then(fn, fn);
  mutationLock = next.then(() => {}, () => {});
  return next;
}

/** 上传单个 GCP 服务账号 JSON 凭证并写入 CPA */
export async function importServiceAccountJson(
  userId: number,
  displayName: string,
  parsed: any,
  opts: { location?: string; note?: string } = {},
): Promise<VertexUploadResult> {
  if (!vertexOn()) throw new HttpError(503, 'vertex_disabled', 'Vertex AI 池未开启');
  const ext = extractServiceAccount(parsed);
  if (!ext) {
    return { name: displayName, ok: false, error: 'invalid_sa' };
  }
  const location = normalizeLocation(opts.location || ext.location || 'global');
  const note = str(opts.note ?? ext.note ?? '', 40);
  const hash12 = createHash('sha256')
    .update(`sa:${userId}:${ext.projectId.toLowerCase()}:${ext.email.toLowerCase()}`)
    .digest('hex')
    .slice(0, 12);
  const authId = `${userVertexPrefix(userId)}-${hash12}.json`;

  return withLock(async () => {
    if (one('SELECT 1 FROM vertex_accounts WHERE auth_id = ?', authId)) {
      return { name: displayName, ok: false, error: 'duplicate', id: authId, label: ext.projectId };
    }
    const count = Number(one('SELECT COUNT(*) AS n FROM vertex_accounts WHERE owner_id = ?', userId)?.n || 0);
    if (count >= MAX_PER_USER) {
      return { name: displayName, ok: false, error: 'too_many' };
    }

    const payload = {
      type: 'vertex',
      project_id: ext.projectId,
      email: ext.email,
      location,
      prefix: userVertexPrefix(userId),
      note: note || undefined,
      disabled: false,
      service_account: ext.sa,
    };

    try {
      await mgmtReq('POST', `/v0/management/auth-files?name=${encodeURIComponent(authId)}`, undefined, {
        rawJson: JSON.stringify(payload, null, 2),
        timeoutMs: 20000,
      });
    } catch (e) {
      return { name: displayName, ok: false, error: 'failed', label: String((e as Error)?.message || '').slice(0, 100) };
    }

    run(
      `INSERT INTO vertex_accounts(auth_id, owner_id, kind, project_id, client_email, location, key_tail, note, disabled, created_at)
       VALUES(?, ?, 'sa', ?, ?, ?, NULL, ?, 0, ?)`,
      authId, userId, ext.projectId, ext.email, location, note || null, now(),
    );
    invalidateVertexCache();
    return { name: displayName, ok: true, id: authId, label: ext.projectId };
  });
}

const API_KEY_RE = /^[A-Za-z0-9._\-]{20,512}$/;

/** 批量导入 Vertex AI Express API Key（如 AQ.Ab8RN...，每条生成独立托管文件，零改动 CPA config.yaml） */
export async function importVertexApiKeys(
  userId: number,
  rawText: string,
  opts: { note?: string } = {},
): Promise<VertexUploadResult[]> {
  if (!vertexOn()) throw new HttpError(503, 'vertex_disabled', 'Vertex AI 池未开启');
  const keys = [
    ...new Set(
      String(rawText || '')
        .split(/[\r\n,;]+/)
        .map((x) => x.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean),
    ),
  ];
  if (!keys.length) throw new HttpError(400, 'invalid_key', '请粘贴至少一个 Vertex API Key');
  if (keys.length > MAX_PER_USER) throw new HttpError(400, 'too_many', `一次最多导入 ${MAX_PER_USER} 个 Key`);

  const note = str(opts.note ?? '', 40);
  const results: VertexUploadResult[] = [];

  for (const key of keys) {
    const tail = key.slice(-6);
    const label = `API Key ···${tail}`;
    if (!API_KEY_RE.test(key)) {
      results.push({ name: label, ok: false, error: 'invalid_key' });
      continue;
    }
    const hash12 = createHash('sha256').update(`key:${userId}:${key}`).digest('hex').slice(0, 12);
    const authId = `${userVertexPrefix(userId)}-${hash12}.json`;

    const r = await withLock(async (): Promise<VertexUploadResult> => {
      if (one('SELECT 1 FROM vertex_accounts WHERE auth_id = ?', authId)) {
        return { name: label, ok: false, error: 'duplicate', id: authId, label };
      }
      const count = Number(one('SELECT COUNT(*) AS n FROM vertex_accounts WHERE owner_id = ?', userId)?.n || 0);
      if (count >= MAX_PER_USER) {
        return { name: label, ok: false, error: 'too_many' };
      }

      const payload = {
        type: 'vertex',
        email: label,
        location: 'global',
        prefix: userVertexPrefix(userId),
        note: note || undefined,
        disabled: false,
        access_token: key,
      };
      try {
        await mgmtReq('POST', `/v0/management/auth-files?name=${encodeURIComponent(authId)}`, undefined, {
          rawJson: JSON.stringify(payload, null, 2),
          timeoutMs: 20000,
        });
      } catch {
        return { name: label, ok: false, error: 'failed' };
      }

      run(
        `INSERT INTO vertex_accounts(auth_id, owner_id, kind, project_id, client_email, location, key_tail, note, disabled, created_at)
         VALUES(?, ?, 'apikey', NULL, NULL, 'global', ?, ?, 0, ?)`,
        authId, userId, tail, note || null, now(),
      );
      invalidateVertexCache();
      return { name: label, ok: true, id: authId, label };
    });
    results.push(r);
  }
  return results;
}

/** 启停用户名下的单个 Vertex 凭证 */
export async function setVertexEnabled(userId: number, authId: string, enable: boolean): Promise<VertexAccountView> {
  assertManagedFile(authId, userId);
  const row = one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该 Vertex 凭证');

  await mgmtReq('PATCH', '/v0/management/auth-files/status', { name: authId, disabled: !enable }, { timeoutMs: 10000 });
  run('UPDATE vertex_accounts SET disabled = ? WHERE auth_id = ? AND owner_id = ?', enable ? 0 : 1, authId, userId);
  invalidateVertexCache();
  const updated = one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId)!;
  const liveMap = await fetchLiveVertexMap(0);
  return buildView(updated, liveMap.get(authId));
}

/** 更新用户名下 Vertex 凭证的备注与区域 */
export async function updateVertexAccount(
  userId: number,
  authId: string,
  patch: { note?: string; location?: string; active?: boolean },
): Promise<VertexAccountView> {
  assertManagedFile(authId, userId);
  const row = one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该 Vertex 凭证');

  if (patch.active !== undefined) {
    await setVertexEnabled(userId, authId, Boolean(patch.active));
  }

  const fields: Record<string, any> = {};
  let nextNote = row.note ? String(row.note) : '';
  let nextLoc = String(row.location || 'global');

  if (patch.note !== undefined) {
    nextNote = str(patch.note, 40);
    fields.note = nextNote;
  }
  if (patch.location !== undefined && row.kind === 'sa') {
    nextLoc = normalizeLocation(patch.location);
    fields.location = nextLoc;
  }

  if (Object.keys(fields).length > 0) {
    await mgmtReq('PATCH', '/v0/management/auth-files/fields', { name: authId, fields }, { timeoutMs: 10000 });
    run('UPDATE vertex_accounts SET note = ?, location = ? WHERE auth_id = ? AND owner_id = ?', nextNote || null, nextLoc, authId, userId);
    invalidateVertexCache();
  }

  const updated = one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId)!;
  const liveMap = await fetchLiveVertexMap(0);
  return buildView(updated, liveMap.get(authId));
}

/** 更新指定托管 Vertex 凭证在 CPA 中的出口代理（空串代表恢复本机直连） */
export async function setVertexProxy(authId: string, proxyUrl: string | null): Promise<void> {
  assertManagedFile(authId);
  const clean = proxyUrl ? String(proxyUrl).trim() : '';
  await mgmtReq('PATCH', '/v0/management/auth-files/fields', {
    name: authId,
    fields: { proxy_url: clean },
  }, { timeoutMs: 10000 });
  invalidateVertexCache();
}

/** 删除 Vertex 凭证（用户只能删自己的，管理员可删任意托管 Vertex 凭证，绝不触碰宿主文件） */
export async function deleteVertexAccount(userId: number, authId: string, isAdmin = false): Promise<void> {
  assertManagedFile(authId, isAdmin ? undefined : userId);
  const row = isAdmin
    ? one('SELECT * FROM vertex_accounts WHERE auth_id = ?', authId)
    : one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该 Vertex 凭证');

  try {
    await mgmtReq('DELETE', `/v0/management/auth-files?name=${encodeURIComponent(authId)}`, undefined, { timeoutMs: 10000 });
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
  }
  run('DELETE FROM vertex_accounts WHERE auth_id = ?', authId);
  run("DELETE FROM exit_bindings WHERE kind = 'vertex' AND acc_id = ?", authId);
  invalidateVertexCache();
}

/** 列出指定用户通过自己 prefix 可调用的 Vertex 模型 ID（自动剥去 xgf-vtx-u<id>/ 前缀） */
export async function listUserVertexModels(userId: number): Promise<string[]> {
  if (!vertexOn()) return [];
  const c = vertexCpaConfig();
  const prefix = userVertexPrefix(userId) + '/';
  try {
    const r = await fetch(c.url + '/v1/models', {
      headers: { Authorization: 'Bearer ' + c.apiKey, 'x-api-key': c.apiKey },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return [];
    const j: any = await r.json();
    const arr: any[] = Array.isArray(j?.data) ? j.data : [];
    return arr
      .map((m) => String(m?.id || ''))
      .filter((id) => id.startsWith(prefix))
      .map((id) => id.slice(prefix.length))
      .filter(Boolean);
  } catch {
    return [];
  }
}

const DEFAULT_TEST_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash'] as const;

/** 对用户名下 Vertex 凭证发起一次最小探测（默认按当前在服 GA 轻量模型依次兜底）并返回清晰结果 */
export async function testVertexAccount(
  userId: number,
  authId: string,
  model?: string,
): Promise<{ ok: boolean; status: number; model: string; message: string; latencyMs: number }> {
  assertManagedFile(authId, userId);
  const row = one('SELECT * FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', authId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该 Vertex 凭证');
  if (row.disabled) throw new HttpError(400, 'disabled', '请先启用该凭证再测试');

  const candidates: string[] = [];
  if (model && model.trim()) {
    const cleanModel = model.trim().replace(/^models\//i, '');
    if (!cleanModel || cleanModel.includes('/') || cleanModel.includes('..')) {
      throw new HttpError(400, 'invalid_model', '模型名格式无效');
    }
    candidates.push(cleanModel);
  } else {
    candidates.push(...DEFAULT_TEST_MODELS);
  }

  const c = vertexCpaConfig();
  const t0 = Date.now();
  let lastStatus = 502;
  let lastModel = candidates[0];
  let lastSummary = 'Vertex 后端无响应';

  for (const cleanModel of candidates) {
    lastModel = cleanModel;
    const targetModel = `${userVertexPrefix(userId)}/${cleanModel}`;
    try {
      const r = await fetch(c.url + '/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + c.apiKey,
          'x-api-key': c.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 4,
          stream: false,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const text = await r.text();
      let msg = '';
      try {
        const j = JSON.parse(text);
        msg = String(j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || j?.message || '').trim();
      } catch {
        msg = text.slice(0, 160).trim();
      }
      lastStatus = r.status;
      if (r.ok) {
        const latencyMs = Date.now() - t0;
        run(
          'UPDATE vertex_accounts SET last_status = ?, last_error = NULL, checked_at = ? WHERE auth_id = ? AND owner_id = ?',
          'ok', now(), authId, userId,
        );
        invalidateVertexCache();
        return { ok: true, status: r.status, model: cleanModel, message: `连通正常（${cleanModel}）`, latencyMs };
      }
      lastSummary = (msg || `HTTP ${r.status}`).slice(0, 200);
      // 仅在 404（该模型未开通或不可用）时继续尝试下一个候选模型
      if (r.status !== 404) break;
    } catch (e) {
      lastStatus = 502;
      lastSummary = String((e as Error)?.message || e).slice(0, 200);
      break;
    }
  }

  const latencyMs = Date.now() - t0;
  run(
    'UPDATE vertex_accounts SET last_status = ?, last_error = ?, checked_at = ? WHERE auth_id = ? AND owner_id = ?',
    'error', lastSummary, now(), authId, userId,
  );
  invalidateVertexCache();
  return { ok: false, status: lastStatus, model: lastModel, message: lastSummary, latencyMs };
}

// ============================================================================
// Vertex AI 本地消费估算与每日 / 累计预算限额（美元 / 1M Tokens，按 Google 官方定价参考）
// ============================================================================

type TokenPrice = { in: number; out: number; cache: number; longCtx2x?: boolean };

export type VertexBudgetView = {
  todayUsd: number;
  todayReq: number;
  todayTok: number;
  totalUsd: number;
  totalReq: number;
  totalTok: number;
  dailyUsd: number | null;
  totalUsdLimit: number | null;
  costSince: number | null;
};

const DEC_2026_TS = Date.UTC(2026, 11, 1);
const JAN_2027_TS = Date.UTC(2027, 0, 1);

/** 按模型名与请求时间匹配 Vertex AI 官方参考单价（USD / 1M Tokens） */
export function resolveVertexUnitPrice(rawModel: string, ts = Date.now()): { kind: 'token'; price: TokenPrice } | { kind: 'image'; perReq: number } {
  const m = String(rawModel || '').trim().toLowerCase().replace(/^models\//, '').replace(/^xgf-vtx-u\d+\//, '');
  if (m.includes('imagen')) {
    if (m.includes('ultra')) return { kind: 'image', perReq: 0.06 };
    if (m.includes('fast')) return { kind: 'image', perReq: 0.02 };
    return { kind: 'image', perReq: 0.04 };
  }
  if (m.includes('3.1-flash-lite')) return { kind: 'token', price: { in: 0.25, out: 1.5, cache: 0.025 } };
  if (m.includes('3.5-flash-lite') || m.includes('flash-lite')) return { kind: 'token', price: { in: 0.3, out: 2.5, cache: 0.03 } };
  if (m.includes('3.8-flash')) {
    const std = ts >= JAN_2027_TS;
    return { kind: 'token', price: std ? { in: 1.5, out: 7.5, cache: 0.15 } : { in: 0.75, out: 3.75, cache: 0.075 } };
  }
  if (m.includes('4-neon')) return { kind: 'token', price: { in: 3.0, out: 15.0, cache: 0.3, longCtx2x: true } };
  if (m.includes('4-argon') || m.includes('4-carbon')) {
    const std = ts >= DEC_2026_TS;
    return { kind: 'token', price: std ? { in: 4.0, out: 20.0, cache: 0.4, longCtx2x: true } : { in: 2.0, out: 10.0, cache: 0.2, longCtx2x: true } };
  }
  if (m.includes('4-hydrogen')) return { kind: 'token', price: { in: 1.5, out: 7.5, cache: 0.15 } };
  if (m.includes('pro')) return { kind: 'token', price: { in: 2.0, out: 12.0, cache: 0.2, longCtx2x: true } };
  if (m.includes('3.5-flash') || m.includes('3.6-flash') || m.includes('3-flash') || m.includes('flash')) {
    return { kind: 'token', price: { in: 1.5, out: 9.0, cache: 0.15 } };
  }
  // 未知模型保守按中等档位估算，避免漏估
  return { kind: 'token', price: { in: 1.5, out: 9.0, cache: 0.15 } };
}

/** 估算单条 Vertex 请求日志的美元消耗 */
export function estimateVertexUsageCostUsd(row: {
  model?: unknown;
  ts?: unknown;
  in_tok?: unknown;
  out_tok?: unknown;
  reasoning_tok?: unknown;
  cache_tok?: unknown;
  total_tok?: unknown;
}): number {
  const ts = Number(row.ts || Date.now());
  const unit = resolveVertexUnitPrice(String(row.model || ''), ts);
  if (unit.kind === 'image') return unit.perReq;

  const inTok = Math.max(0, Number(row.in_tok || 0));
  const outTok = Math.max(0, Number(row.out_tok || 0));
  const thinkTok = Math.max(0, Number(row.reasoning_tok || 0));
  const cacheTok = Math.max(0, Number(row.cache_tok || 0));
  const mult = unit.price.longCtx2x && inTok > 200_000 ? 2 : 1;

  const uncachedIn = Math.max(0, inTok - cacheTok);
  const billOut = outTok + thinkTok;
  return (
    (uncachedIn * unit.price.in * mult +
      cacheTok * unit.price.cache * mult +
      billOut * unit.price.out * mult) /
    1_000_000
  );
}

const roundUsd = (v: number) => Math.round(v * 10000) / 10000;

/** 汇总指定用户在小锅饭 Vertex 池的今日 / 累计估算消费与已设预算上限 */
export function getUserVertexBudget(userId: number): VertexBudgetView {
  const u = one('SELECT vertex_daily_usd, vertex_total_usd, vertex_cost_since FROM users WHERE id = ?', userId);
  const dailyUsd = u?.vertex_daily_usd != null && Number(u.vertex_daily_usd) > 0 ? Number(u.vertex_daily_usd) : null;
  const totalUsdLimit = u?.vertex_total_usd != null && Number(u.vertex_total_usd) > 0 ? Number(u.vertex_total_usd) : null;
  const costSince = u?.vertex_cost_since != null && Number(u.vertex_cost_since) > 0 ? Number(u.vertex_cost_since) : null;

  const todayStart = dayStart();
  const querySince = costSince ? Math.min(costSince, todayStart) : 0;

  const rows = all(
    `SELECT ts, COALESCE(NULLIF(upstream_model,''), model) AS model, in_tok, out_tok, reasoning_tok, cache_tok, total_tok
     FROM usage
     WHERE user_id = ? AND pool = 'vertex' AND result = 'ok' AND ts >= ?`,
    userId,
    querySince,
  );

  let todayUsd = 0, todayReq = 0, todayTok = 0;
  let totalUsd = 0, totalReq = 0, totalTok = 0;

  for (const r of rows) {
    const ts = Number(r.ts || 0);
    const cost = estimateVertexUsageCostUsd(r);
    const tok = Number(r.total_tok || (Number(r.in_tok || 0) + Number(r.out_tok || 0) + Number(r.reasoning_tok || 0)));
    if (ts >= todayStart) {
      todayUsd += cost;
      todayReq++;
      todayTok += tok;
    }
    if (!costSince || ts >= costSince) {
      totalUsd += cost;
      totalReq++;
      totalTok += tok;
    }
  }

  return {
    todayUsd: roundUsd(todayUsd),
    todayReq,
    todayTok,
    totalUsd: roundUsd(totalUsd),
    totalReq,
    totalTok,
    dailyUsd,
    totalUsdLimit,
    costSince,
  };
}

/** 网关前置预算校验：若触发每日或累计美元上限则返回 429 拦截原因 */
export function checkUserVertexBudget(userId: number): {
  status: number;
  result: string;
  code: string;
  message: string;
  retryAfter?: number;
} | null {
  const b = getUserVertexBudget(userId);
  if (b.dailyUsd != null && b.todayUsd >= b.dailyUsd) {
    return {
      status: 429,
      result: 'daily_limit',
      code: 'vertex_daily_budget_exceeded',
      retryAfter: secondsToMidnight(),
      message: `今日 Vertex 估算消费（$${b.todayUsd.toFixed(2)}）已达你设置的日上限 $${b.dailyUsd.toFixed(2)}，次日自动恢复或前往「Vertex AI」页调高限额`,
    };
  }
  if (b.totalUsdLimit != null && b.totalUsd >= b.totalUsdLimit) {
    return {
      status: 429,
      result: 'quota',
      code: 'vertex_total_budget_exceeded',
      message: `累计 Vertex 估算消费（$${b.totalUsd.toFixed(2)}）已达你设置的总预算上限 $${b.totalUsdLimit.toFixed(2)}，前往「Vertex AI」页调高限额或换新赠金号后清零累计`,
    };
  }
  return null;
}

function parseUsdLimit(raw: unknown): number | null {
  if (raw === null || raw === '' || raw === 0 || raw === '0') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0.1 || n > 100_000) {
    throw new HttpError(400, 'invalid_budget', '预算上限请填写 0（不限）或 0.1 ~ 100000 之间的美元数');
  }
  return Math.round(n * 100) / 100;
}

/** 更新用户的 Vertex 每日/累计美元预算限额，支持一键清零累计起点 */
export function updateUserVertexBudget(
  userId: number,
  patch: { dailyUsd?: unknown; totalUsd?: unknown; resetTotal?: boolean },
): VertexBudgetView {
  if (patch.dailyUsd !== undefined) {
    run('UPDATE users SET vertex_daily_usd = ? WHERE id = ?', parseUsdLimit(patch.dailyUsd), userId);
  }
  if (patch.totalUsd !== undefined) {
    run('UPDATE users SET vertex_total_usd = ? WHERE id = ?', parseUsdLimit(patch.totalUsd), userId);
  }
  if (patch.resetTotal === true) {
    run('UPDATE users SET vertex_cost_since = ? WHERE id = ?', now(), userId);
  }
  return getUserVertexBudget(userId);
}
