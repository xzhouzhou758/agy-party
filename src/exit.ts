// 15 路公共/VIP 出口代理与用户私有订阅节点管理（同时服务小锅饭 AGM 槽位与 AI Studio 2）
import { readFileSync, writeFileSync, renameSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { config } from './config.ts';
import { one, all, run, tx, now, getSetting, setSetting } from './db.ts';
import { HttpError, token } from './util.ts';
import * as aistudio2 from './aistudio2.ts';
import * as agm from './agm.ts';
import * as vertex from './vertex.ts';
import * as fun from './fun.ts';
import { fetchAndFilterUsNodes, assertSafeUrl, isValidNodeTarget, type ParsedProxy } from './subparse.ts';
import { checkProxyPurity } from './purity.ts';

export type ExitNode = {
  id: string;
  name: string;
  airport: string;
  port: number;
  ip: string;
  proxyUrl: string;
  group: string;
  vip?: boolean;
};

export type ExitAccount = {
  kind: 'agm' | 'ais2' | 'vertex';
  id: string;
  email?: string;
  label: string;
  active: boolean;
  state: string;
  nodeId: string;
};

const MIHOMO_API = 'http://127.0.0.1:19091';
const MIHOMO_DIR = '/opt/mihomo-exit';
const MIHOMO_USER_YAML = '/opt/mihomo-exit/user-nodes.yaml';
const MIHOMO_CFG_YAML = '/opt/mihomo-exit/config.yaml';
const MIHOMO_BASE_YAML = '/opt/mihomo-exit/config.base.yaml';
const MAX_PUBLIC_NODES = 20;
const MAX_USER_NODES = 3;
const delayCache = new Map<string, number>();

export const isExitEnabled = () => getSetting('exit_enabled') !== '0';

/** 检查指定 AI Studio 账号是否绑定了 VIP 出口节点 */
export const isVipAccount = (email: string) => {
  if (!isExitEnabled()) return false;
  const r = one("SELECT node_id FROM exit_bindings WHERE kind = 'ais2' AND lower(acc_id) = ?", String(email || '').trim().toLowerCase());
  return !!(r && loadNodes().some((n) => !!n.vip && n.id === r.node_id));
};

/** 检查指定用户的小锅饭 AGM 凭证（按账号 ID 或邮箱）是否绑定了 VIP 出口节点 */
export function isVipAgmAccount(userId: number, idOrEmail: string): boolean {
  if (!isExitEnabled() || !idOrEmail) return false;
  const key = idOrEmail.trim();
  const lo = key.toLowerCase();
  const acc = one(
    "SELECT auth_id, email FROM accounts WHERE owner_id = ? AND backend = 'agm' AND (auth_id = ? OR lower(email) = ?)",
    userId, key, lo,
  );
  const authId = acc ? String(acc.auth_id) : key;
  const email = acc ? String(acc.email || '').toLowerCase() : lo;
  const b = one(
    "SELECT node_id FROM exit_bindings WHERE kind = 'agm' AND (acc_id = ? OR lower(acc_id) = ?)",
    authId, email,
  );
  return !!(b && loadNodes().some((n) => !!n.vip && n.id === b.node_id));
}

/** 检查指定用户的任意已启用 Vertex 凭证是否绑定了 VIP 出口节点 */
export function isVipVertexUser(userId: number): boolean {
  if (!isExitEnabled()) return false;
  const vipIds = new Set(loadNodes().filter((n) => !!n.vip).map((n) => n.id));
  if (!vipIds.size) return false;
  const rows = all(
    `SELECT b.node_id FROM exit_bindings b
     JOIN vertex_accounts v ON v.auth_id = b.acc_id
     WHERE b.kind = 'vertex' AND v.owner_id = ? AND v.disabled = 0`,
    userId,
  );
  return rows.some((r) => vipIds.has(String(r.node_id || '')));
}

export const isVipProxyUrl = (proxyUrl: string) => !!proxyUrl && loadNodes().some((n) => !!n.vip && n.proxyUrl === proxyUrl);

let _nodesCache: { at: number; mtime: number; list: ExitNode[] } = { at: 0, mtime: -1, list: [] };
export function loadNodes(): ExitNode[] {
  const file = join(config.dataDir, 'exit-nodes.json');
  if (!existsSync(file)) return [];
  const t = Date.now();
  if (t - _nodesCache.at < 2000 && _nodesCache.mtime >= 0) return _nodesCache.list;
  try {
    const mt = statSync(file).mtimeMs;
    if (mt === _nodesCache.mtime) { _nodesCache.at = t; return _nodesCache.list; }
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw.slice(0, MAX_PUBLIC_NODES) : [];
    _nodesCache = { at: t, mtime: mt, list };
    return list;
  } catch {
    return [];
  }
}

const DELAY_TTL_MS = 10 * 60_000;
let delayAt = 0;
let delayInflight: Promise<any> | null = null;
async function fetchMihomoDelays(nodes: ExitNode[]): Promise<void> {
  if (!nodes.length) return;
  const missing = nodes.some((n) => !delayCache.has(n.id));
  if (!missing && Date.now() - delayAt < DELAY_TTL_MS) return;
  if (!delayInflight) {
    delayInflight = testNodes().catch(() => {}).finally(() => { delayInflight = null; delayAt = Date.now(); });
  }
  if (delayAt === 0 || missing) {
    await Promise.race([delayInflight, new Promise((r) => setTimeout(r, 3800))]);
  }
}

export function triggerPublicDelayTest() {
  const nodes = loadNodes();
  const missing = nodes.some((n) => !delayCache.has(n.id));
  if (delayInflight) return { ok: true, fresh: false, running: true, delayAt };
  if (!missing && delayAt > 0 && Date.now() - delayAt < DELAY_TTL_MS) {
    return { ok: true, fresh: true, running: false, delayAt };
  }
  delayInflight = testNodes().finally(() => { delayInflight = null; delayAt = Date.now(); });
  void delayInflight;
  return { ok: true, fresh: false, started: true, delayAt };
}

export async function testNodes() {
  const nodes = loadNodes();
  await Promise.all(nodes.map(async (n) => {
    const u = `${MIHOMO_API}/proxies/${encodeURIComponent(n.group)}/delay?url=${encodeURIComponent('http://www.gstatic.com/generate_204')}&timeout=3500`;
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) { delayCache.set(n.id, -1); return; }
      const j: any = await r.json();
      delayCache.set(n.id, typeof j?.delay === 'number' && j.delay > 0 ? j.delay : -1);
    } catch {
      delayCache.set(n.id, -1);
    }
  }));
  delayAt = Date.now();
  return nodes.map((n) => ({ id: n.id, delay: delayCache.get(n.id) ?? -1 }));
}

export function resolveProxyUrl(nodeId: string, nodes: ExitNode[], userId?: number): string | null {
  if (!nodeId) return '';
  if (nodeId.startsWith('usr:')) {
    const uid = Number(nodeId.slice(4));
    if (!Number.isInteger(uid) || uid <= 0 || pendingNodeIds.has(uid)) return null;
    const row = userId != null
      ? one('SELECT proxy_url FROM user_exit_nodes WHERE id = ? AND user_id = ?', uid, userId)
      : one('SELECT proxy_url FROM user_exit_nodes WHERE id = ?', uid);
    return row ? String(row.proxy_url) : null;
  }
  const pub = nodes.find((n) => n.id === nodeId);
  return pub ? pub.proxyUrl : null;
}

/** 读取指定小锅饭 AGM 凭证绑定的出口节点 ID 与代理 URL */
export function getAgmAccountExitInfo(userId: number, accId: string, email: string): { nodeId: string; proxyUrl: string } {
  const b = one(
    "SELECT node_id FROM exit_bindings WHERE kind = 'agm' AND (acc_id = ? OR lower(acc_id) = ?)",
    accId, String(email || '').trim().toLowerCase(),
  );
  const nodeId = b ? String(b.node_id || '') : '';
  if (!nodeId || !isExitEnabled()) return { nodeId, proxyUrl: '' };
  const proxyUrl = resolveProxyUrl(nodeId, loadNodes(), userId) || '';
  return { nodeId, proxyUrl };
}

/** 将指定用户的小锅饭凭证出口绑定按 account_id 增量合并同步至共享总 AGM 实例（绝不覆盖其他用户的绑定） */
export async function syncAgmUserExits(userId: number): Promise<void> {
  const creds = await agm.listUserAccounts(userId, { wake: false });
  if (!creds.list.length) return;

  const enabled = isExitEnabled();
  const nodes = loadNodes();
  const savedRows = all("SELECT acc_id, node_id FROM exit_bindings WHERE kind = 'agm'");
  const byKey = new Map<string, string>();
  for (const r of savedRows) {
    byKey.set(String(r.acc_id), String(r.node_id));
    byKey.set(String(r.acc_id).toLowerCase(), String(r.node_id));
  }

  const deltas: agm.AccountProxyDelta[] = [];
  for (const c of creds.list) {
    if (!enabled) {
      deltas.push({ accountId: c.id, proxy: null });
      continue;
    }
    const nid = byKey.get(c.id) || (c.email ? byKey.get(c.email.toLowerCase()) : '') || '';
    const proxyUrl = nid ? resolveProxyUrl(nid, nodes, userId) : null;
    if (!nid || !proxyUrl) {
      deltas.push({ accountId: c.id, proxy: null });
      continue;
    }
    const pubNode = nodes.find((n) => n.id === nid);
    const usrNode = nid.startsWith('usr:')
      ? one('SELECT name FROM user_exit_nodes WHERE id = ? AND user_id = ?', Number(nid.slice(4)), userId)
      : null;
    deltas.push({
      accountId: c.id,
      proxy: {
        id: nid,
        name: pubNode ? pubNode.name : String(usrNode?.name || nid),
        url: proxyUrl,
      },
    });
  }

  await agm.mergeAgmProxyBindings(deltas);
}

/** 归一化 AI Studio 出口绑定映射（acc_id 统一转小写 email） */
function loadSavedAIS2Bindings(): Map<string, string> {
  const idToEmail = new Map<string, string>();
  for (const a of all('SELECT account_id, email FROM aistudio2_accounts')) {
    idToEmail.set(String(a.account_id), String(a.email).trim().toLowerCase());
  }
  const saved = new Map<string, string>();
  for (const r of all("SELECT acc_id, node_id FROM exit_bindings WHERE kind = 'ais2'")) {
    const rawKey = String(r.acc_id).trim();
    const em = aistudio2.isAIS2(rawKey) ? (idToEmail.get(rawKey) || rawKey.toLowerCase()) : rawKey.toLowerCase();
    saved.set(em, String(r.node_id));
  }
  return saved;
}

let mihomoSync = Promise.resolve();
let savingSubscription = false;
const pendingNodeIds = new Set<number>();

function requirePrivateListener(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '172.17.0.1', port });
    socket.setTimeout(1500, () => socket.destroy(new Error('Mihomo listener timeout')));
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
  });
}

async function reloadMihomo(): Promise<void> {
  const response = await fetch(MIHOMO_API + '/configs?force=true', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: MIHOMO_CFG_YAML }),
    signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Mihomo reload HTTP ' + response.status);
}

function reportMihomoSyncError(error: unknown) {
  console.error('[exit] Mihomo 配置同步失败:', (error as Error).message);
}

export function syncUserNodesToMihomo() {
  void queueMihomoSync().catch(reportMihomoSyncError);
}

function queueMihomoSync(createdPorts: number[] = []): Promise<void> {
  const next = mihomoSync.then(() => applyMihomoConfig(createdPorts));
  mihomoSync = next.catch(() => {});
  return next;
}

async function applyMihomoConfig(createdPorts: number[]) {
  if (createdPorts.length && !existsSync(MIHOMO_BASE_YAML)) {
    throw new Error('Missing Mihomo base configuration');
  }
  const rows = all("SELECT id, name, config_json, port FROM user_exit_nodes WHERE kind = 'mihomo' AND port IS NOT NULL ORDER BY id");
  const proxies: string[] = [];
  const listeners: string[] = [];
  for (const r of rows) {
    let cfg: Record<string, any>;
    try { cfg = JSON.parse(String(r.config_json || '{}')); } catch { continue; }
    if (!cfg || typeof cfg !== 'object' || !isValidNodeTarget(String(cfg.server || ''), Number(cfg.port))) continue;
    const pname = `U${r.id}`;
    const proxyObj = { ...cfg, name: pname };
    proxies.push(`  - ${JSON.stringify(proxyObj)}`);
    listeners.push(`  - ${JSON.stringify({ name: `L${r.port}`, type: 'mixed', port: Number(r.port), listen: '172.17.0.1', udp: true, proxy: pname })}`);
  }
  const yaml = [
    '# auto-generated by agy-pot',
    proxies.length ? 'proxies:\n' + proxies.join('\n') : 'proxies: []',
    listeners.length ? 'listeners:\n' + listeners.join('\n') : 'listeners: []',
    '',
  ].join('\n');
  writeFileSync(join(config.dataDir, 'user-nodes.yaml'), yaml);
  if (existsSync(MIHOMO_DIR)) {
    writeFileSync(MIHOMO_USER_YAML, yaml);
    if (!existsSync(MIHOMO_BASE_YAML) && existsSync(MIHOMO_CFG_YAML)) {
      writeFileSync(MIHOMO_BASE_YAML, readFileSync(MIHOMO_CFG_YAML, 'utf8'));
    }
    if (existsSync(MIHOMO_BASE_YAML)) {
      let merged = readFileSync(MIHOMO_BASE_YAML, 'utf8');
      if (listeners.length) {
        if (/^listeners\s*:\s*\[\]\s*(?:#.*)?$/m.test(merged)) {
          merged = merged.replace(/^listeners\s*:\s*\[\]\s*(?:#.*)?$/m, () => 'listeners:\n' + listeners.join('\n'));
        } else if (/^listeners\s*:\s*(?:#.*)?$/m.test(merged)) {
          merged = merged.replace(/^listeners\s*:\s*(?:#.*)?$/m, (m) => m + '\n' + listeners.join('\n'));
        } else {
          merged = merged.trimEnd() + '\n\nlisteners:\n' + listeners.join('\n') + '\n';
        }
      }
      if (proxies.length) {
        if (/^proxies\s*:\s*\[\]\s*(?:#.*)?$/m.test(merged)) {
          merged = merged.replace(/^proxies\s*:\s*\[\]\s*(?:#.*)?$/m, () => 'proxies:\n' + proxies.join('\n'));
        } else if (/^proxies\s*:\s*(?:#.*)?$/m.test(merged)) {
          merged = merged.replace(/^proxies\s*:\s*(?:#.*)?$/m, (m) => m + '\n' + proxies.join('\n'));
        } else {
          merged = merged.trimEnd() + '\n\nproxies:\n' + proxies.join('\n') + '\n';
        }
      }
      const previous = existsSync(MIHOMO_CFG_YAML) ? readFileSync(MIHOMO_CFG_YAML, 'utf8') : readFileSync(MIHOMO_BASE_YAML, 'utf8');
      if (existsSync(MIHOMO_CFG_YAML) && merged === previous && !createdPorts.length) return;
      const writeConfig = (content: string) => {
        writeFileSync(MIHOMO_CFG_YAML + '.tmp', content, { mode: 0o640 });
        renameSync(MIHOMO_CFG_YAML + '.tmp', MIHOMO_CFG_YAML);
      };
      writeConfig(merged);
      try {
        await reloadMihomo();
        await Promise.all(createdPorts.map(requirePrivateListener));
      } catch (error) {
        writeConfig(previous);
        await reloadMihomo().catch(reportMihomoSyncError);
        throw error;
      }
    }
  }
}

// ---------- 用户订阅解析 / 保存 / 直连代理 ----------
const subCache = new Map<string, { userId: number; at: number; us: ParsedProxy[] }>();

export async function previewSubscription(userId: number, rawUrl: string) {
  for (const [k, v] of subCache) if (now() - v.at > 600000) subCache.delete(k);
  let res: { total: number; us: ParsedProxy[] };
  try {
    res = await fetchAndFilterUsNodes(rawUrl);
  } catch (e) {
    throw new HttpError(400, 'sub_error', (e as Error).message);
  }
  const parseId = token(12);
  subCache.set(parseId, { userId, at: now(), us: res.us });
  return {
    parseId,
    total: res.total,
    usCount: res.us.length,
    nodes: res.us.map((p, idx) => ({ idx, name: p.name, type: p.type, server: p.server, port: p.port })),
  };
}

function allocUserPort(): number {
  const used = new Set(all('SELECT port FROM user_exit_nodes WHERE port IS NOT NULL').map((r) => Number(r.port)));
  for (let p = 22101; p <= 22299; p++) if (!used.has(p)) return p;
  throw new HttpError(400, 'no_port', '私有分流端口已满');
}

export async function saveSubscriptionNodes(userId: number, parseId: string, indices: number[]) {
  const cached = subCache.get(parseId);
  if (!cached || cached.userId !== userId || now() - cached.at > 600000) {
    throw new HttpError(400, 'expired', '解析结果已过期，请重新拉取订阅');
  }
  const uniq = [...new Set(indices.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < cached.us.length))];
  if (!uniq.length) throw new HttpError(400, 'empty', '请至少选择一个节点');
  const preExisting = Number(one('SELECT COUNT(*) AS n FROM user_exit_nodes WHERE user_id = ?', userId)?.n || 0);
  if (preExisting + uniq.length > MAX_USER_NODES) {
    throw new HttpError(400, 'too_many_nodes', `每人最多保存 ${MAX_USER_NODES} 个私有节点（当前已有 ${preExisting} 个）`);
  }
  for (const idx of uniq) {
    const p = cached.us[idx];
    if (!isValidNodeTarget(p.server, p.port)) {
      throw new HttpError(400, 'invalid_node', `节点 ${p.name} 地址无效或指向内网`);
    }
    try {
      await assertSafeUrl(`http://${p.server.includes(':') ? '[' + p.server + ']' : p.server}:${p.port}`);
    } catch (e) {
      throw new HttpError(400, 'invalid_node', `节点 ${p.name} 校验未通过：${(e as Error).message}`);
    }
  }
  if (savingSubscription) throw new HttpError(409, 'node_save_busy', '正在加载另一批节点，请稍后重试');
  if (subCache.get(parseId) !== cached) throw new HttpError(400, 'expired', '解析结果已使用，请重新拉取订阅');
  savingSubscription = true;
  try {
    const created = tx(() => {
      const existing = Number(one('SELECT COUNT(*) AS n FROM user_exit_nodes WHERE user_id = ?', userId)?.n || 0);
      if (existing + uniq.length > MAX_USER_NODES) {
        throw new HttpError(400, 'too_many_nodes', `每人最多保存 ${MAX_USER_NODES} 个私有节点（当前已有 ${existing} 个）`);
      }
      const nodes: { id: number; port: number }[] = [];
      for (const idx of uniq) {
        const p = cached.us[idx];
        const port = allocUserPort();
        const proxyUrl = `socks5://172.17.0.1:${port}`;
        const r = run(
          'INSERT INTO user_exit_nodes(user_id, name, kind, config_json, port, proxy_url, created_at) VALUES(?,?,?,?,?,?,?)',
          userId, p.name.slice(0, 80), 'mihomo', JSON.stringify(p), port, proxyUrl, now(),
        );
        nodes.push({ id: Number(r.lastInsertRowid), port });
      }
      return nodes;
    });
    for (const { id } of created) pendingNodeIds.add(id);
    try {
      await queueMihomoSync(created.map(({ port }) => port));
    } catch (error) {
      tx(() => {
        for (const { id } of created) run('DELETE FROM user_exit_nodes WHERE id = ?', id);
      });
      await queueMihomoSync().catch(reportMihomoSyncError);
      reportMihomoSyncError(error);
      throw new HttpError(502, 'node_load_failed', '代理引擎未能加载所选节点，节点未保存，请换节点后重试');
    } finally {
      for (const { id } of created) pendingNodeIds.delete(id);
    }
    subCache.delete(parseId);
    probeNodesInBackground(userId, created.map((x) => x.id));
    return { ok: true, count: created.length };
  } finally {
    savingSubscription = false;
  }
}

function probeNodesInBackground(userId: number, ids: number[]) {
  void (async () => {
    for (const id of ids) {
      try {
        const row = one('SELECT proxy_url FROM user_exit_nodes WHERE id = ? AND user_id = ?', id, userId);
        if (!row?.proxy_url) continue;
        const purity = await checkProxyPurity(String(row.proxy_url));
        run('UPDATE user_exit_nodes SET purity_json = ? WHERE id = ? AND user_id = ?', JSON.stringify(purity), id, userId);
      } catch {}
    }
  })();
}

export async function addDirectProxy(userId: number, name: string, rawProxy: string) {
  const trimmed = rawProxy.trim();
  if (!trimmed || trimmed.length > 500) throw new HttpError(400, 'invalid_proxy', '代理地址长度无效');
  let u: URL;
  try { u = new URL(trimmed); } catch { throw new HttpError(400, 'invalid_proxy', '代理地址格式无效，例如 socks5://user:pass@ip:port'); }
  if (!['socks5:', 'http:'].includes(u.protocol)) {
    throw new HttpError(400, 'invalid_proxy', '只支持 socks5:// 或 http:// 代理');
  }
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) {
    throw new HttpError(400, 'invalid_proxy', '代理地址不能包含路径或参数');
  }
  const portNum = Number(u.port);
  if (!u.port || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new HttpError(400, 'invalid_proxy', '请填写有效的代理端口（1–65535）');
  }
  try {
    await assertSafeUrl('http://' + u.host);
  } catch (e) {
    throw new HttpError(400, 'invalid_proxy', (e as Error).message);
  }
  const auth = u.username
    ? `${encodeURIComponent(decodeURIComponent(u.username))}${u.password ? ':' + encodeURIComponent(decodeURIComponent(u.password)) : ''}@`
    : '';
  const cleanUrl = `${u.protocol}//${auth}${u.hostname}:${portNum}`;
  const hostPlain = u.hostname.replace(/^\[|\]$/g, '');
  const label = (name || '').trim().slice(0, 60) || `${hostPlain}:${portNum}`;
  const saved = tx(() => {
    const existing = Number(one('SELECT COUNT(*) AS n FROM user_exit_nodes WHERE user_id = ?', userId)?.n || 0);
    if (existing >= MAX_USER_NODES) throw new HttpError(400, 'too_many_nodes', `每人最多保存 ${MAX_USER_NODES} 个私有节点`);
    const r = run(
      'INSERT INTO user_exit_nodes(user_id, name, kind, config_json, port, proxy_url, created_at) VALUES(?,?,?,?,?,?,?)',
      userId, label, 'direct', JSON.stringify({ server: hostPlain, port: String(portNum) }), null, cleanUrl, now(),
    );
    return { id: Number(r.lastInsertRowid) };
  });
  probeNodesInBackground(userId, [saved.id]);
  return saved;
}

export async function deleteUserNode(userId: number, id: number) {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'not_found');
  if (pendingNodeIds.has(id)) throw new HttpError(409, 'node_save_busy', '节点正在加载，请稍后重试');
  const row = one('SELECT id FROM user_exit_nodes WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw new HttpError(404, 'not_found');
  const nodeKey = 'usr:' + id;
  for (const b of all('SELECT acc_id FROM exit_bindings WHERE kind = ? AND node_id = ?', 'ais2', nodeKey)) {
    try { if (isExitEnabled()) await aistudio2.setAccountProxy(String(b.acc_id), ''); } catch {}
  }
  for (const b of all('SELECT acc_id FROM exit_bindings WHERE kind = ? AND node_id = ?', 'vertex', nodeKey)) {
    try { if (isExitEnabled() && vertex.vertexOn()) await vertex.setVertexProxy(String(b.acc_id), ''); } catch {}
  }
  const hadAgm = !!one('SELECT 1 FROM exit_bindings WHERE kind = ? AND node_id = ?', 'agm', nodeKey);
  run('DELETE FROM exit_bindings WHERE node_id = ?', nodeKey);
  run('DELETE FROM user_exit_nodes WHERE id = ? AND user_id = ?', id, userId);
  if (hadAgm) {
    await syncAgmUserExits(userId).catch(() => {});
  }
  syncUserNodesToMihomo();
  return { ok: true };
}

export function listUserNodes(userId: number) {
  return all('SELECT id, name, kind, config_json, port, purity_json, created_at FROM user_exit_nodes WHERE user_id = ? ORDER BY id', userId)
    .filter((r) => !pendingNodeIds.has(Number(r.id)))
    .map((r) => {
      let server = '';
      let purity: any = null;
      try { server = String(JSON.parse(String(r.config_json || '{}')).server || ''); } catch {}
      try { if (r.purity_json) purity = JSON.parse(String(r.purity_json)); } catch {}
      return { id: Number(r.id), nodeId: 'usr:' + r.id, name: String(r.name), kind: String(r.kind), server, port: r.port ? Number(r.port) : null, purity, created: Number(r.created_at) };
    });
}

const checkCooldown = new Map<number, number>();
export async function checkUserNodePurity(userId: number, id: number) {
  const prevAt = checkCooldown.get(userId) || 0;
  if (now() - prevAt < 5000) throw new HttpError(429, 'too_fast', '检测太频繁，请 5 秒后再试');
  checkCooldown.set(userId, now());
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'not_found');
  const row = one('SELECT id, proxy_url FROM user_exit_nodes WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw new HttpError(404, 'not_found');
  const purity = await checkProxyPurity(String(row.proxy_url));
  run('UPDATE user_exit_nodes SET purity_json = ? WHERE id = ? AND user_id = ?', JSON.stringify(purity), id, userId);
  return { id, purity };
}

// ---------- 用户侧出口分流总览与自助绑定 ----------
export async function getUserExits(userId: number) {
  const nodes = loadNodes();
  await fetchMihomoDelays(nodes);
  const byUrl = new Map(nodes.map((n) => [n.proxyUrl, n.id]));
  const savedAIS2 = loadSavedAIS2Bindings();

  const rawByEmail = new Map<string, { proxy?: string }>();
  if (aistudio2.aistudio2On()) {
    try {
      for (const a of await aistudio2.listRawAccounts()) {
        rawByEmail.set(a.id.toLowerCase(), a);
      }
    } catch {}
  }

  const pubCnt = new Map<string, number>();
  for (const a of all("SELECT email FROM aistudio2_accounts WHERE status = 'valid'")) {
    const em = String(a.email).trim().toLowerCase();
    const raw = rawByEmail.get(em);
    const nid = savedAIS2.get(em) || (raw?.proxy && byUrl.get(raw.proxy)) || '';
    if (nid && !nid.startsWith('usr:')) pubCnt.set(nid, (pubCnt.get(nid) || 0) + 1);
  }
  for (const r of all("SELECT b.node_id FROM exit_bindings b JOIN accounts a ON (a.auth_id = b.acc_id OR lower(a.email) = lower(b.acc_id)) WHERE b.kind = 'agm' AND a.backend = 'agm'")) {
    const nid = String(r.node_id || '');
    if (nid && !nid.startsWith('usr:')) pubCnt.set(nid, (pubCnt.get(nid) || 0) + 1);
  }
  const savedVertex = new Map<string, string>();
  for (const r of all("SELECT b.acc_id, b.node_id FROM exit_bindings b JOIN vertex_accounts v ON v.auth_id = b.acc_id WHERE b.kind = 'vertex'")) {
    const nid = String(r.node_id || '');
    savedVertex.set(String(r.acc_id), nid);
    if (nid && !nid.startsWith('usr:')) pubCnt.set(nid, (pubCnt.get(nid) || 0) + 1);
  }

  const userNodes = listUserNodes(userId);
  const myAgm = await agm.listUserAccounts(userId, { wake: false });
  const myAis2 = all('SELECT account_id, email, label, status FROM aistudio2_accounts WHERE owner_id = ? ORDER BY created_at', userId);
  const myVertex = vertex.vertexOn()
    ? all('SELECT auth_id, kind, project_id, client_email, key_tail, note, disabled FROM vertex_accounts WHERE owner_id = ? ORDER BY created_at', userId)
    : [];

  const agmAccounts = myAgm.list.map((c) => {
    const { nodeId } = getAgmAccountExitInfo(userId, c.id, c.email);
    return {
      id: c.id,
      kind: 'agm' as const,
      email: c.email,
      label: c.note || c.email || c.id,
      status: c.disabled ? 'disabled' : c.status === 'error' ? 'invalid' : 'valid',
      nodeId,
    };
  });

  const ais2Accounts = myAis2.map((a) => {
    const id = String(a.account_id);
    const em = String(a.email).trim().toLowerCase();
    const raw = rawByEmail.get(em);
    const nodeId = savedAIS2.get(em) || (raw?.proxy && byUrl.get(raw.proxy)) || '';
    return {
      id,
      kind: 'ais2' as const,
      email: em,
      label: String(a.label || a.email || id),
      status: String(a.status),
      nodeId,
    };
  });

  const vertexAccounts = myVertex.map((v) => {
    const id = String(v.auth_id);
    const label = String(v.note || v.project_id || v.client_email || (v.key_tail ? `API Key ···${v.key_tail}` : id));
    return {
      id,
      kind: 'vertex' as const,
      email: v.client_email ? String(v.client_email) : undefined,
      label,
      status: v.disabled ? 'disabled' : 'valid',
      nodeId: savedVertex.get(id) || '',
    };
  });

  return {
    enabled: isExitEnabled(),
    maxUserNodes: MAX_USER_NODES,
    vipQuota: Number(one('SELECT vip_quota FROM users WHERE id = ?', userId)?.vip_quota || 0),
    vipRate: 20,
    ...fun.peekWallet(userId),
    publicNodes: nodes.map((n) => ({
      id: n.id,
      name: n.name,
      airport: n.airport,
      ip: n.ip,
      delay: delayCache.has(n.id) ? delayCache.get(n.id)! : null,
      count: pubCnt.get(n.id) || 0,
      vip: !!n.vip,
    })),
    userNodes,
    accounts: [...agmAccounts, ...ais2Accounts, ...vertexAccounts],
  };
}

export async function bindUserAccount(userId: number, accId: string, nodeId: string, requestedKind?: string) {
  const cleanId = accId.trim();
  if (!cleanId) throw new HttpError(400, 'invalid_account', '缺少账号标识');

  const nodes = loadNodes();
  const proxyUrl = resolveProxyUrl(nodeId, nodes, userId);
  if (proxyUrl === null) throw new HttpError(400, 'invalid_node', '节点不存在或无权使用');
  if (nodeId && nodes.some((n) => n.id === nodeId && n.vip)) {
    const vq = Number(one('SELECT vip_quota FROM users WHERE id = ?', userId)?.vip_quota || 0);
    if (vq <= 0) throw new HttpError(400, 'vip_quota_empty', 'VIP 节点次数不足，请先前往游乐场用 20 🦴 兑换');
  }

  const normKind = requestedKind === 'agm' || requestedKind === 'cpa'
    ? 'agm'
    : requestedKind === 'ais2'
      ? 'ais2'
      : requestedKind === 'vertex'
        ? 'vertex'
        : null;

  // Vertex AI 凭证绑定（按 auth_id 与 owner_id 严格鉴权）
  if (normKind === 'vertex' || (!normKind && vertex.isManagedVertexFile(cleanId))) {
    const ownVtx = one('SELECT auth_id FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', cleanId, userId);
    if (!ownVtx) throw new HttpError(404, 'not_found', 'Vertex 凭证不存在或无权操作');
    if (isExitEnabled() && vertex.vertexOn()) {
      await vertex.setVertexProxy(cleanId, proxyUrl);
    }
    tx(() => {
      run("DELETE FROM exit_bindings WHERE kind = 'vertex' AND acc_id = ?", cleanId);
      if (nodeId) {
        run("INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES ('vertex', ?, ?, ?)", cleanId, nodeId, now());
      }
    });
    return { ok: true, kind: 'vertex', nodeId };
  }

  // 判定是否为小锅饭 AGM 凭证
  let agmRow = normKind !== 'ais2'
    ? one("SELECT auth_id, email FROM accounts WHERE owner_id = ? AND backend = 'agm' AND (auth_id = ? OR lower(email) = ?)", userId, cleanId, cleanId.toLowerCase())
    : undefined;
  if (!agmRow && normKind === 'agm') {
    const live = await agm.listUserAccounts(userId, { wake: true });
    const matched = live.byId.get(cleanId) || live.byEmail.get(cleanId.toLowerCase());
    if (matched) agmRow = { auth_id: matched.id, email: matched.email };
  }

  if (agmRow) {
    const authId = String(agmRow.auth_id);
    const email = String(agmRow.email || '').trim().toLowerCase();
    tx(() => {
      run("DELETE FROM exit_bindings WHERE kind = 'agm' AND (acc_id = ? OR lower(acc_id) = ?)", authId, email);
      if (nodeId) {
        run("INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES ('agm', ?, ?, ?)", authId, nodeId, now());
      }
    });
    await syncAgmUserExits(userId);
    return { ok: true, kind: 'agm', nodeId };
  }

  if (normKind === 'agm') {
    throw new HttpError(404, 'not_found', '个人凭证不存在或无权操作');
  }

  // AI Studio 2 账号绑定
  const own = one(
    'SELECT account_id, email, status FROM aistudio2_accounts WHERE (account_id = ? OR lower(email) = ?) AND owner_id = ?',
    cleanId, cleanId.toLowerCase(), userId,
  );
  if (!own) throw new HttpError(404, 'not_found', '账号不存在或无权操作');
  const email = String(own.email).trim().toLowerCase();
  if (isExitEnabled()) {
    try {
      await aistudio2.setAccountProxy(email, proxyUrl);
    } catch (e) {
      if (!(own.status !== 'valid' && e instanceof HttpError && e.status === 404)) throw e;
    }
  }
  tx(() => {
    run('DELETE FROM exit_bindings WHERE kind = ? AND (acc_id = ? OR lower(acc_id) = ?)', 'ais2', String(own.account_id), email);
    if (nodeId) {
      run('INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES (?, ?, ?, ?)', 'ais2', email, nodeId, now());
    }
  });
  return { ok: true, kind: 'ais2', nodeId };
}

// ---------- 管理员出口分流总览与批量调度 ----------
export async function getOverview() {
  const nodes = loadNodes();
  await fetchMihomoDelays(nodes);

  const byUrl = new Map(nodes.map((n) => [n.proxyUrl, n.id]));
  const savedAIS2 = loadSavedAIS2Bindings();
  const savedAgm = new Map<string, string>();
  for (const r of all("SELECT acc_id, node_id FROM exit_bindings WHERE kind = 'agm'")) {
    savedAgm.set(String(r.acc_id), String(r.node_id));
    savedAgm.set(String(r.acc_id).toLowerCase(), String(r.node_id));
  }

  const accounts: ExitAccount[] = [];
  const allAgm = await agm.listAllOwnedAccounts(true);
  for (const c of allAgm.list) {
    const nid = savedAgm.get(c.id) || (c.email ? savedAgm.get(c.email.toLowerCase()) : '') || '';
    accounts.push({
      kind: 'agm',
      id: c.id,
      email: c.email,
      label: c.email || c.note || c.id,
      active: !c.disabled,
      state: c.disabled ? 'disabled' : c.status === 'error' ? 'error' : 'ok',
      nodeId: nid,
    });
  }

  if (aistudio2.aistudio2On()) {
    try {
      const ownedEmails = new Set(all('SELECT lower(email) AS em FROM aistudio2_accounts').map((r) => String(r.em || '')));
      const list = await aistudio2.listRawAccounts();
      for (const a of list) {
        const em = a.id.trim().toLowerCase();
        if (!ownedEmails.has(em)) continue;
        const matched = savedAIS2.get(em) || (a.proxy && byUrl.get(a.proxy)) || '';
        accounts.push({
          kind: 'ais2',
          id: a.id,
          email: em,
          label: a.label || a.id,
          active: a.enabled,
          state: !a.enabled ? 'disabled' : (a.state === 'ready' || a.state === 'ok' ? 'ok' : a.state || 'ok'),
          nodeId: matched,
        });
      }
    } catch {}
  }

  if (vertex.vertexOn()) {
    const savedVtx = new Map<string, string>();
    for (const r of all("SELECT acc_id, node_id FROM exit_bindings WHERE kind = 'vertex'")) {
      savedVtx.set(String(r.acc_id), String(r.node_id));
    }
    for (const v of all('SELECT auth_id, project_id, client_email, key_tail, note, disabled, last_status FROM vertex_accounts ORDER BY created_at')) {
      const id = String(v.auth_id);
      const label = String(v.note || v.project_id || v.client_email || (v.key_tail ? `API Key ···${v.key_tail}` : id));
      accounts.push({
        kind: 'vertex',
        id,
        email: v.client_email ? String(v.client_email) : undefined,
        label,
        active: !v.disabled,
        state: v.disabled ? 'disabled' : v.last_status === 'error' ? 'error' : 'ok',
        nodeId: savedVtx.get(id) || '',
      });
    }
  }

  const agmCnt = new Map<string, number>();
  const ais2Cnt = new Map<string, number>();
  const vtxCnt = new Map<string, number>();
  for (const a of accounts) {
    if (!a.nodeId || a.nodeId.startsWith('usr:')) continue;
    const target = a.kind === 'agm' ? agmCnt : a.kind === 'vertex' ? vtxCnt : ais2Cnt;
    target.set(a.nodeId, (target.get(a.nodeId) || 0) + 1);
  }

  return {
    enabled: isExitEnabled(),
    nodes: nodes.map((n) => ({
      ...n,
      delay: delayCache.has(n.id) ? delayCache.get(n.id)! : null,
      agmCount: agmCnt.get(n.id) || 0,
      cpaCount: agmCnt.get(n.id) || 0,
      ais2Count: ais2Cnt.get(n.id) || 0,
      vertexCount: vtxCnt.get(n.id) || 0,
    })),
    accounts,
  };
}

export async function bindAccount(rawKind: string, id: string, nodeId: string) {
  const kind = rawKind === 'agm' || rawKind === 'cpa' ? 'agm' : rawKind === 'ais2' ? 'ais2' : rawKind === 'vertex' ? 'vertex' : null;
  if (!kind) throw new HttpError(400, 'invalid_kind');
  const cleanId = id.trim();
  const nodes = loadNodes();
  const proxyUrl = resolveProxyUrl(nodeId, nodes);
  if (proxyUrl === null) throw new HttpError(400, 'invalid_node', '节点不存在');

  if (kind === 'vertex') {
    const row = one('SELECT auth_id FROM vertex_accounts WHERE auth_id = ?', cleanId);
    if (!row) throw new HttpError(404, 'not_found', '未找到对应的 Vertex 凭证');
    if (isExitEnabled() && vertex.vertexOn()) {
      await vertex.setVertexProxy(cleanId, proxyUrl);
    }
    tx(() => {
      run("DELETE FROM exit_bindings WHERE kind = 'vertex' AND acc_id = ?", cleanId);
      if (nodeId) {
        run("INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES ('vertex', ?, ?, ?)", cleanId, nodeId, now());
      }
    });
    return { ok: true, nodeId };
  }

  if (kind === 'agm') {
    const row = one("SELECT auth_id, owner_id, email FROM accounts WHERE backend = 'agm' AND (auth_id = ? OR lower(email) = ?)", cleanId, cleanId.toLowerCase());
    if (!row || !row.owner_id) throw new HttpError(404, 'not_found', '未找到对应的小锅饭凭证');
    const authId = String(row.auth_id);
    const email = String(row.email || '').trim().toLowerCase();
    tx(() => {
      run("DELETE FROM exit_bindings WHERE kind = 'agm' AND (acc_id = ? OR lower(acc_id) = ?)", authId, email);
      if (nodeId) {
        run("INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES ('agm', ?, ?, ?)", authId, nodeId, now());
      }
    });
    await syncAgmUserExits(Number(row.owner_id));
    return { ok: true, nodeId };
  }

  const row = aistudio2.isAIS2(cleanId)
    ? one('SELECT account_id, email FROM aistudio2_accounts WHERE account_id = ?', cleanId)
    : one('SELECT account_id, email FROM aistudio2_accounts WHERE lower(email) = ?', cleanId.toLowerCase());
  const email = row ? String(row.email).trim().toLowerCase() : cleanId.toLowerCase();
  if (isExitEnabled()) {
    await aistudio2.setAccountProxy(email, proxyUrl);
  }
  if (row) {
    run('DELETE FROM exit_bindings WHERE kind = ? AND acc_id = ?', 'ais2', String(row.account_id));
  }
  if (nodeId) {
    run('INSERT OR REPLACE INTO exit_bindings (kind, acc_id, node_id, updated_at) VALUES (?, ?, ?, ?)', 'ais2', email, nodeId, now());
  } else {
    run('DELETE FROM exit_bindings WHERE kind = ? AND lower(acc_id) = ?', 'ais2', email);
  }
  return { ok: true, nodeId };
}

export async function setEnabled(enabled: boolean) {
  setSetting('exit_enabled', enabled ? '1' : '0');
  const nodes = loadNodes();
  const savedAIS2 = loadSavedAIS2Bindings();
  let synced = 0;
  for (const [email, nid] of savedAIS2) {
    const url = enabled ? (resolveProxyUrl(nid, nodes) || '') : '';
    try {
      await aistudio2.setAccountProxy(email, url);
      synced++;
    } catch {}
  }

  const agmOwners = all("SELECT DISTINCT owner_id FROM accounts WHERE backend = 'agm' AND owner_id IS NOT NULL");
  for (const r of agmOwners) {
    try {
      await syncAgmUserExits(Number(r.owner_id));
      synced++;
    } catch {}
  }

  if (vertex.vertexOn()) {
    for (const r of all("SELECT acc_id, node_id FROM exit_bindings WHERE kind = 'vertex'")) {
      const aid = String(r.acc_id || '');
      if (!vertex.isManagedVertexFile(aid)) continue;
      const url = enabled ? (resolveProxyUrl(String(r.node_id || ''), nodes) || '') : '';
      try {
        await vertex.setVertexProxy(aid, url);
        synced++;
      } catch {}
    }
  }
  return { ok: true, enabled, synced };
}

export async function autoDistribute(scope: 'all' | 'unbound' = 'all') {
  const ov = await getOverview();
  const pubNodes = ov.nodes.filter((n) => !n.vip);
  const healthy = pubNodes.filter((n) => n.delay === null || n.delay > 0);
  const pool = healthy.length ? healthy : pubNodes;
  if (!pool.length) throw new HttpError(400, 'no_nodes', '没有可用的公共节点');

  const counts = new Map<string, number>(pool.map((n) => [n.id, 0]));
  if (scope === 'unbound') {
    for (const a of ov.accounts) {
      if (a.nodeId && counts.has(a.nodeId)) counts.set(a.nodeId, counts.get(a.nodeId)! + 1);
    }
  }

  const targets = ov.accounts.filter((a) => a.active && (scope === 'all' ? !a.nodeId.startsWith('usr:') : !a.nodeId));
  let updated = 0;
  for (const a of targets) {
    let bestId = pool[0].id;
    let bestCnt = Infinity;
    for (const n of pool) {
      const cnt = counts.get(n.id) ?? 0;
      if (cnt < bestCnt) { bestCnt = cnt; bestId = n.id; }
    }
    await bindAccount(a.kind, a.id, bestId);
    counts.set(bestId, bestCnt + 1);
    updated++;
  }
  return { ok: true, updated };
}

export async function reapplyAccountProxy(email: string, userId?: number) {
  if (!isExitEnabled() || !email) return;
  if (userId != null) {
    await syncAgmUserExits(userId).catch(() => {});
  }
  const b = one("SELECT node_id FROM exit_bindings WHERE kind = 'ais2' AND lower(acc_id) = lower(?)", email);
  if (!b?.node_id) return;
  const nodes = loadNodes();
  const proxyUrl = resolveProxyUrl(String(b.node_id), nodes);
  if (proxyUrl) {
    try { await aistudio2.setAccountProxy(email, proxyUrl); } catch {}
  }
}
