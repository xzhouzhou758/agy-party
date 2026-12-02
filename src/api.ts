// 门户 Web JSON API 路由总控：小锅饭个人 AGM 凭证管理 + AI Studio 2 + 15 路出口代理 + 游乐场 + 共享浏览器 + 管理后台
import { basename, join } from 'node:path';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from './config.ts';
import { one, all, run, now, getSetting, setSetting, type Row } from './db.ts';
import { HttpError, sendJSON, readJSON, readBody, sha256, token, seal, unseal, str, clampInt, hashPassword, seal as sealBotKey } from './util.ts';
import { requireUser, requireAdmin, currentUser, devLogin, passwordLogin, changePassword, logout, setUserActive, syncDiscordUserNames, type User } from './auth.ts';
import { userRotation, fetchAIS2ModelIds, breakerState, resetBreaker } from './gateway.ts';
import { MODES, newSalt } from './routing.ts';
import { reasonText } from './reason.ts';
import { errText, activeCooldowns, type CooldownView } from './accerr.ts';
import { actionOf, clearAction } from './accaction.ts';
import { refreshQuota, storedQuota, normalizeTier, famView, famState, poolView, matchModelToPoolKey, sortPools, type QuotaPool, type QuotaIcon } from './quota.ts';
import { readZip, writeZip } from './zip.ts';
import { testModel } from './modeltest.ts';
import { wakeFor } from './autosleep.ts';
import { botAPISettings, fetchBotAPIModels, normalizeBotURL } from './botapi.ts';
import { chatStatus, chatModel, chatSource, chatPrompt, DEFAULT_PROMPT } from './botchat.ts';
import { kbList, kbAdd, kbDelete, kbFetch } from './kb.ts';
import * as site from './site.ts';
import { accountProblem, registerCommands, botStatus, connectInteractions, testMessage, postAnnouncement } from './bot.ts';
import { stockAdmin, setWatched } from './stock.ts';
import * as agm from './agm.ts';
import * as aistudio2 from './aistudio2.ts';
import * as autologin from './autologin.ts';
import { probeAppealedAccount, markAccountAppealed, nextAppealProbeAt } from './appealprobe.ts';
import * as vertex from './vertex.ts';
import * as extpool from './extpool.ts';
import * as browser from './browser.ts';
import * as exit from './exit.ts';
import { sfView, sfUpdate, sfTest } from './sf.ts';
import * as fun from './fun.ts';

type Handler = (req: IncomingMessage, res: ServerResponse, p: Record<string, string>, url: URL) => Promise<unknown> | unknown;
const routes: { method: string; re: RegExp; keys: string[]; h: Handler }[] = [];
function route(method: string, path: string, h: Handler) {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, h });
}

export async function handleAPI(req: IncomingMessage, res: ServerResponse, url: URL) {
  const method = req.method || 'GET';
  // 状态变更接口强制校验自定义 CSRF 头及同源 Origin
  if (method !== 'GET' && method !== 'HEAD') {
    if (req.headers['x-portal-csrf'] !== '1') throw new HttpError(403, 'csrf');
    if (req.headers.origin && req.headers.host) {
      try {
        if (new URL(String(req.headers.origin)).host !== req.headers.host) throw new HttpError(403, 'csrf_origin');
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(403, 'csrf_origin');
      }
    }
  }
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    const p: Record<string, string> = {};
    r.keys.forEach((k, i) => (p[k] = decodeURIComponent(m[i + 1])));
    const out = await r.h(req, res, p, url);
    if (!res.headersSent) sendJSON(res, 200, out ?? { ok: true });
    return;
  }
  throw new HttpError(404, 'not_found');
}

function dayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function maskProxy(u: string): string {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.username || x.password ? '••••@' : ''}${x.hostname}${x.port ? ':' + x.port : ''}`;
  } catch {
    return '••••';
  }
}

function anonLabel(authId: string): string {
  if (aistudio2.isAIS2(authId)) return aistudio2.ais2Anon(authId);
  const r = one('SELECT rowid AS n FROM accounts WHERE auth_id = ?', authId);
  return '#' + String(r?.n || 0).padStart(2, '0');
}

type AccState = {
  state: 'active' | 'cooldown' | 'error' | 'off';
  reason?: string;
  retryAt?: string | null;
  detail?: string;
  cooldowns: CooldownView[];
};

/** 归一化小锅饭凭证运行状态视图 */
function accState(c: agm.Cred | undefined): AccState {
  if (!c) return { state: 'error', reason: 'missing', cooldowns: [] };
  if (c.disabled) return { state: 'off', cooldowns: [] };
  const cds = activeCooldowns(c.cooldowns);
  const authCd = cds.find((x) => x.scope !== 'model');
  const retry = c.nextRetryAfter && Date.parse(c.nextRetryAfter) > Date.now() ? c.nextRetryAfter : authCd?.retryAt || null;
  const detail = (c.statusMessage ? errText(c.statusMessage, authCd?.status) : authCd?.text) || undefined;
  if (c.status === 'error' && !retry) return { state: 'error', reason: c.statusMessage || 'error', detail: detail || '异常', cooldowns: cds };
  if (retry || c.unavailable) return { state: 'cooldown', reason: c.statusMessage || '', retryAt: retry, detail, cooldowns: cds };
  return { state: 'active', cooldowns: cds };
}

/** 提取账号上一次遇到的 Google 403 错误描述 */
function forbiddenOf(row: Row, cred?: agm.Cred): string | null {
  const qe = String(row.quota_err || '');
  if (/\b403\b/.test(qe)) return qe;
  const ar = String(row.auto_disabled_reason || '');
  if (row.auto_disabled_at && /^403\b/.test(ar)) return ar;
  if (cred && (cred.banned || cred.validationBlocked) && cred.statusMessage) return cred.statusMessage.slice(0, 200);
  return null;
}

/** 解析账号出口绑定的友好名称或脱敏代理地址 */
function formatAgmExitProxy(userId: number, authId: string, email: string): { nodeId: string; proxy: string | null } {
  const info = exit.getAgmAccountExitInfo(userId, authId, email);
  if (!info.nodeId || !info.proxyUrl) return { nodeId: info.nodeId || '', proxy: null };
  if (info.nodeId.startsWith('usr:')) {
    const row = one('SELECT name FROM user_exit_nodes WHERE id = ? AND user_id = ?', Number(info.nodeId.slice(4)), userId);
    return { nodeId: info.nodeId, proxy: row?.name ? String(row.name) : maskProxy(info.proxyUrl) };
  }
  const pub = exit.loadNodes().find((n) => n.id === info.nodeId);
  return { nodeId: info.nodeId, proxy: pub ? pub.name : maskProxy(info.proxyUrl) };
}

/** 构造前端凭证卡片所需的完整 JSON 视图 */
function accountView(
  row: Row,
  cred: agm.Cred | undefined,
  userId: number,
  savedCredMap?: Map<string, autologin.SavedCredentialMeta>,
) {
  const q = cred?.quota || storedQuota(row);
  const pools = poolView(q);
  const email = cred?.email || String(row.email || '');
  const exitView = formatAgmExitProxy(userId, String(row.auth_id), email);
  const savedCred = email
    ? (savedCredMap ? savedCredMap.get(email.trim().toLowerCase()) || null : autologin.getSavedCredentialMeta(userId, email))
    : null;
  return {
    id: String(row.auth_id),
    name: cred?.note || String(row.note || ''),
    email,
    tier: normalizeTier(q?.tier),
    active: !!cred && !cred.disabled,
    createdAt: Number(row.created_at) || 0,
    asleep: !!row.sleep_at,
    proxy: exitView.proxy,
    nodeId: exitView.nodeId,
    ...accState(cred),
    quota: q ? {
      credits: q.credits,
      groups: q.groups,
      windows: q.windows || null,
      pools,
      argon: q.argon ?? null,
      fams: famView(q),
      argonState: famState(q, 'argon'),
      carbonState: famState(q, 'carbon'),
      claude55: !!q.claude55,
    } : null,
    quotaAt: row.quota_at || null,
    quotaErr: row.quota_err || null,
    forbidden: forbiddenOf(row, cred),
    problem: accountProblem(row, cred),
    autoOff: row.auto_disabled_at ? { at: Number(row.auto_disabled_at), reason: String(row.auto_disabled_reason || '') } : null,
    appealedAt: row.appealed_at ? Number(row.appealed_at) : null,
    appealCheckedAt: row.appeal_checked_at ? Number(row.appeal_checked_at) : null,
    appealReleasedAt: row.appeal_released_at ? Number(row.appeal_released_at) : null,
    appealCheckErr: row.appeal_check_err ? String(row.appeal_check_err) : null,
    appealNextProbeAt: (!cred || cred.disabled) ? nextAppealProbeAt(row) : null,
    savedCred,
    action: actionOf(row),
  };
}

/** 校验并获取当前用户名下的有效 AGM 凭证（排除历史旧 CPA 遗留记录） */
async function ownAgmAccount(user: User, id: string): Promise<{ row: Row; cred: agm.Cred }> {
  const creds = await agm.listUserAccounts(user.id, { wake: true });
  const cred = creds.byId.get(id);
  if (!cred) throw new HttpError(404, 'not_found', '未找到该个人凭证');
  const row = one("SELECT * FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", id, user.id);
  if (!row) throw new HttpError(404, 'not_found', '未找到该个人凭证');
  return { row, cred };
}

/** 统计单号最近 20 次请求成败条与总次数 */
function requestStrip(authId: string) {
  const recent = all('SELECT result FROM usage WHERE auth_id = ? ORDER BY ts DESC, id DESC LIMIT 20', authId)
    .map((r) => (r.result === 'ok' ? 1 : 0))
    .reverse();
  const t = one("SELECT SUM(result = 'ok') AS ok, SUM(result != 'ok') AS bad, MAX(ts) AS last_used FROM usage WHERE auth_id = ?", authId);
  return { recent, lastUsed: t?.last_used ?? null, ok: Number(t?.ok || 0), fail: Number(t?.bad || 0) };
}

/** 统计单号 5 小时 / 今日 / 7 天 / 累计 Token 消耗（按动态共享配额桶归集） */
function tokenUse(authId: string, activePools: ReadonlyArray<QuotaPool> = []) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const tok = 'COALESCE(total_tok, COALESCE(in_tok,0) + COALESCE(out_tok,0) + COALESCE(reasoning_tok,0))';
  const r = one(
    `SELECT SUM(CASE WHEN ts >= ? THEN ${tok} END) AS h5,
            SUM(CASE WHEN ts >= ? THEN ${tok} END) AS today,
            SUM(CASE WHEN ts >= ? THEN ${tok} END) AS week,
            SUM(${tok}) AS total
     FROM usage WHERE auth_id = ?`,
    now() - 5 * 3600e3, midnight.getTime(), now() - 7 * 86400e3, authId,
  );
  const fam = { gemini: { h5: 0, week: 0 }, claude: { h5: 0, week: 0 }, argon: { h5: 0, week: 0 }, carbon: { h5: 0, week: 0 } };
  const pools: Record<string, { h5: number; week: number }> = {};
  for (const p of activePools) pools[p.key] = { h5: 0, week: 0 };

  for (const x of all(
    `SELECT COALESCE(NULLIF(requested_model,''), NULLIF(model,''), '') AS m,
            SUM(CASE WHEN ts >= ? THEN ${tok} END) AS h5,
            SUM(${tok}) AS week
     FROM usage WHERE auth_id = ? AND ts >= ? GROUP BY m`,
    now() - 5 * 3600e3, authId, now() - 7 * 86400e3,
  )) {
    const m = String(x.m || '');
    const h5 = Number(x.h5 || 0);
    const week = Number(x.week || 0);
    const lo = m.toLowerCase();
    const fk: 'gemini' | 'claude' | 'argon' | 'carbon' = lo.includes('argon')
      ? 'argon'
      : lo.includes('carbon')
        ? 'carbon'
        : lo.includes('claude') || lo.includes('gpt')
          ? 'claude'
          : 'gemini';
    fam[fk].h5 += h5;
    fam[fk].week += week;

    const pk = matchModelToPoolKey(m, activePools) || (fk === 'carbon' ? 'gemini' : fk);
    if (!pools[pk]) pools[pk] = { h5: 0, week: 0 };
    pools[pk].h5 += h5;
    pools[pk].week += week;
  }
  return { h5: Number(r?.h5 || 0), today: Number(r?.today || 0), week: Number(r?.week || 0), total: Number(r?.total || 0), pools, fam };
}

// ============================================================================
// 公开配置与登录鉴权路由
// ============================================================================
const HAS_LOGO = existsSync(new URL('../public/logo.jpg', import.meta.url));
route('GET', '/api/config', (req) => ({
  devLogin: config.devLogin,
  discord: site.discordReady(),
  setup: !site.setupDone(),
  logo: HAS_LOGO,
  signedIn: !!currentUser(req),
  agm: true,
  aistudio2: aistudio2.aistudio2On(),
  autologinEnabled: autologin.autologinOn(),
  vertex: vertex.vertexOn(),
  externalPool: extpool.externalPoolOn(),
  browserEnabled: browser.browserOn(),
}));

route('POST', '/api/login', async (req, res) => {
  passwordLogin(req, res, await readJSON(req));
  return { ok: true };
});

route('POST', '/api/dev-login', async (req, res) => {
  await devLogin(req, res, await readJSON(req));
  return { ok: true };
});

route('POST', '/api/logout', (req, res) => {
  logout(req, res);
  return { ok: true };
});

route('POST', '/api/setup', async (req) => {
  const b = await readJSON(req);
  if (!site.checkSetupToken(String(b.token || ''))) throw new HttpError(403, 'invalid_setup_token');
  const admin = String(b.adminDiscordId || '').trim();
  if (!/^\d{5,25}$/.test(admin)) throw new HttpError(400, 'invalid_admin_id');
  try {
    site.updateSite({ ...b, adminIds: [...new Set([...String(site.siteView().adminIds).split(',').filter(Boolean), admin])].join(',') });
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  if (!site.discordReady()) throw new HttpError(400, 'discord_incomplete');
  site.finishSetup();
  return { ok: true, redirectURI: site.discord().redirectURI };
});

// ============================================================================
// 个人中心（/api/me）与旧凭证兜底导出
// ============================================================================
route('GET', '/api/me', (req) => {
  const u = requireUser(req) as User & { username?: string | null };
  const defPool = u.default_pool === 'aistudio2' && aistudio2.aistudio2On()
    ? 'aistudio2'
    : u.default_pool === 'vertex' && vertex.vertexOn()
      ? 'vertex'
      : u.default_pool === 'external' && extpool.externalPoolOn()
        ? 'external'
        : 'private';
  return {
    id: u.id,
    name: u.name,
    handle: u.handle,
    discordId: u.discord_id,
    username: u.username || null,
    role: u.role,
    realRole: currentUser(req)?.role || u.role,
    defaultPool: defPool,
    rotation: userRotation(u.id).mode,
    inputLimit: u.input_limit ?? null,
    autoSleep: !!u.auto_sleep,
    ais2Slim: (u.ais2_slim ?? 1) !== 0,
    ais2Strategy: aistudio2.normalizeStrategy(u.ais2_strategy),
    oldAccounts: Number(one("SELECT COUNT(*) AS n FROM accounts WHERE owner_id = ? AND (backend IS NULL OR backend != 'agm')", u.id)?.n || 0),
    ais2Models: (() => {
      try {
        const a = u.ais2_models ? JSON.parse(String(u.ais2_models)) : null;
        return Array.isArray(a) && a.length ? a : null;
      } catch {
        return null;
      }
    })(),
    baseURL: (site.publicURL() || '') + '/v1',
  };
});

route('PATCH', '/api/me', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  if (
    b.defaultPool === undefined &&
    b.rotation === undefined &&
    b.inputLimit === undefined &&
    b.autoSleep === undefined &&
    b.ais2Slim === undefined &&
    b.ais2Models === undefined &&
    b.ais2Strategy === undefined
  ) {
    throw new HttpError(400, 'invalid_body');
  }
  if (b.defaultPool !== undefined) {
    if (
      b.defaultPool !== 'private' &&
      !(b.defaultPool === 'aistudio2' && aistudio2.aistudio2On()) &&
      !(b.defaultPool === 'vertex' && vertex.vertexOn()) &&
      !(b.defaultPool === 'external' && extpool.externalPoolOn())
    ) {
      throw new HttpError(400, 'invalid_pool', '请选择有效的账号池（小锅饭 / AI Studio / Vertex AI / 嫖一点）');
    }
    run('UPDATE users SET default_pool = ? WHERE id = ?', b.defaultPool, u.id);
  }
  if (b.inputLimit !== undefined) {
    if (b.inputLimit !== null && !(Number.isInteger(b.inputLimit) && b.inputLimit >= 1000 && b.inputLimit <= 10_000_000)) {
      throw new HttpError(400, 'invalid_input_limit');
    }
    run('UPDATE users SET input_limit = ? WHERE id = ?', b.inputLimit, u.id);
  }
  if (b.autoSleep !== undefined) {
    if (typeof b.autoSleep !== 'boolean') throw new HttpError(400, 'invalid');
    run('UPDATE users SET auto_sleep = ? WHERE id = ?', b.autoSleep ? 1 : 0, u.id);
    if (!b.autoSleep) await wakeFor(u.id);
  }
  if (b.ais2Slim !== undefined) {
    if (typeof b.ais2Slim !== 'boolean') throw new HttpError(400, 'invalid');
    run('UPDATE users SET ais2_slim = ? WHERE id = ?', b.ais2Slim ? 1 : 0, u.id);
  }
  if (b.ais2Strategy !== undefined) {
    if (!aistudio2.AIS2_STRATEGIES.includes(b.ais2Strategy)) {
      throw new HttpError(400, 'invalid_ais2_strategy', '请选择有效的 AI Studio 调度模式（轮询 / 单号优先）');
    }
    run('UPDATE users SET ais2_strategy = ? WHERE id = ?', b.ais2Strategy, u.id);
  }
  if (b.ais2Models !== undefined) {
    if (b.ais2Models === null) {
      run('UPDATE users SET ais2_models = NULL WHERE id = ?', u.id);
    } else if (Array.isArray(b.ais2Models)) {
      const clean = [...new Set(b.ais2Models.map((x: unknown) => String(x || '').trim()).filter((x: string) => x.length > 0 && x.length <= 120))].slice(0, 200);
      run('UPDATE users SET ais2_models = ? WHERE id = ?', clean.length ? JSON.stringify(clean) : null, u.id);
    } else {
      throw new HttpError(400, 'invalid_models');
    }
  }
  if (b.rotation !== undefined) {
    if (!MODES.includes(b.rotation)) throw new HttpError(400, 'invalid_rotation');
    run('UPDATE users SET rotation_mode = ? WHERE id = ?', b.rotation, u.id);
  }
  return { ok: true };
});

route('POST', '/api/me/password', async (req) => {
  requireUser(req);
  const body = await readJSON(req);
  changePassword(req, body?.currentPassword, checkNewPassword(body?.newPassword));
  return { ok: true };
});

route('POST', '/api/me/sessions/reset', (req) => {
  const u = requireUser(req);
  run('UPDATE users SET session_salt = ? WHERE id = ?', newSalt(), u.id);
  return { ok: true };
});

// 历史旧 CPA 凭证文件只读导出（当宿主机保留 /cpa-auths 目录时可用，无目录则友好提示）
route('POST', '/api/me/export-accounts', async (req, res) => {
  const u = requireUser(req);
  const b = req.headers['content-type']?.includes('json') ? await readJSON(req) : {};
  const rows = all("SELECT auth_id FROM accounts WHERE owner_id = ? AND (backend IS NULL OR backend != 'agm') ORDER BY created_at", u.id);
  if (!rows.length) throw new HttpError(404, 'no_old_accounts', '你名下没有可导出的历史旧凭证');
  const files: { name: string; data: Buffer }[] = [];
  for (const row of rows) {
    try {
      const safeName = basename(String(row.auth_id || ''));
      if (!safeName || safeName === '.' || safeName === '..' || !safeName.endsWith('.json')) continue;
      const fp = join('/cpa-auths', safeName);
      if (!existsSync(fp) || !lstatSync(fp).isFile()) continue;
      const j = JSON.parse(readFileSync(fp, 'utf8'));
      if (!j || typeof j !== 'object' || Array.isArray(j)) continue;
      delete j.proxy_url; delete j.disabled; delete j.priority; delete j.prefix; delete j.base_url; delete j.headers;
      files.push({ name: safeName, data: Buffer.from(JSON.stringify(j, null, 2)) });
    } catch {}
  }
  if (!files.length) {
    throw new HttpError(503, 'old_auths_unmounted', '历史旧凭证库暂未挂载，请在「我的凭证」通过 OAuth 或 Refresh Token 重新添加');
  }
  const day = new Date().toISOString().slice(0, 10);
  const zip = b?.format === 'zip' || (b?.format !== 'json' && files.length > 1);
  const out = zip ? writeZip(files) : files.length === 1 ? files[0].data : Buffer.from(JSON.stringify(files.map((f) => JSON.parse(f.data.toString())), null, 2));
  const fname = zip ? `xgf-old-credentials-${day}.zip` : files.length === 1 ? files[0].name : `xgf-old-credentials-${day}.json`;
  res.writeHead(200, {
    'Content-Type': zip ? 'application/zip' : 'application/json',
    'Content-Disposition': `attachment; filename="${fname.replace(/[^\w.@+-]/g, '_')}"`,
    'Content-Length': out.length,
    'Cache-Control': 'no-store',
  });
  res.end(out);
});

// ============================================================================
// 站内公告与买号渠道推荐
// ============================================================================
function annView(r: Row) {
  return { id: r.id, title: r.title, body: r.body, level: r.level, pinned: !!r.pinned, created: r.created_at, updated: r.updated_at };
}
route('GET', '/api/announcements', (req) => {
  const u = requireUser(req);
  const list = all('SELECT * FROM announcements ORDER BY pinned DESC, id DESC LIMIT 50').map(annView);
  const seen = Number(one('SELECT ann_seen FROM users WHERE id = ?', u.id)?.ann_seen || 0);
  return { list, seen, unread: list.filter((a) => a.id > seen).length };
});
route('POST', '/api/announcements/seen', (req) => {
  const u = requireUser(req);
  const top = Number(one('SELECT MAX(id) AS m FROM announcements')?.m || 0);
  run('UPDATE users SET ann_seen = ? WHERE id = ?', top, u.id);
  return { seen: top };
});
function annBody(b: any) {
  const title = str(b.title, 100), body = str(b.body, 5000);
  if (!title) throw new HttpError(400, 'invalid_title', '请填写公告标题');
  if (b.level !== undefined && b.level !== 'info' && b.level !== 'important') throw new HttpError(400, 'invalid');
  return { title, body, level: b.level === 'important' ? 'important' : 'info', pinned: b.pinned ? 1 : 0 };
}
route('POST', '/api/admin/announcements', async (req) => {
  const u = requireAdmin(req);
  const b = await readJSON(req);
  const a = annBody(b);
  const r = run('INSERT INTO announcements(title, body, level, pinned, author_id, created_at, updated_at) VALUES(?,?,?,?,?,?,?)',
    a.title, a.body, a.level, a.pinned, u.id, now(), now());
  let discord: boolean | null = null;
  if (b.discord === true) discord = await postAnnouncement(a.title, a.body, site.publicURL() ? site.publicURL() + '/' : '');
  return { ...annView(one('SELECT * FROM announcements WHERE id = ?', r.lastInsertRowid)!), discord };
});
route('PATCH', '/api/admin/announcements/:id', async (req, _res, p) => {
  requireAdmin(req);
  const id = Number(p.id);
  const cur = one('SELECT * FROM announcements WHERE id = ?', id);
  if (!cur) throw new HttpError(404, 'not_found');
  const b = await readJSON(req);
  const a = annBody({ title: cur.title, body: cur.body, level: cur.level, pinned: !!cur.pinned, ...b });
  run('UPDATE announcements SET title = ?, body = ?, level = ?, pinned = ?, updated_at = ? WHERE id = ?', a.title, a.body, a.level, a.pinned, now(), id);
  return annView(one('SELECT * FROM announcements WHERE id = ?', id)!);
});
route('DELETE', '/api/admin/announcements/:id', (req, _res, p) => {
  requireAdmin(req);
  run('DELETE FROM announcements WHERE id = ?', Number(p.id));
  return { ok: true };
});

type Shop = { name: string; url: string; note: string };
function shopLinks(): Shop[] {
  try { return JSON.parse(getSetting('shop_links') || '[]'); } catch { return []; }
}
route('GET', '/api/admin/shops', (req) => {
  requireAdmin(req);
  return shopLinks();
});
route('PUT', '/api/admin/shops', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  if (!Array.isArray(b.shops) || b.shops.length > 50) throw new HttpError(400, 'invalid_shops');
  const out: Shop[] = b.shops.map((x: any) => {
    const url = String(x?.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 500) throw new HttpError(400, 'invalid_url');
    return { name: str(x?.name, 40) || new URL(url).hostname, url, note: str(x?.note, 80) };
  });
  setSetting('shop_links', JSON.stringify(out));
  return { shops: out };
});

// ============================================================================
// 仪表盘总览（/api/overview：同时聚合小锅饭 AGM 仪表盘与 AI Studio 2 统计）
// ============================================================================
const AIS2_MODELS_ORDER = [
  'gemini-4-argon',
  'gemini-4-carbon',
  'gemini-4-hydrogen',
  'gemini-3.1-pro-preview',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

type TierRule = { req: number | null; tok: number | null; unknown?: boolean } | null;
const AIS2_TIER_QUOTA: Record<'FREE' | 'PRO' | 'ULTRA', Record<string, TierRule>> = {
  FREE: {
    'gemini-4-argon': null,
    'gemini-4-carbon': null,
    'gemini-4-hydrogen': { req: 50, tok: 10_000_000 },
    'gemini-3.1-pro-preview': null,
    'gemini-3.8-flash': { req: 50, tok: 5_000_000 },
    'gemini-3.6-flash': { req: 50, tok: 5_000_000 },
    'gemini-3-flash-preview': { req: 50, tok: 5_000_000 },
    'gemini-3.5-flash-lite': { req: 50, tok: 5_000_000 },
    'gemini-3.1-flash-lite': { req: 50, tok: 5_000_000 },
  },
  PRO: {
    'gemini-4-argon': { req: 50, tok: 15_000_000 },
    'gemini-4-carbon': null,
    'gemini-4-hydrogen': { req: 100, tok: 25_000_000 },
    'gemini-3.1-pro-preview': { req: 50, tok: 13_000_000 },
    'gemini-3.8-flash': { req: 150, tok: 25_000_000 },
    'gemini-3.6-flash': { req: 150, tok: 25_000_000 },
    'gemini-3-flash-preview': { req: 150, tok: 25_000_000 },
    'gemini-3.5-flash-lite': { req: 150, tok: 25_000_000 },
    'gemini-3.1-flash-lite': { req: 150, tok: 25_000_000 },
  },
  ULTRA: {
    'gemini-4-argon': { req: 200, tok: null },
    'gemini-4-carbon': { req: 200, tok: null },
    'gemini-4-hydrogen': { req: null, tok: null, unknown: true },
    'gemini-3.1-pro-preview': { req: 100, tok: null },
    'gemini-3.8-flash': { req: 200, tok: null },
    'gemini-3.6-flash': { req: 200, tok: null },
    'gemini-3-flash-preview': { req: 200, tok: null },
    'gemini-3.5-flash-lite': { req: 200, tok: null },
    'gemini-3.1-flash-lite': { req: 200, tok: null },
  },
};

function quotaPeriodStart(t = now()): number {
  const bj = t + 8 * 3600e3;
  const dayStartBj = bj - (bj % 86400e3);
  let resetBj = dayStartBj + 16 * 3600e3;
  if (bj < resetBj) resetBj -= 86400e3;
  return resetBj - 8 * 3600e3;
}

function normQuotaModel(raw: string): string {
  let m = String(raw || '').trim().toLowerCase().replace(/^models\//, '');
  m = m.replace(/\([^)]*\)$/, '').replace(/-(?:minimal|low|medium|high|xhigh|extra[_-]high|max)(?:-search)?$/, '').replace(/-search$/, '').trim();
  return m;
}

type DashStatus = 'ok' | 'cooldown' | 'banned' | 'disabled';
type FamW = { frac: number; reset: string | null } | null;

/** 生成小锅饭 AGM 个人凭证仪表盘视图（动态共享配额桶水位 + 状态点阵 + 最近请求） */
function buildAgmDashboard(u: User, c: agm.Creds) {
  const admin = u.role === 'admin';
  const rows = (admin
    ? all("SELECT * FROM accounts WHERE backend = 'agm' ORDER BY created_at")
    : all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", u.id)
  ).filter((r) => c.byId.has(String(r.auth_id)));

  const t = Date.now();
  const counts = { total: 0, ok: 0, cooldown: 0, banned: 0, disabled: 0 };
  const dots: { id: string; email: string; status: DashStatus; reason: string; mine: boolean }[] = [];
  const famKeys = ['gemini', 'claude', 'argon', 'carbon'] as const;
  const acc = Object.fromEntries(famKeys.map((k) => [k, { total: 0, withQuota: 0, h5: [] as number[], week: [] as number[], earliest: null as number | null }]));
  type DynPoolAcc = {
    key: string;
    label: string;
    icon: QuotaIcon;
    desc: string | null;
    models: Map<string, string>;
    total: number;
    withQuota: number;
    h5: number[];
    week: number[];
    earliest: number | null;
  };
  const dynAcc = new Map<string, DynPoolAcc>();
  const live = (b: FamW): FamW => (b ? (b.reset && Date.parse(b.reset) <= t ? { frac: 1, reset: null } : b) : null);

  for (const r of rows) {
    const cred = c.byId.get(String(r.auth_id))!;
    const s = accState(cred);
    const prob = accountProblem(r, cred);
    const status: DashStatus = cred.disabled ? 'disabled' : prob || s.state === 'error' ? 'banned' : s.state === 'cooldown' ? 'cooldown' : 'ok';
    counts.total++;
    counts[status]++;
    dots.push({ id: String(r.auth_id), email: cred.email || String(r.email || ''), status, reason: prob?.label || s.detail || '', mine: r.owner_id === u.id });
    if (status === 'disabled' || status === 'banned') continue;

    const q = cred.quota || storedQuota(r);
    const F = famView(q, t);
    for (const k of famKeys) {
      const f = F[k];
      if (!f) continue;
      const A = acc[k], h5 = live(f.h5), wk = live(f.week);
      A.total++;
      if (h5) A.h5.push(h5.frac);
      if (wk) A.week.push(wk.frac);
      const empty = [h5, wk].filter((b) => b && b.frac <= 0) as { frac: number; reset: string | null }[];
      if (!empty.length) { A.withQuota++; continue; }
      const back = empty.map((b) => (b.reset ? Date.parse(b.reset) : NaN)).filter(Number.isFinite);
      if (back.length) {
        const b = Math.max(...back);
        if (A.earliest == null || b < A.earliest) A.earliest = b;
      }
    }

    for (const p of poolView(q, t)) {
      let D = dynAcc.get(p.key);
      if (!D) {
        D = { key: p.key, label: p.label, icon: p.icon, desc: p.desc, models: new Map(), total: 0, withQuota: 0, h5: [], week: [], earliest: null };
        dynAcc.set(p.key, D);
      } else {
        if (!D.desc && p.desc) D.desc = p.desc;
      }
      for (const mn of p.models) {
        const mk = mn.toLowerCase();
        if (!D.models.has(mk)) D.models.set(mk, mn);
      }
      const h5 = live(p.h5), wk = live(p.week);
      D.total++;
      if (h5) D.h5.push(h5.frac);
      if (wk) D.week.push(wk.frac);
      const empty = [h5, wk].filter((b) => b && b.frac <= 0) as { frac: number; reset: string | null }[];
      if (!empty.length) { D.withQuota++; continue; }
      const back = empty.map((b) => (b.reset ? Date.parse(b.reset) : NaN)).filter(Number.isFinite);
      if (back.length) {
        const b = Math.max(...back);
        if (D.earliest == null || b < D.earliest) D.earliest = b;
      }
    }
  }

  const avg = (l: number[]) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : null);
  const fam = Object.fromEntries(famKeys.map((k) => {
    const A = acc[k];
    return [k, { total: A.total, withQuota: A.withQuota, h5: avg(A.h5), week: avg(A.week), earliest: A.earliest == null ? null : new Date(A.earliest).toISOString() }];
  }));
  const pools = sortPools([...dynAcc.values()]).map((D) => ({
    key: D.key,
    label: D.label,
    icon: D.icon,
    desc: D.desc,
    models: [...D.models.values()],
    total: D.total,
    withQuota: D.withQuota,
    h5: avg(D.h5),
    week: avg(D.week),
    earliest: D.earliest == null ? null : new Date(D.earliest).toISOString(),
  }));

  const recent = all(
    `SELECT ts, auth_id, owner_id, COALESCE(requested_model, model) AS model, status, result, reason, latency_ms, COALESCE(cpa_ttft_ms, ttfb_ms) AS ttft
     FROM usage WHERE pool = 'private' ${admin ? '' : 'AND user_id = ' + Number(u.id)}
     ORDER BY ts DESC, id DESC LIMIT 30`,
  ).reverse().map((r) => ({
    ts: Number(r.ts),
    account: r.auth_id ? (admin || r.owner_id === u.id ? (c.byId.get(String(r.auth_id))?.email || String(one('SELECT email FROM accounts WHERE auth_id = ?', r.auth_id)?.email || '')) : anonLabel(String(r.auth_id))) : '',
    model: String(r.model || ''),
    status: Number(r.status),
    failed: r.result !== 'ok',
    error: r.result !== 'ok' ? String(r.reason || r.result || '') : '',
    ttft: r.ttft == null ? null : Number(r.ttft),
    latency: Number(r.latency_ms) || null,
  }));

  return { scope: admin ? 'all' : 'mine', counts, fam, pools, dots, recent };
}

route('GET', '/api/overview', async (req) => {
  const u = requireUser(req);
  const admin = u.role === 'admin';
  const since = dayStart();

  // 小锅饭 AGM 凭证快照（免唤醒休眠子进程）
  const myAgm = await agm.listUserAccounts(u.id, { wake: false });
  const dashCreds = admin ? await agm.listAllOwnedAccounts(true) : myAgm;
  const potTodayRow = one(
    `SELECT COUNT(*) AS n, SUM(result = 'ok') AS ok, SUM(COALESCE(total_tok,0)) AS tok
     FROM usage WHERE user_id = ? AND pool = 'private' AND ts >= ?`,
    u.id, since,
  );

  // AI Studio 2 & Vertex AI 数据聚合
  const mineAccs = aistudio2.listFor(u.id);
  const validMine = mineAccs.filter((a: any) => a.status === 'valid' && a.enabled !== false).length;
  const myVertex = vertex.vertexOn() ? all('SELECT auth_id, disabled FROM vertex_accounts WHERE owner_id = ?', u.id) : [];
  const vtxTodayRow = vertex.vertexOn()
    ? one(
      `SELECT COUNT(*) AS n, SUM(result = 'ok') AS ok, SUM(COALESCE(total_tok,0)) AS tok
       FROM usage WHERE user_id = ? AND pool = 'vertex' AND ts >= ?`,
      u.id, since,
    )
    : null;
  const keysCount = Number(one('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL', u.id)?.n || 0);
  const exitData = await exit.getUserExits(u.id).catch(() => null);
  const exitMap = new Map<string, string>((exitData?.accounts || []).map((x: any) => [x.id, x.nodeId || '']));
  const nodeName = new Map<string, string>();
  for (const n of exitData?.publicNodes || []) nodeName.set(n.id, n.name);
  for (const n of exitData?.userNodes || []) nodeName.set(n.nodeId, n.name);
  const boundCount = mineAccs.filter((a: any) => !!exitMap.get(a.id)).length
    + myAgm.list.filter((c) => !!exitMap.get(c.id)).length
    + myVertex.filter((v) => !!exitMap.get(String(v.auth_id))).length;

  const myToday = one(
    `SELECT COUNT(*) AS n, SUM(result = 'ok') AS ok, SUM(COALESCE(in_tok,0)) AS in_t, SUM(COALESCE(out_tok,0) + COALESCE(reasoning_tok,0)) AS out_t,
     SUM(COALESCE(total_tok,0)) AS tok, AVG(CASE WHEN result='ok' THEN latency_ms END) AS avg_lat, AVG(CASE WHEN result='ok' THEN COALESCE(cpa_ttft_ms, ttfb_ms) END) AS avg_ttft
     FROM usage WHERE user_id = ? AND ts >= ?`,
    u.id, since,
  );

  const tzMs = 8 * 3600e3;
  const hours = Array.from({ length: 24 }, () => ({ ok: 0, err: 0, tok: 0 }));
  for (const r of all(
    `SELECT CAST((ts + ?) / 3600000 AS INTEGER) % 24 AS h, SUM(result='ok') AS ok, SUM(result!='ok') AS err, SUM(COALESCE(total_tok,0)) AS tok
     FROM usage WHERE user_id = ? AND ts >= ? GROUP BY h`,
    tzMs, u.id, since,
  )) {
    const h = Number(r.h);
    if (h >= 0 && h < 24) hours[h] = { ok: Number(r.ok || 0), err: Number(r.err || 0), tok: Number(r.tok || 0) };
  }

  const models = all(
    `SELECT COALESCE(NULLIF(requested_model,''), NULLIF(model,''), '—') AS m, COUNT(*) AS req, SUM(result='ok') AS ok, SUM(COALESCE(total_tok,0)) AS tok
     FROM usage WHERE user_id = ? AND ts >= ? GROUP BY m ORDER BY req DESC, tok DESC LIMIT 6`,
    u.id, since,
  ).map((r) => ({ name: String(r.m), req: Number(r.req), ok: Number(r.ok || 0), tok: Number(r.tok || 0) }));

  const recent = all(
    `SELECT ts, auth_id, owner_id, COALESCE(requested_model, model) AS model, status, result, reason, latency_ms, COALESCE(cpa_ttft_ms, ttfb_ms) AS ttft
     FROM usage ${admin ? '' : 'WHERE user_id = ' + Number(u.id)} ORDER BY ts DESC, id DESC LIMIT 30`,
  ).reverse().map((r) => {
    let accStr = '';
    if (r.auth_id) {
      const aid = String(r.auth_id);
      if (admin || r.owner_id === u.id) {
        accStr = aistudio2.isAIS2(aid)
          ? aistudio2.ais2Email(aid) || aid
          : vertex.isManagedVertexFile(aid)
            ? vertex.vertexDisplayName(aid)
            : dashCreds.byId.get(aid)?.email || String(one('SELECT email FROM accounts WHERE auth_id = ?', aid)?.email || aid);
      } else {
        accStr = anonLabel(aid);
      }
    }
    return {
      ts: Number(r.ts),
      account: accStr,
      model: String(r.model || ''),
      status: Number(r.status),
      failed: r.result !== 'ok',
      error: r.result !== 'ok' ? String(r.reason || r.result || '') : '',
      ttft: r.ttft == null ? null : Number(r.ttft),
      latency: Number(r.latency_ms) || null,
    };
  });

  return {
    accounts: mineAccs.length,
    valid: validMine,
    potAccounts: myAgm.list.length,
    potEnabled: myAgm.list.filter((c) => !c.disabled).length,
    potToday: {
      req: Number(potTodayRow?.n || 0),
      ok: Number(potTodayRow?.ok || 0),
      tok: Number(potTodayRow?.tok || 0),
    },
    vertexAccounts: myVertex.length,
    vertexEnabled: myVertex.filter((v) => !v.disabled).length,
    vertexToday: {
      req: Number(vtxTodayRow?.n || 0),
      ok: Number(vtxTodayRow?.ok || 0),
      tok: Number(vtxTodayRow?.tok || 0),
    },
    keys: keysCount,
    bound: boundCount,
    today: {
      req: Number(myToday?.n || 0),
      ok: Number(myToday?.ok || 0),
      inTok: Number(myToday?.in_t || 0),
      outTok: Number(myToday?.out_t || 0),
      tok: Number(myToday?.tok || 0),
      avgLat: Math.round(Number(myToday?.avg_lat || 0)),
      avgTtft: Math.round(Number(myToday?.avg_ttft || 0)),
    },
    hours,
    models,
    accountList: mineAccs.map((a: any) => ({
      id: a.id,
      label: a.label || a.id,
      tier: a.tier || null,
      status: a.status,
      enabled: a.enabled !== false,
      weight: a.weight ?? aistudio2.DEFAULT_WEIGHT,
      reason: a.reason || null,
      exitName: nodeName.get(exitMap.get(a.id) || '') || '本机直连',
    })),
    recent,
    dash: buildAgmDashboard(u, dashCreds),
    shops: getSetting('shops_on') === '0' ? [] : shopLinks(),
    quota: (() => {
      const qSince = quotaPeriodStart();
      const activeAccs = mineAccs.filter((a: any) => a.status === 'valid' && a.enabled !== false);
      const tiers = activeAccs.map((a: any) => {
        const t = String(a.tier || 'FREE').toUpperCase();
        return (t.includes('ULTRA') ? 'ULTRA' : t.includes('PRO') ? 'PRO' : 'FREE') as 'FREE' | 'PRO' | 'ULTRA';
      });
      const usedMap = new Map<string, { req: number; tok: number }>();
      const activeIds = activeAccs.map((a: any) => String(a.id || '')).filter(Boolean);
      const usageRows = activeIds.length ? all(
        `SELECT COALESCE(NULLIF(upstream_model,''), NULLIF(model,''), NULLIF(requested_model,''), '') AS m, COUNT(*) AS n, SUM(COALESCE(total_tok,0)) AS tok
         FROM usage WHERE user_id = ? AND pool = 'aistudio2' AND result = 'ok' AND ts >= ? AND auth_id IN (${activeIds.map(() => '?').join(',')}) GROUP BY m`,
        u.id, qSince, ...activeIds,
      ) : [];
      for (const r of usageRows) {
        const nm = normQuotaModel(String(r.m || ''));
        if (!nm) continue;
        const cur = usedMap.get(nm) || { req: 0, tok: 0 };
        cur.req += Number(r.n || 0);
        cur.tok += Number(r.tok || 0);
        usedMap.set(nm, cur);
      }
      const modelsOut = AIS2_MODELS_ORDER.map((m) => {
        let reqLimit = 0, tokLimit = 0, hasTokLimit = false, supported = false, hasUnknown = false;
        for (const tier of tiers) {
          const rule = AIS2_TIER_QUOTA[tier][m];
          if (!rule) continue;
          supported = true;
          if (rule.unknown) hasUnknown = true;
          if (rule.req != null) reqLimit += rule.req;
          if (rule.tok != null) { tokLimit += rule.tok; hasTokLimit = true; }
        }
        const used = usedMap.get(m) || { req: 0, tok: 0 };
        return {
          model: m,
          supported,
          unknown: hasUnknown && reqLimit === 0,
          partialUnknown: hasUnknown && reqLimit > 0,
          usedReq: used.req,
          reqLimit: supported && reqLimit > 0 ? reqLimit : null,
          usedTok: used.tok,
          tokLimit: supported && hasTokLimit && !tiers.some((t) => AIS2_TIER_QUOTA[t][m] && AIS2_TIER_QUOTA[t][m]!.tok == null) ? tokLimit : null,
        };
      });
      return { resetAt: qSince + 86400e3, tiers, models: modelsOut };
    })(),
  };
});

// ============================================================================
// 小锅饭个人凭证管理（/api/accounts*）
// ============================================================================
route('GET', '/api/accounts', async (req) => {
  const u = requireUser(req);
  const c = await agm.listUserAccounts(u.id, { wake: true });
  const credMeta = autologin.getSavedCredentialMetaMap(u.id);
  return all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", u.id)
    .filter((r) => c.byId.has(String(r.auth_id)))
    .map((r) => {
      const aid = String(r.auth_id);
      const view = accountView(r, c.byId.get(aid), u.id, credMeta);
      return {
        ...view,
        requests: requestStrip(aid),
        tokens: tokenUse(aid, view.quota?.pools || []),
      };
    });
});

route('POST', '/api/accounts/refresh', async (req) => {
  const u = requireUser(req);
  const c = await agm.refreshUserQuotas(u.id);
  const credMeta = autologin.getSavedCredentialMetaMap(u.id);
  return all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", u.id)
    .filter((r) => c.byId.has(String(r.auth_id)))
    .map((r) => {
      const aid = String(r.auth_id);
      const view = accountView(r, c.byId.get(aid), u.id, credMeta);
      return {
        ...view,
        requests: requestStrip(aid),
        tokens: tokenUse(aid, view.quota?.pools || []),
      };
    });
});

route('GET', '/api/accounts/:id/models', async (req, _res, p) => {
  const u = requireUser(req);
  let targetUserId = u.id;
  if (u.role === 'admin') {
    const ownerRow = one("SELECT owner_id FROM accounts WHERE auth_id = ? AND backend = 'agm'", p.id);
    if (!ownerRow?.owner_id) throw new HttpError(404, 'not_found');
    targetUserId = Number(ownerRow.owner_id);
  } else {
    await ownAgmAccount(u, p.id);
  }
  return agm.accountModels(targetUserId, p.id);
});

route('POST', '/api/accounts/:id/models/test', async (req, _res, p) => {
  const u = requireUser(req);
  let targetUserId = u.id;
  if (u.role === 'admin') {
    const ownerRow = one("SELECT owner_id FROM accounts WHERE auth_id = ? AND backend = 'agm'", p.id);
    if (!ownerRow?.owner_id) throw new HttpError(404, 'not_found');
    targetUserId = Number(ownerRow.owner_id);
  } else {
    await ownAgmAccount(u, p.id);
  }
  const b = await readJSON(req);
  const model = str(b.model, 120);
  if (!model) throw new HttpError(400, 'unknown_model');
  const models = await agm.accountModels(targetUserId, p.id);
  if (models.length > 0 && !models.some((m) => m.id === model)) throw new HttpError(400, 'unknown_model');
  return testModel(targetUserId, p.id, model);
});

route('PATCH', '/api/accounts/:id', async (req, _res, p) => {
  const u = requireUser(req);
  const { row, cred } = await ownAgmAccount(u, p.id);
  const b = await readJSON(req);
  const aid = String(row.auth_id);

  if (b.name !== undefined) {
    await agm.setAccountName(u.id, aid, str(b.name, 40));
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') throw new HttpError(400, 'invalid');
    if (b.active === cred.disabled) {
      await agm.setAccountEnabled(u.id, aid, b.active, b.active ? undefined : '用户手动停用');
    }
    run(
      b.active
        ? `UPDATE accounts
           SET auto_disabled_at = NULL, auto_disabled_reason = NULL, sleep_at = NULL,
               appealed_at = NULL, appeal_checked_at = NULL, appeal_released_at = NULL,
               appeal_notified_at = NULL, appeal_check_err = NULL
           WHERE auth_id = ? AND owner_id = ?`
        : 'UPDATE accounts SET auto_disabled_at = NULL, auto_disabled_reason = NULL, sleep_at = NULL WHERE auth_id = ? AND owner_id = ?',
      aid, u.id,
    );
    clearAction(aid);
  }

  const fresh = await agm.listUserAccounts(u.id, { wake: true });
  const freshRow = one("SELECT * FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, u.id)!;
  const view = accountView(freshRow, fresh.byId.get(aid), u.id);
  return {
    ...view,
    requests: requestStrip(aid),
    tokens: tokenUse(aid, view.quota?.pools || []),
  };
});

route('DELETE', '/api/accounts/:id', async (req, _res, p) => {
  const u = requireUser(req);
  const { row } = await ownAgmAccount(u, p.id);
  await agm.deleteAccount(u.id, String(row.auth_id));
  await exit.syncAgmUserExits(u.id).catch(() => {});
  return { ok: true };
});

const manualQuotaLastAt = new Map<string, number>();

route('POST', '/api/accounts/:id/quota', async (req, _res, p) => {
  const u = requireUser(req);
  const { row } = await ownAgmAccount(u, p.id);
  const aid = String(row.auth_id);
  const cdKey = `${u.id}:${aid}`;
  if (Date.now() - (manualQuotaLastAt.get(cdKey) || 0) < 20000) {
    throw new HttpError(429, 'too_soon', '刷新太频繁，请 20 秒后再试');
  }
  manualQuotaLastAt.set(cdKey, Date.now());
  try {
    await refreshQuota(u.id, aid);
  } catch {
    // 刷新失败原因已落库至 quota_err，返回当前快照
  }
  const fresh = await agm.listUserAccounts(u.id, { wake: true });
  const freshRow = one("SELECT * FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, u.id)!;
  const view = accountView(freshRow, fresh.byId.get(aid), u.id);
  return {
    ...view,
    requests: requestStrip(aid),
    tokens: tokenUse(aid, view.quota?.pools || []),
  };
});

route('POST', '/api/accounts/:id/appeal/mark', async (req, _res, p) => {
  const u = requireUser(req);
  const { row, cred } = await ownAgmAccount(u, p.id);
  const aid = String(row.auth_id);
  const res = await markAccountAppealed(u.id, aid, { isForbidden: Boolean(forbiddenOf(row, cred) || actionOf(row)) });
  const fresh = await agm.listUserAccounts(u.id, { wake: true });
  const freshRow = one("SELECT * FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, u.id)!;
  const view = accountView(freshRow, fresh.byId.get(aid), u.id);
  return {
    ok: true,
    ...res,
    account: {
      ...view,
      requests: requestStrip(aid),
      tokens: tokenUse(aid, view.quota?.pools || []),
    },
  };
});

route('POST', '/api/accounts/:id/appeal/probe', async (req, _res, p) => {
  const u = requireUser(req);
  const { row } = await ownAgmAccount(u, p.id);
  const aid = String(row.auth_id);
  const probe = await probeAppealedAccount(u.id, aid, { manual: true });
  const fresh = await agm.listUserAccounts(u.id, { wake: true });
  const freshRow = one("SELECT * FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, u.id)!;
  const view = accountView(freshRow, fresh.byId.get(aid), u.id);
  return {
    ok: true,
    probe,
    account: {
      ...view,
      requests: requestStrip(aid),
      tokens: tokenUse(aid, view.quota?.pools || []),
    },
  };
});

// --- Google OAuth 授权绑定流程 ---
route('POST', '/api/accounts/oauth', async (req) => {
  const u = requireUser(req);
  const pendingN = Number(one("SELECT COUNT(*) AS n FROM oauth_flows WHERE user_id = ? AND status = 'pending' AND created_at > ?", u.id, now() - 600000)?.n || 0);
  if (pendingN >= 5) throw new HttpError(429, 'too_many_pending', '待完成的授权请求过多，请稍后再试');
  const { url, state } = await agm.oauthStart(u.id);
  run('INSERT OR REPLACE INTO oauth_flows(state, user_id, created_at, snapshot, status) VALUES(?,?,?,?,?)', state, u.id, now(), '{}', 'pending');
  return { url, state };
});

function ownFlow(u: User, state: string): Row {
  const f = one('SELECT * FROM oauth_flows WHERE state = ? AND user_id = ?', state, u.id);
  if (!f) throw new HttpError(404, 'not_found');
  return f;
}

route('POST', '/api/accounts/oauth/callback', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  const cb = str(b.url, 4000);
  const expectedState = String(b.state || '');
  ownFlow(u, expectedState);

  const r = await agm.oauthSubmitCallback(u.id, cb, expectedState);
  run(
    'UPDATE oauth_flows SET status = ?, auth_id = ?, message = ? WHERE state = ? AND user_id = ?',
    r.status, r.account || null, r.message || null, expectedState, u.id,
  );
  if (r.status === 'error') {
    throw new HttpError(400, 'callback_rejected', r.message || '授权回调验证失败');
  }
  if (r.status === 'ok') {
    await exit.syncAgmUserExits(u.id).catch(() => {});
  }
  return { ok: true, status: r.status, account: r.account, email: r.email, message: r.message };
});

route('GET', '/api/accounts/oauth/:state', async (req, _res, p) => {
  const u = requireUser(req);
  const f = ownFlow(u, p.state);
  if (f.status === 'pending') return { status: 'wait' };
  const email = f.auth_id ? String(one('SELECT email FROM accounts WHERE auth_id = ?', f.auth_id)?.email || '') : undefined;
  return { status: f.status, account: f.auth_id || undefined, email: email || undefined, message: f.message || undefined };
});

// --- JSON / ZIP 凭证上传导入 ---
async function uploadMany(u: User, name: string, data: Buffer): Promise<agm.UploadResult[]> {
  let j: any;
  try { j = JSON.parse(data.toString('utf8')); } catch { return [{ name, ok: false, error: 'invalid' }]; }
  if (!Array.isArray(j)) return [await agm.uploadCredentialJson(u.id, name, j)];
  const out: agm.UploadResult[] = [];
  for (const [i, item] of j.slice(0, 200).entries()) {
    out.push(await agm.uploadCredentialJson(u.id, `${name} #${i + 1}`, item));
  }
  return out;
}

route('POST', '/api/accounts/upload', async (req, _res, _p, url) => {
  const u = requireUser(req);
  const name = (url.searchParams.get('name') || 'upload').slice(0, 120);
  const buf = await readBody(req, 5 * 1024 * 1024);
  const results: agm.UploadResult[] = [];
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    let entries;
    try { entries = readZip(buf); } catch { throw new HttpError(400, 'invalid_zip'); }
    for (const e of entries.filter((x) => x.name.toLowerCase().endsWith('.json'))) {
      results.push(...(await uploadMany(u, e.name, e.data)));
    }
    if (!results.length) throw new HttpError(400, 'empty_zip');
  } else {
    results.push(...(await uploadMany(u, name, buf)));
  }
  if (results.some((r) => r.ok)) {
    await exit.syncAgmUserExits(u.id).catch(() => {});
  }
  return { results };
});

// --- 个人登录账密加密托管箱（批量补传 JSON / ZIP / TXT 及单号清理，绝不明文下发） ---
route('POST', '/api/accounts/credentials/import', async (req, _res, _p, url) => {
  const u = requireUser(req);
  const name = (url.searchParams.get('name') || 'credentials').slice(0, 120);
  const buf = await readBody(req, 5 * 1024 * 1024);
  const entries: Array<{ name?: string; text: string }> = [];
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    let zipFiles;
    try { zipFiles = readZip(buf); } catch { throw new HttpError(400, 'invalid_zip'); }
    for (const e of zipFiles) {
      const lo = e.name.toLowerCase();
      if (lo.endsWith('.json') || lo.endsWith('.txt') || lo.endsWith('.csv')) {
        entries.push({ name: e.name, text: e.data.toString('utf8') });
      }
    }
    if (!entries.length) throw new HttpError(400, 'empty_zip');
  } else {
    const rawStr = buf.toString('utf8');
    let unwrapped = rawStr;
    if (String(req.headers['content-type'] || '').includes('application/json') && rawStr.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(rawStr);
        if (obj && typeof obj === 'object' && typeof obj.raw === 'string' && Object.keys(obj).length <= 2) {
          unwrapped = obj.raw;
        }
      } catch {}
    }
    entries.push({ name, text: unwrapped });
  }
  return { ok: true, ...autologin.importSavedCredentials(u.id, entries) };
});

route('DELETE', '/api/accounts/:id/credentials', async (req, _res, p) => {
  const u = requireUser(req);
  const { row, cred } = await ownAgmAccount(u, p.id);
  const email = String(cred?.email || row.email || '').trim().toLowerCase();
  return { ok: true, deleted: email ? autologin.deleteSavedCredential(u.id, email) : false };
});

route('DELETE', '/api/aistudio2/:id/credentials', async (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  const row = one('SELECT email FROM aistudio2_accounts WHERE account_id = ? AND owner_id = ?', p.id, u.id);
  if (!row) throw new HttpError(404, 'not_found');
  const email = String(row.email || '').trim().toLowerCase();
  return { ok: true, deleted: email ? autologin.deleteSavedCredential(u.id, email) : false };
});

// --- Refresh Token 批量导入 ---
const userRtLocks = new Map<number, Promise<unknown>>();
route('POST', '/api/accounts/refresh-token', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  const list = [...new Set(String(b.tokens ?? '').split(/[\s,;]+/).map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean))];
  if (!list.length) throw new HttpError(400, 'invalid_token');
  if (list.length > 20) throw new HttpError(400, 'too_many');

  const prev = userRtLocks.get(u.id) || Promise.resolve();
  const job = prev.then(async () => {
    const results: agm.UploadResult[] = [];
    for (const rt of list) results.push(await agm.importRefreshToken(u.id, rt));
    if (results.some((r) => r.ok)) await exit.syncAgmUserExits(u.id).catch(() => {});
    return { results };
  });
  userRtLocks.set(u.id, job.catch(() => {}));
  return job;
});

// --- 个人凭证导出（单 JSON / 数组 JSON / ZIP） ---
route('POST', '/api/accounts/export', async (req, res) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  const ids: string[] = Array.isArray(b.ids) ? [...new Set<string>(b.ids.map((x: unknown) => String(x)))].slice(0, 200) : [];
  if (!ids.length) throw new HttpError(400, 'invalid');
  const files = await agm.exportAccounts(u.id, ids);
  if (!files.length) throw new HttpError(404, 'not_found');
  const day = new Date().toISOString().slice(0, 10);
  const zip = b.format === 'zip' || (b.format !== 'json' && files.length > 1);
  const out = zip ? writeZip(files) : files.length === 1 ? files[0].data : Buffer.from(JSON.stringify(files.map((f) => JSON.parse(f.data.toString())), null, 2));
  const fname = zip ? `xgf-credentials-${day}.zip` : files.length === 1 ? files[0].name : `xgf-credentials-${day}.json`;
  res.writeHead(200, {
    'Content-Type': zip ? 'application/zip' : 'application/json',
    'Content-Disposition': `attachment; filename="${fname.replace(/[^\w.@+-]/g, '_')}"`,
    'Content-Length': out.length,
    'Cache-Control': 'no-store',
  });
  res.end(out);
});

// ============================================================================
// 门户 API Keys（支持 private 小锅饭、aistudio2、vertex 与 external 嫖一点，禁用旧 shared 大锅饭）
// ============================================================================
function keyView(k: Row) {
  return { id: k.id, name: k.name, pool: k.pool, tail: k.tail, key: unseal(k.key_enc), created: k.created_at, lastUsed: k.last_used_at };
}
function normalizeKeyPool(p: unknown): 'private' | 'aistudio2' | 'vertex' | 'external' | null {
  if (p === undefined || p === null || p === '') return 'private';
  if (p === 'private') return 'private';
  if (p === 'aistudio2' && aistudio2.aistudio2On()) return 'aistudio2';
  if (p === 'vertex' && vertex.vertexOn()) return 'vertex';
  if (p === 'external' && extpool.externalPoolOn()) return 'external';
  return null;
}

route('GET', '/api/keys', (req) => {
  const u = requireUser(req);
  return all('SELECT * FROM api_keys WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', u.id).map(keyView);
});

route('POST', '/api/keys', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  const pool = normalizeKeyPool(b.pool);
  if (!pool) throw new HttpError(400, 'invalid_pool', '请选择有效的账号池（小锅饭 / AI Studio / Vertex AI / 嫖一点）');
  if ((one('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL', u.id)?.n || 0) >= 20) {
    throw new HttpError(400, 'too_many_keys');
  }
  const plain = 'sk-agy-' + token(30);
  const defaultName = pool === 'external' ? '嫖一点' : pool === 'aistudio2' ? 'AI Studio Key' : pool === 'vertex' ? 'Vertex AI Key' : '小锅饭 Key';
  const r = run(
    'INSERT INTO api_keys(user_id, name, pool, key_hash, key_enc, tail, created_at) VALUES(?,?,?,?,?,?,?)',
    u.id, str(b.name, 40) || defaultName, pool, sha256(plain), seal(plain), plain.slice(-4), now(),
  );
  return keyView(one('SELECT * FROM api_keys WHERE id = ?', r.lastInsertRowid)!);
});

route('PATCH', '/api/keys/:id', async (req, _res, p) => {
  const u = requireUser(req);
  const k = one('SELECT * FROM api_keys WHERE id = ? AND user_id = ? AND revoked_at IS NULL', Number(p.id), u.id);
  if (!k) throw new HttpError(404, 'not_found');
  const b = await readJSON(req);
  if (b.name !== undefined) run('UPDATE api_keys SET name = ? WHERE id = ?', str(b.name, 40) || k.name, k.id);
  if (b.pool !== undefined) {
    const nextPool = normalizeKeyPool(b.pool);
    if (!nextPool) throw new HttpError(400, 'invalid_pool', '请选择有效的账号池（小锅饭 / AI Studio / Vertex AI / 嫖一点）');
    run('UPDATE api_keys SET pool = ? WHERE id = ?', nextPool, k.id);
  }
  return keyView(one('SELECT * FROM api_keys WHERE id = ?', k.id)!);
});

route('DELETE', '/api/keys/:id', (req, _res, p) => {
  const u = requireUser(req);
  const r = run('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', now(), Number(p.id), u.id);
  if (!Number(r.changes)) throw new HttpError(404, 'not_found');
  return { ok: true };
});

// ============================================================================
// Vertex AI（赠金 V）号池路由（每用户独立 prefix 隔离，复用本机 CPA v8）
// ============================================================================
const vtxOn = () => { if (!vertex.vertexOn()) throw new HttpError(404, 'not_found'); };

async function uploadVertexMany(u: User, name: string, data: Buffer, opts: { location?: string; note?: string }): Promise<vertex.VertexUploadResult[]> {
  let j: any;
  try { j = JSON.parse(data.toString('utf8')); } catch { return [{ name, ok: false, error: 'invalid_sa' }]; }
  if (!Array.isArray(j)) return [await vertex.importServiceAccountJson(u.id, name, j, opts)];
  const out: vertex.VertexUploadResult[] = [];
  for (const [i, item] of j.slice(0, 20).entries()) {
    out.push(await vertex.importServiceAccountJson(u.id, `${name} #${i + 1}`, item, opts));
  }
  return out;
}

route('GET', '/api/vertex', async (req) => {
  const u = requireUser(req);
  vtxOn();
  const [accounts, models] = await Promise.all([
    vertex.listUserVertexAccounts(u.id),
    vertex.listUserVertexModels(u.id),
  ]);
  return { accounts, models, locations: [...vertex.VERTEX_LOCATIONS], budget: vertex.getUserVertexBudget(u.id) };
});

route('PATCH', '/api/vertex/budget', async (req) => {
  const u = requireUser(req);
  vtxOn();
  const b = await readJSON(req);
  return vertex.updateUserVertexBudget(u.id, {
    dailyUsd: b.dailyUsd,
    totalUsd: b.totalUsd,
    resetTotal: b.resetTotal === true,
  });
});

route('POST', '/api/vertex/upload', async (req, _res, _p, url) => {
  const u = requireUser(req);
  vtxOn();
  const name = (url.searchParams.get('name') || 'service-account.json').slice(0, 120);
  const location = url.searchParams.get('location') || undefined;
  const note = url.searchParams.get('note') || undefined;
  const buf = await readBody(req, 5 * 1024 * 1024);
  const results: vertex.VertexUploadResult[] = [];
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    let entries;
    try { entries = readZip(buf); } catch { throw new HttpError(400, 'invalid_zip'); }
    for (const e of entries.filter((x) => x.name.toLowerCase().endsWith('.json'))) {
      results.push(...(await uploadVertexMany(u, e.name, e.data, { location, note })));
    }
    if (!results.length) throw new HttpError(400, 'empty_zip');
  } else {
    results.push(...(await uploadVertexMany(u, name, buf, { location, note })));
  }
  return { results };
});

route('POST', '/api/vertex/apikey', async (req) => {
  const u = requireUser(req);
  vtxOn();
  const b = await readJSON(req);
  const raw = String(b.keys ?? b.apiKey ?? b.key ?? '');
  const note = typeof b.note === 'string' ? b.note : undefined;
  const results = await vertex.importVertexApiKeys(u.id, raw, { note });
  return { results };
});

route('PATCH', '/api/vertex/:id', async (req, _res, p) => {
  const u = requireUser(req);
  vtxOn();
  const b = await readJSON(req);
  return vertex.updateVertexAccount(u.id, p.id, {
    active: b.active !== undefined ? Boolean(b.active) : undefined,
    note: b.note !== undefined ? String(b.note) : undefined,
    location: b.location !== undefined ? String(b.location) : undefined,
  });
});

route('POST', '/api/vertex/:id/test', async (req, _res, p) => {
  const u = requireUser(req);
  vtxOn();
  let model: string | undefined;
  try {
    const b = await readJSON(req);
    if (typeof b?.model === 'string' && b.model.trim()) model = b.model.trim();
  } catch {}
  return vertex.testVertexAccount(u.id, p.id, model);
});

route('DELETE', '/api/vertex/:id', async (req, _res, p) => {
  const u = requireUser(req);
  vtxOn();
  await vertex.deleteVertexAccount(u.id, p.id, false);
  return { ok: true };
});

route('GET', '/api/admin/vertex', async (req) => {
  requireAdmin(req);
  return vertex.vertexOn() ? vertex.listAllVertexAccounts() : [];
});

route('DELETE', '/api/admin/vertex/:id', async (req, _res, p) => {
  const admin = requireAdmin(req);
  vtxOn();
  await vertex.deleteVertexAccount(admin.id, p.id, true);
  return { ok: true };
});

// ============================================================================
// AI Studio 2 号池路由
// ============================================================================
const ai2On = () => { if (!aistudio2.aistudio2On()) throw new HttpError(404, 'not_found'); };
route('GET', '/api/aistudio2/models', async (req) => { requireUser(req); ai2On(); return { models: await fetchAIS2ModelIds() }; });
route('GET', '/api/aistudio2', (req) => {
  const u = requireUser(req);
  ai2On();
  const metaMap = autologin.getSavedCredentialMetaMap(u.id);
  return aistudio2.listFor(u.id).map((x: any) => ({
    ...x,
    savedCred: x?.email ? (metaMap.get(String(x.email).trim().toLowerCase()) || null) : null,
  }));
});
route('POST', '/api/aistudio2', async (req) => {
  const u = requireUser(req);
  ai2On();
  const b = await readJSON(req, 512 * 1024);
  if (typeof b.cookies !== 'string') throw new HttpError(400, 'aistudio_cookie', '请粘贴 Cookie 或账号 JSON');
  const res = await aistudio2.upload(u.id, b.cookies, false);
  if (res && typeof (res as any).email === 'string') await exit.reapplyAccountProxy((res as any).email);
  else if (Array.isArray((res as any)?.accounts)) {
    for (const a of (res as any).accounts) if (a?.email) await exit.reapplyAccountProxy(a.email);
  }
  return res;
});
route('PATCH', '/api/aistudio2/:id', async (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  const b = await readJSON(req);
  return aistudio2.updateAccount(u.id, p.id, {
    enabled: b.enabled,
    weight: b.weight,
  });
});
route('POST', '/api/aistudio2/:id/check', async (req, _res, p) => aistudio2.recheck(requireUser(req).id, p.id));
route('DELETE', '/api/aistudio2/:id', async (req, _res, p) => aistudio2.remove(requireUser(req).id, p.id));

route('POST', '/api/aistudio2/autologin/parse', async (req) => {
  requireUser(req);
  ai2On();
  const b = await readJSON(req, 512 * 1024);
  if (typeof b.raw !== 'string') throw new HttpError(400, 'autologin_empty', '请上传买号 JSON 文件或粘贴账号信息');
  return autologin.previewPayload(b.raw);
});
route('POST', '/api/aistudio2/autologin/start', async (req) => {
  const u = requireUser(req);
  ai2On();
  const b = await readJSON(req, 512 * 1024);
  if (typeof b.raw !== 'string') throw new HttpError(400, 'autologin_empty', '请上传买号 JSON 文件或粘贴账号信息');
  return autologin.startAutologinJob(u.id, b.raw, typeof b.nodeId === 'string' ? b.nodeId : '');
});
route('POST', '/api/aistudio2/:id/verify/start', async (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  const b = await readJSON(req, 512 * 1024);
  return autologin.startAis2VerifyJob(u.id, p.id, {
    raw: typeof b.raw === 'string' ? b.raw : undefined,
    password: typeof b.password === 'string' ? b.password : undefined,
    totpSecret: typeof b.totpSecret === 'string' ? b.totpSecret : undefined,
    recoveryEmail: typeof b.recoveryEmail === 'string' ? b.recoveryEmail : undefined,
    nodeId: typeof b.nodeId === 'string' ? b.nodeId : undefined,
  });
});
route('POST', '/api/accounts/:id/appeal/start', async (req, _res, p) => {
  const u = requireUser(req);
  const b = await readJSON(req, 512 * 1024);
  return autologin.startAppealJob(u.id, p.id, {
    raw: typeof b.raw === 'string' ? b.raw : undefined,
    password: typeof b.password === 'string' ? b.password : undefined,
    totpSecret: typeof b.totpSecret === 'string' ? b.totpSecret : undefined,
    recoveryEmail: typeof b.recoveryEmail === 'string' ? b.recoveryEmail : undefined,
    nodeId: typeof b.nodeId === 'string' ? b.nodeId : undefined,
  });
});

route('GET', '/api/autologin/active', (req) => ({ job: autologin.getActiveAutologinJob(requireUser(req).id) }));
route('POST', '/api/autologin/cancel-active', (req) => autologin.cancelActiveAutologinJobs(requireUser(req).id));
route('GET', '/api/autologin/:id', (req, _res, p) => autologin.getAutologinJob(requireUser(req).id, p.id));
route('POST', '/api/autologin/:id/resume', async (req, _res, p) => autologin.resumeAutologinJob(requireUser(req).id, p.id));
route('POST', '/api/autologin/:id/cancel', async (req, _res, p) => autologin.cancelAutologinJob(requireUser(req).id, p.id));

route('GET', '/api/aistudio2/autologin/:id', (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  return autologin.getAutologinJob(u.id, p.id);
});
route('POST', '/api/aistudio2/autologin/:id/resume', async (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  return autologin.resumeAutologinJob(u.id, p.id);
});
route('POST', '/api/aistudio2/autologin/:id/cancel', async (req, _res, p) => {
  const u = requireUser(req);
  ai2On();
  return autologin.cancelAutologinJob(u.id, p.id);
});

route('GET', '/api/admin/aistudio2', (req) => { requireAdmin(req); return aistudio2.aistudio2On() ? aistudio2.listAll() : []; });
route('POST', '/api/admin/aistudio2/recheck', async (req) => { requireAdmin(req); ai2On(); return aistudio2.sweep(); });
route('DELETE', '/api/admin/aistudio2/:id', async (req, _res, p) => aistudio2.remove(requireAdmin(req).id, p.id, true));

// ============================================================================
// 共享远程浏览器（含一键打开账号 Google 验证/申诉链接）
// ============================================================================
route('GET', '/api/browser', (req) => browser.viewFor(requireUser(req).id));
route('POST', '/api/browser/join', async (req) => {
  const user = requireUser(req);
  const b = req.headers['content-type']?.includes('json') ? await readJSON(req) : {};
  return b?.reset === true ? browser.open(user.id, [], { reset: true }) : browser.join(user.id);
});
route('POST', '/api/browser/open', async (req) => {
  const user = requireUser(req);
  const b = await readJSON(req);
  const row = one('SELECT auth_id, email, action_url, action_kind FROM accounts WHERE auth_id = ? AND owner_id = ?', String(b.id || ''), user.id);
  const a = actionOf(row);
  if (!a || !row) throw new HttpError(404, 'not_found', '该凭证当前没有待处理的验证或申诉链接');
  const email = String(row.email || '').trim();
  const urls = email.includes('@')
    ? [`https://accounts.google.com/ServiceLogin?Email=${encodeURIComponent(email)}`, a.url]
    : [a.url];
  return { ...(await browser.open(user.id, urls, { key: 'acc:' + row.auth_id, reset: b.reset === true })), email };
});
route('POST', '/api/browser/leave', async (req) => browser.leave(requireUser(req).id));
route('GET', '/api/admin/browser', (req) => { requireAdmin(req); return browser.adminView(); });
route('POST', '/api/admin/browser/kick', async (req) => { requireAdmin(req); return browser.kick(); });

// ============================================================================
// 管理员外站 API 共享号池（「嫖一点」）增删改查与模型拉取
// ============================================================================
route('GET', '/api/admin/external-pool', (req) => {
  requireAdmin(req);
  return { list: extpool.listExternalUpstreams(), enabled: extpool.externalPoolOn() };
});

route('POST', '/api/admin/external-pool', async (req) => {
  const admin = requireAdmin(req);
  const b = await readJSON(req);
  const item = extpool.createExternalUpstream(admin.id, b);
  return { ok: true, item, list: extpool.listExternalUpstreams(), enabled: extpool.externalPoolOn() };
});

route('PUT', '/api/admin/external-pool/:id', async (req, _res, p) => {
  requireAdmin(req);
  const b = await readJSON(req);
  const item = extpool.updateExternalUpstream(Number(p.id), b);
  return { ok: true, item, list: extpool.listExternalUpstreams(), enabled: extpool.externalPoolOn() };
});

route('DELETE', '/api/admin/external-pool/:id', (req, _res, p) => {
  requireAdmin(req);
  if (!extpool.deleteExternalUpstream(Number(p.id))) throw new HttpError(404, 'not_found', '外站 API 不存在');
  return { ok: true, list: extpool.listExternalUpstreams(), enabled: extpool.externalPoolOn() };
});

route('POST', '/api/admin/external-pool/models', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  const models = await extpool.fetchExternalModels({ id: b.id, url: b.url, baseUrl: b.baseUrl, key: b.key, apiKey: b.apiKey });
  return { ok: true, models };
});

// ============================================================================
// Embedding / Rerank 硅基流动后台配置
// ============================================================================
route('GET', '/api/admin/sf', (req) => { requireAdmin(req); return sfView(); });
route('PUT', '/api/admin/sf', async (req) => { requireAdmin(req); return sfUpdate(await readJSON(req)); });
route('POST', '/api/admin/sf/test', async (req) => { requireAdmin(req); return sfTest(await readJSON(req)); });

// ============================================================================
// 请求明细、流量日志与 Token 用量统计（同时覆盖 private 小锅饭与 aistudio2）
// ============================================================================
route('GET', '/api/usage/requests', async (req, _res, _p, url) => {
  const u = requireUser(req);
  const pool = url.searchParams.get('pool');
  const limit = clampInt(url.searchParams.get('limit') || 100, 1, 500);
  const rows = pool === 'private' || pool === 'aistudio2' || pool === 'vertex' || pool === 'external'
    ? all('SELECT * FROM usage WHERE user_id = ? AND pool = ? ORDER BY ts DESC LIMIT ?', u.id, pool, limit)
    : all('SELECT * FROM usage WHERE user_id = ? ORDER BY ts DESC LIMIT ?', u.id, limit);

  return rows.map((r) => {
    let account: string | null = null;
    if (r.auth_id) {
      const aid = String(r.auth_id);
      if (extpool.isExternalAuthId(aid)) {
        account = u.role === 'admin' ? extpool.externalDisplayName(aid) : '嫖一点';
      } else if (r.owner_id === u.id) {
        account = aistudio2.isAIS2(aid)
          ? aistudio2.ais2Email(aid)
          : vertex.isManagedVertexFile(aid)
            ? vertex.vertexDisplayName(aid)
            : String(one('SELECT COALESCE(NULLIF(note, \'\'), email) AS label FROM accounts WHERE auth_id = ?', aid)?.label || aid);
      } else {
        account = anonLabel(aid);
      }
    }
    return { ts: r.ts, model: r.model, pool: r.pool, account, own: r.owner_id === u.id, result: r.result, status: r.status, latency: r.latency_ms, tokens: r.total_tok };
  });
});

const FAMILY: Record<string, string> = { claude: '%claude%', gemini: '%gemini%', flash: '%flash%', pro: '%pro%', image: '%image%' };
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

async function traffic(u: User, url: URL) {
  const admin = u.role === 'admin';
  const sp = url.searchParams;
  const size = clampInt(sp.get('size') || 50, 1, 100);
  const page = clampInt(sp.get('page') || 1, 1, 1e6);
  const where: string[] = [], args: any[] = [];

  if (!admin) {
    where.push('u.user_id = ?');
    args.push(u.id);
  } else if (sp.get('user')) {
    where.push('u.user_id = ?');
    args.push(clampInt(sp.get('user'), 0, 1e12));
  }

  const acc = (sp.get('account') || '').trim();
  if (acc) {
    const ownsAgm = !!one('SELECT 1 FROM accounts WHERE auth_id = ? AND owner_id = ?', acc, u.id);
    const ownsAis2 = !!one('SELECT 1 FROM aistudio2_accounts WHERE account_id = ? AND owner_id = ?', acc, u.id);
    const ownsVtx = !!one('SELECT 1 FROM vertex_accounts WHERE auth_id = ? AND owner_id = ?', acc, u.id);
    if (!admin && !ownsAgm && !ownsAis2 && !ownsVtx) where.push('0');
    else { where.push('u.auth_id = ?'); args.push(acc); }
  }

  const pool = sp.get('pool');
  if (pool === 'private' || pool === 'aistudio2' || pool === 'vertex' || pool === 'external' || pool === 'shared') {
    where.push('u.pool = ?');
    args.push(pool);
  }
  if (sp.get('errorsOnly') === '1' || sp.get('errorsOnly') === 'true') where.push(`u.result != 'ok'`);

  const fam = FAMILY[sp.get('family') || ''];
  if (fam) {
    where.push(`(lower(u.model) LIKE ? OR lower(COALESCE(u.upstream_model, '')) LIKE ?)`);
    args.push(fam, fam);
  }

  const q = (sp.get('q') || '').trim().slice(0, 100).toLowerCase();
  if (q) {
    const l = '%' + likeEsc(q) + '%';
    const cols = ['lower(u.model)', `lower(COALESCE(u.upstream_model, ''))`, 'lower(u.path)', 'CAST(u.status AS TEXT)', `COALESCE(u.reason, '')`];
    where.push('(' + cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
    args.push(...cols.map(() => l));
  }

  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const t = one(`SELECT COUNT(*) AS n, SUM(u.result = 'ok') AS ok FROM usage u ${w}`, ...args);
  const total = Number(t?.n || 0), ok = Number(t?.ok || 0);
  const rows = all(
    `SELECT u.*, k.name AS key_name, us.name AS user_name FROM usage u
     LEFT JOIN api_keys k ON k.id = u.key_id LEFT JOIN users us ON us.id = u.user_id
     ${w} ORDER BY u.ts DESC, u.id DESC LIMIT ? OFFSET ?`,
    ...args, size, (page - 1) * size,
  );

  const emailCache = new Map<string, string>();
  const resolveEmail = (id: string) => {
    if (emailCache.has(id)) return emailCache.get(id)!;
    const v = extpool.isExternalAuthId(id)
      ? extpool.externalDisplayName(id)
      : aistudio2.isAIS2(id)
        ? aistudio2.ais2Email(id) || id
        : vertex.isManagedVertexFile(id)
          ? vertex.vertexDisplayName(id)
          : String(one('SELECT email FROM accounts WHERE auth_id = ?', id)?.email || id);
    emailCache.set(id, v);
    return v;
  };

  const list = rows.map((r) => {
    let account: string | null = null, accountId: string | null = null;
    if (r.auth_id) {
      const aid = String(r.auth_id);
      if (extpool.isExternalAuthId(aid)) {
        account = admin ? resolveEmail(aid) : '嫖一点';
        accountId = admin ? aid : null;
      } else if (admin || r.owner_id === u.id) {
        account = resolveEmail(aid);
        accountId = aid;
      } else {
        account = '共享账号 ' + anonLabel(aid);
      }
    }
    return {
      id: r.id, ts: r.ts, method: 'POST', path: r.path, stream: !!r.stream, status: r.status, result: r.result, pool: r.pool,
      model: r.requested_model || r.model, upstream: r.upstream_model || null, effort: r.reasoning_effort || null,
      user: admin ? r.user_name || null : undefined, key: r.key_name || null,
      account, accountId, own: r.owner_id === u.id,
      in: r.in_tok, out: r.out_tok, think: r.reasoning_tok, cache: r.cache_tok, cacheWrite: r.cache_write_tok, total: r.total_tok,
      attempts: r.attempts ?? null, upstreamStatus: r.upstream_status ?? null, reason: reasonText(r as any),
      latency: r.latency_ms, ttfb: r.cpa_ttft_ms ?? r.ttfb_ms, upLatency: r.cpa_latency_ms ?? null,
    };
  });

  const agmAccs = (admin
    ? all("SELECT auth_id AS id, email FROM accounts WHERE backend = 'agm' ORDER BY email")
    : all("SELECT auth_id AS id, email FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY email", u.id)
  ).map((r) => ({ id: String(r.id), email: String(r.email || r.id) }));

  const ais2Accs = (admin
    ? all('SELECT account_id AS id, email FROM aistudio2_accounts ORDER BY email')
    : all('SELECT account_id AS id, email FROM aistudio2_accounts WHERE owner_id = ? ORDER BY email', u.id)
  ).map((r) => ({ id: String(r.id), email: String(r.email || r.id) }));

  const vtxAccs = (admin
    ? all('SELECT auth_id AS id, note, project_id, client_email, key_tail FROM vertex_accounts ORDER BY created_at DESC')
    : all('SELECT auth_id AS id, note, project_id, client_email, key_tail FROM vertex_accounts WHERE owner_id = ? ORDER BY created_at DESC', u.id)
  ).map((r) => ({
    id: String(r.id),
    email: String(r.note || r.project_id || r.client_email || (r.key_tail ? `API Key ···${r.key_tail}` : r.id)),
  }));

  const users = admin ? all('SELECT id, name FROM users ORDER BY name').map((x) => ({ id: x.id, name: x.name })) : undefined;
  return { rows: list, total, ok, error: total - ok, page, size, admin, accounts: [...agmAccs, ...ais2Accs, ...vtxAccs], users };
}

route('GET', '/api/traffic', async (req, _res, _p, url) => traffic(requireUser(req), url));
route('GET', '/api/admin/traffic', async (req, _res, _p, url) => traffic(requireAdmin(req), url));
route('GET', '/api/admin/traffic/:id/log', (req) => { requireAdmin(req); return { found: false }; });

const RANGES: Record<string, [number, number]> = { '24h': [86400e3, 3600e3], '7d': [7 * 86400e3, 86400e3], '30d': [30 * 86400e3, 86400e3], '90d': [90 * 86400e3, 86400e3] };
const TOK = 'COALESCE(total_tok, COALESCE(in_tok,0) + COALESCE(out_tok,0) + COALESCE(reasoning_tok,0))';

route('GET', '/api/stats', async (req, _res, _p, url) => {
  const u = requireUser(req);
  const sp = url.searchParams;
  const admin = u.role === 'admin', all_ = admin && sp.get('scope') === 'all';
  const range = RANGES[sp.get('range') || ''] ? sp.get('range')! : '7d';
  const [span, step] = RANGES[range];
  const tz = clampInt(sp.get('tz') || 0, -840, 840) * 60e3;
  const t = now(), since = Math.floor((t + tz) / step) * step - tz - span + step;

  const poolFilter = sp.get('pool');
  const poolSql = poolFilter === 'private' || poolFilter === 'aistudio2' || poolFilter === 'vertex' || poolFilter === 'external' ? ` AND pool = '${poolFilter}'` : '';
  const scope = (all_ ? '' : ' AND user_id = ' + Number(u.id)) + poolSql;
  const w = `WHERE ts >= ? ${scope}`;

  const tot = one(`SELECT COUNT(*) AS req, SUM(result = 'ok') AS ok, SUM(COALESCE(in_tok,0)) AS i, SUM(COALESCE(out_tok,0)) AS o,
    SUM(COALESCE(reasoning_tok,0)) AS r, SUM(COALESCE(cache_tok,0)) AS c, SUM(${TOK}) AS tok,
    COUNT(DISTINCT auth_id) AS accounts, COUNT(DISTINCT COALESCE(requested_model, model)) AS models, COUNT(DISTINCT user_id) AS users FROM usage ${w}`, since);

  const model = `COALESCE(NULLIF(requested_model, ''), NULLIF(model, ''), '—')`;
  const byModel = all(`SELECT ${model} AS m, COUNT(*) AS req, SUM(COALESCE(in_tok,0)) AS i, SUM(COALESCE(out_tok,0)) AS o,
    SUM(COALESCE(reasoning_tok,0)) AS r, SUM(COALESCE(cache_tok,0)) AS c, SUM(${TOK}) AS tok FROM usage ${w} GROUP BY m ORDER BY tok DESC, req DESC`, since);
  const top = byModel.slice(0, 5).map((r) => r.m);

  const trendRows = all(`SELECT CAST((ts + ?) / ? AS INTEGER) AS b, ${model} AS m, SUM(${TOK}) AS tok, COUNT(*) AS req FROM usage ${w} GROUP BY b, m`, tz, step, since);
  const n = span / step, first = Math.floor((since + tz) / step);
  const trend = Array.from({ length: n }, (_, k) => ({ t: (first + k) * step - tz, by: {} as Record<string, number>, req: 0 }));
  for (const r of trendRows) {
    const b = trend[Number(r.b) - first];
    if (!b) continue;
    const key = top.includes(r.m) ? r.m : '其他';
    b.by[key] = (b.by[key] || 0) + Number(r.tok || 0);
    b.req += Number(r.req);
  }

  const hours = Array(24).fill(0), hoursReq = Array(24).fill(0);
  for (const r of all(`SELECT CAST((ts + ?) / 3600000 AS INTEGER) % 24 AS h, SUM(${TOK}) AS tok, COUNT(*) AS n FROM usage WHERE ts >= ? ${scope} GROUP BY h`, tz, t - 30 * 86400e3)) {
    hours[Number(r.h)] = Number(r.tok || 0);
    hoursReq[Number(r.h)] = Number(r.n || 0);
  }

  const day0 = Math.floor((t + tz) / 86400e3) - 90;
  const heat = Array(91).fill(0), heatReq = Array(91).fill(0);
  for (const r of all(`SELECT CAST((ts + ?) / 86400000 AS INTEGER) AS d, SUM(${TOK}) AS tok, COUNT(*) AS n FROM usage WHERE ts >= ? ${scope} GROUP BY d`, tz, day0 * 86400e3 - tz)) {
    const k = Number(r.d) - day0;
    if (k >= 0 && k < 91) { heat[k] = Number(r.tok || 0); heatReq[k] = Number(r.n || 0); }
  }

  const accRows = all(`SELECT auth_id, MAX(owner_id) AS owner, COUNT(*) AS req, SUM(${TOK}) AS tok FROM usage ${w} AND auth_id IS NOT NULL GROUP BY auth_id ORDER BY tok DESC LIMIT 30`, since);
  const byAccount = accRows.map((r) => {
    const aid = String(r.auth_id);
    if (extpool.isExternalAuthId(aid)) {
      return { name: admin ? extpool.externalDisplayName(aid) : '嫖一点', own: admin, req: Number(r.req), tok: Number(r.tok || 0) };
    }
    const mine = admin || r.owner === u.id;
    const name = mine
      ? (aistudio2.isAIS2(aid) ? aistudio2.ais2Email(aid) || aid : vertex.isManagedVertexFile(aid) ? vertex.vertexDisplayName(aid) : String(one('SELECT email FROM accounts WHERE auth_id = ?', aid)?.email || aid))
      : '共享账号 ' + anonLabel(aid);
    return { name, own: r.owner === u.id, req: Number(r.req), tok: Number(r.tok || 0) };
  });

  const byUser = all_ ? all(`SELECT us.name AS name, COUNT(*) AS req, SUM(${TOK.replace(/(total_tok|in_tok|out_tok|reasoning_tok)/g, 'u.$1')}) AS tok
    FROM usage u LEFT JOIN users us ON us.id = u.user_id WHERE u.ts >= ? ${poolSql.replace(/pool/g, 'u.pool')} GROUP BY u.user_id ORDER BY tok DESC LIMIT 30`, since)
    .map((r) => ({ name: r.name || '—', req: Number(r.req), tok: Number(r.tok || 0) })) : undefined;

  const pf = one(`SELECT COUNT(*) AS n, AVG(COALESCE(cpa_ttft_ms, ttfb_ms)) AS ttft, AVG(latency_ms) AS lat,
    SUM(CASE WHEN COALESCE(cpa_ttft_ms, ttfb_ms) > 0 AND latency_ms > COALESCE(cpa_ttft_ms, ttfb_ms) THEN COALESCE(out_tok,0) + COALESCE(reasoning_tok,0) END) AS gtok,
    SUM(CASE WHEN COALESCE(cpa_ttft_ms, ttfb_ms) > 0 AND latency_ms > COALESCE(cpa_ttft_ms, ttfb_ms) THEN latency_ms - COALESCE(cpa_ttft_ms, ttfb_ms) END) AS gms
    FROM usage ${w} AND result = 'ok'`, since);
  const num = (v: unknown) => Number(v || 0);
  const perf = { n: num(pf?.n), ttft: Math.round(num(pf?.ttft)), latency: Math.round(num(pf?.lat)), speed: num(pf?.gms) ? Math.round(num(pf?.gtok) / num(pf?.gms) * 10000) / 10 : 0 };

  return {
    range, step, admin, scope: all_ ? 'all' : 'mine',
    totals: { req: num(tot?.req), ok: num(tot?.ok), in: num(tot?.i), out: num(tot?.o), think: num(tot?.r), cache: num(tot?.c), tok: num(tot?.tok), accounts: num(tot?.accounts), models: num(tot?.models), users: num(tot?.users) },
    models: byModel.map((r) => ({ name: r.m, req: num(r.req), in: num(r.i), out: num(r.o), think: num(r.r), cache: num(r.c), tok: num(r.tok) })),
    series: [...top, ...(byModel.length > 5 ? ['其他'] : [])],
    trend, hours, hoursReq, heat, heatReq, heatStart: day0 * 86400e3 - tz, byAccount, byUser, perf,
  };
});

// ============================================================================
// 管理后台（用户、全站凭证、设置、机器人、知识库）
// ============================================================================
route('GET', '/api/admin/users', async (req) => {
  requireAdmin(req);
  const since = dayStart();
  const agmAcc = new Map(all("SELECT owner_id, COUNT(*) AS n FROM accounts WHERE backend = 'agm' GROUP BY owner_id").map((r) => [r.owner_id, Number(r.n || 0)]));
  const aisAcc = new Map(all('SELECT owner_id, COUNT(*) AS n FROM aistudio2_accounts GROUP BY owner_id').map((r) => [r.owner_id, Number(r.n || 0)]));
  const keys = new Map(all('SELECT user_id, COUNT(*) AS n FROM api_keys WHERE revoked_at IS NULL GROUP BY user_id').map((r) => [r.user_id, r.n]));
  const reqs = new Map(all(`SELECT user_id, COUNT(*) AS n, SUM(ts >= ?) AS today, SUM(COALESCE(total_tok,0)) AS tok, MAX(ts) AS last FROM usage WHERE user_id IS NOT NULL GROUP BY user_id`, since).map((r) => [r.user_id, r]));

  return all('SELECT * FROM users ORDER BY id').map((u) => {
    const potN = agmAcc.get(u.id) || 0;
    const aisN = aisAcc.get(u.id) || 0;
    const totalAccs = potN + aisN;
    const r = reqs.get(u.id);
    return {
      id: u.id,
      name: u.name,
      handle: u.handle,
      discordId: u.username ? '' : u.discord_id,
      username: u.username || null,
      role: u.role,
      active: !!u.active,
      reason: u.disabled_reason,
      accounts: totalAccs,
      potAccounts: potN,
      ais2Accounts: aisN,
      private: potN,
      keys: Number(keys.get(u.id) || 0),
      reqToday: Number(r?.today || 0),
      reqTotal: Number(r?.n || 0),
      tokens: Number(r?.tok || 0),
      lastActive: Math.max(Number(r?.last || 0), Number(u.last_login || 0)) || null,
      created: u.created_at,
    };
  });
});

function checkNewPassword(pw: unknown): string {
  const s = typeof pw === 'string' ? pw : '';
  if (s.length < 8 || s.length > 128) throw new HttpError(400, 'weak_password');
  return s;
}

route('POST', '/api/admin/users/sync-names', async (req) => {
  requireAdmin(req);
  return await syncDiscordUserNames();
});

route('POST', '/api/admin/users', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  const username = String(b.username || '').trim().toLowerCase();
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new HttpError(400, 'invalid_username');
  const pw = checkNewPassword(b.password);
  if (one('SELECT 1 FROM users WHERE username = ? OR discord_id = ?', username, 'local:' + username)) throw new HttpError(409, 'username_taken');
  const r = run(
    'INSERT INTO users(discord_id, name, handle, role, username, pass_hash, created_at) VALUES(?,?,?,?,?,?,?)',
    'local:' + username, str(b.name, 40) || username, username, b.role === 'admin' ? 'admin' : 'user', username, hashPassword(pw), now(),
  );
  return { id: Number(r.lastInsertRowid) };
});

route('PATCH', '/api/admin/users/:id', async (req, _res, p) => {
  const me = requireAdmin(req);
  const id = Number(p.id);
  if (id === me.id) throw new HttpError(400, 'cannot_change_self');
  if (!one('SELECT 1 FROM users WHERE id = ?', id)) throw new HttpError(404, 'not_found');
  const b = await readJSON(req);
  if (typeof b.active === 'boolean') await setUserActive(id, b.active, 'admin');
  if (b.role === 'admin' || b.role === 'user') run('UPDATE users SET role = ? WHERE id = ?', b.role, id);
  if (b.password !== undefined) {
    if (!one('SELECT 1 FROM users WHERE id = ? AND username IS NOT NULL', id)) throw new HttpError(400, 'not_password_user');
    run('UPDATE users SET pass_hash = ? WHERE id = ?', hashPassword(checkNewPassword(b.password)), id);
    run('DELETE FROM sessions WHERE user_id = ?', id);
  }
  return { ok: true };
});

route('GET', '/api/admin/accounts', async (req) => {
  requireAdmin(req);
  const c = await agm.listAllOwnedAccounts(true);
  const rows = new Map(all("SELECT * FROM accounts WHERE backend = 'agm'").map((r) => [String(r.auth_id), r]));
  const users = new Map(all('SELECT id, name FROM users').map((u) => [Number(u.id), String(u.name)]));
  return c.list.map((cred) => {
    const r = rows.get(cred.id) || { auth_id: cred.id, owner_id: cred.userId || null, sleep_at: null };
    const ownerId = r.owner_id ? Number(r.owner_id) : cred.userId || null;
    const exitInfo = ownerId ? formatAgmExitProxy(ownerId, cred.id, cred.email) : { nodeId: '', proxy: null };
    return {
      id: cred.id,
      email: cred.email,
      type: cred.type,
      name: cred.note,
      ownerId,
      owner: ownerId ? users.get(ownerId) || '' : null,
      proxy: exitInfo.proxy,
      nodeId: exitInfo.nodeId,
      active: !cred.disabled,
      asleep: !!r.sleep_at,
      ...accState(cred),
      action: actionOf(r as Row),
    };
  });
});

route('PATCH', '/api/admin/accounts/:id', async (req, _res, p) => {
  requireAdmin(req);
  const row = one("SELECT * FROM accounts WHERE auth_id = ? AND backend = 'agm'", p.id);
  if (!row || !row.owner_id) throw new HttpError(404, 'not_found');
  const ownerId = Number(row.owner_id);
  const creds = await agm.listUserAccounts(ownerId, { wake: true });
  const cred = creds.byId.get(p.id);
  if (!cred) throw new HttpError(404, 'not_found');
  const b = await readJSON(req);
  if (b.ownerId !== undefined) throw new HttpError(400, 'owner_fixed');
  if (typeof b.active === 'boolean' && b.active === cred.disabled) {
    await agm.setAccountEnabled(ownerId, p.id, b.active, b.active ? undefined : '管理员停用');
    clearAction(p.id);
  }
  return { ok: true };
});

route('GET', '/api/admin/usage', (req) => {
  requireAdmin(req);
  const t = one(
    `SELECT COUNT(*) AS total,
            SUM(pool='private') AS priv,
            SUM(pool='aistudio2') AS ais2,
            SUM(result='no_account') AS na,
            SUM(COALESCE(total_tok,0)) AS tok
     FROM usage WHERE ts >= ?`,
    dayStart(),
  );
  return {
    total: Number(t?.total || 0),
    private: Number(t?.priv || 0),
    aistudio2: Number(t?.ais2 || 0),
    rejected: Number(t?.na || 0),
    tokens: Number(t?.tok || 0),
    breaker: breakerState(),
    alarms: all('SELECT ts, kind, detail FROM alarms ORDER BY id DESC LIMIT 20'),
  };
});

route('POST', '/api/admin/breaker/reset', (req) => {
  requireAdmin(req);
  resetBreaker();
  return { ok: true, breaker: breakerState() };
});

route('GET', '/api/admin/site', (req) => {
  requireAdmin(req);
  return site.siteView();
});

const switches = () => ({
  mentions: getSetting('bot_mentions') !== '0',
  proactive: getSetting('bot_proactive') === '1',
  stockOnly: getSetting('bot_stock_only') === '1',
  shops: getSetting('shops_on') !== '0',
});
route('GET', '/api/admin/switches', (req) => { requireAdmin(req); return switches(); });
route('PUT', '/api/admin/switches', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  for (const [k, key] of [['mentions', 'bot_mentions'], ['proactive', 'bot_proactive'], ['stockOnly', 'bot_stock_only'], ['shops', 'shops_on']] as const) {
    if (b[k] === undefined) continue;
    if (typeof b[k] !== 'boolean') throw new HttpError(400, 'invalid');
    setSetting(key, b[k] ? '1' : '0');
  }
  return switches();
});

route('GET', '/api/admin/stock', async (req, _res, _p, url) => {
  requireAdmin(req);
  try { return await stockAdmin(url.searchParams.get('refresh') === '1'); } catch (e) { throw new HttpError(502, 'shop_unreachable: ' + (e as Error).message); }
});
route('PUT', '/api/admin/stock', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  if (!Array.isArray(b.watched)) throw new HttpError(400, 'invalid');
  return { watched: setWatched(b.watched) };
});

route('GET', '/api/admin/bot', async (req) => {
  requireAdmin(req);
  return { ...(await botStatus()), chat: { ...chatStatus, model: chatModel(), source: chatSource() } };
});

route('GET', '/api/admin/botchat', async (req) => {
  const admin = requireAdmin(req);
  const models = new Set<string>();
  const myAgm = await agm.listUserAccounts(admin.id, { wake: false });
  for (const c of myAgm.list) {
    for (const m of c.rawModels || []) models.add(m);
  }
  const sortedModels = [...models].sort();
  const sources = [{ id: 'agm', name: '站长个人号（AGM）', models: sortedModels }];
  return {
    model: chatModel(),
    source: chatSource(),
    external: botAPISettings(),
    sources,
    prompt: chatPrompt(),
    custom: !!getSetting('bot_llm_prompt'),
    defaultPrompt: DEFAULT_PROMPT,
    models: sortedModels,
  };
});

route('PUT', '/api/admin/botchat', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  const changes: [string, string][] = [];
  const rawSource = b.source === undefined ? chatSource() : (b.source === 'cpa' ? 'agm' : b.source);
  if (rawSource !== 'agm' && rawSource !== 'external') throw new HttpError(400, '来源无效');
  if (b.source !== undefined) changes.push(['bot_llm_source', String(rawSource)]);
  if (b.model !== undefined) {
    if (typeof b.model !== 'string' || !/^[\w.:\/+-]{1,160}$/.test(b.model)) throw new HttpError(400, '模型名无效');
    changes.push([rawSource === 'external' ? 'bot_api_model' : 'bot_llm_model', b.model]);
  }
  let url = botAPISettings().url, keySet = botAPISettings().keySet;
  if (b.external !== undefined) {
    if (!b.external || typeof b.external !== 'object' || Array.isArray(b.external)) throw new HttpError(400, 'API 配置无效');
    if (b.external.url !== undefined) {
      try { url = normalizeBotURL(b.external.url); } catch { throw new HttpError(400, '请填写有效的 API 地址，例如 https://example.com/v1'); }
      changes.push(['bot_api_url', url]);
    }
    if (b.external.key !== undefined && b.external.key !== '') {
      if (typeof b.external.key !== 'string' || !b.external.key.trim() || b.external.key.length > 8192 || /[\r\n]/.test(b.external.key)) throw new HttpError(400, 'API 密钥无效');
      changes.push(['bot_api_key', sealBotKey(b.external.key.trim())]);
      keySet = true;
    }
  }
  if ((b.source !== undefined || b.model !== undefined || b.external !== undefined) && rawSource === 'external' && (!url || !keySet || !(b.model || botAPISettings().model))) {
    throw new HttpError(400, '请填写 API 地址、密钥和模型名');
  }
  if (b.prompt !== undefined) {
    if (b.prompt !== null && (typeof b.prompt !== 'string' || b.prompt.length > 20000)) throw new HttpError(400, 'invalid_prompt');
    changes.push(['bot_llm_prompt', b.prompt && b.prompt.trim() && b.prompt.trim() !== DEFAULT_PROMPT ? b.prompt.trim() : '']);
  }
  for (const [key, value] of changes) setSetting(key, value);
  return { ok: true, model: chatModel(), source: chatSource(), external: botAPISettings(), custom: !!getSetting('bot_llm_prompt') };
});

route('POST', '/api/admin/botchat/models', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  const models = await fetchBotAPIModels({ url: b.url, key: b.key });
  return { ok: true, models };
});

route('GET', '/api/admin/kb', (req) => { requireAdmin(req); return kbList(); });
route('POST', '/api/admin/kb', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  let title = typeof b.title === 'string' ? b.title : '', body = typeof b.body === 'string' ? b.body : '', source: string | null = null;
  if (typeof b.url === 'string' && b.url) {
    try { const f = await kbFetch(b.url); title ||= f.title; body = f.text; source = b.url; } catch (e) { throw new HttpError(502, 'fetch_failed: ' + (e as Error).message); }
  }
  if (!body.trim()) throw new HttpError(400, 'empty');
  return { id: kbAdd(title, body, source), list: kbList() };
});
route('DELETE', '/api/admin/kb/:id', (req, _res, p) => {
  requireAdmin(req);
  if (!kbDelete(Number(p.id))) throw new HttpError(404, 'not_found');
  return kbList();
});

route('POST', '/api/admin/bot/connect', async (req) => {
  requireAdmin(req);
  try { await connectInteractions(); } catch (e) { throw new HttpError(502, (e as Error).message); }
  return botStatus();
});
route('POST', '/api/admin/bot/test', async (req) => {
  requireAdmin(req);
  if (!(await testMessage())) throw new HttpError(502, 'bot_post_failed');
  return { ok: true };
});
route('PUT', '/api/admin/site', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  try { site.updateSite(b); } catch (e) { throw new HttpError(400, (e as Error).message); }
  registerCommands().catch(() => {});
  return site.siteView();
});

// ============================================================================
// 15 路出口代理管理与用户自助分流（同时支持小锅饭 AGM 与 AI Studio 2）
// ============================================================================
route('GET', '/api/admin/exits', (req) => { requireAdmin(req); return exit.getOverview(); });
route('POST', '/api/admin/exits/toggle', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  return exit.setEnabled(b.enabled !== false);
});
route('POST', '/api/admin/exits/test', async (req) => { requireAdmin(req); return { results: await exit.testNodes() }; });
route('POST', '/api/admin/exits/bind', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  return exit.bindAccount(String(b.kind || ''), String(b.id || ''), String(b.nodeId || ''));
});
route('POST', '/api/admin/exits/distribute', async (req) => {
  requireAdmin(req);
  const b = await readJSON(req);
  return exit.autoDistribute(b.scope === 'unbound' ? 'unbound' : 'all');
});

route('POST', '/api/exits/test', (req) => { requireUser(req); return exit.triggerPublicDelayTest(); });
route('GET', '/api/exits', (req) => exit.getUserExits(requireUser(req).id));
route('POST', '/api/exits/bind', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return exit.bindUserAccount(u.id, String(b.id || ''), String(b.nodeId || ''), typeof b.kind === 'string' ? b.kind : undefined);
});
route('POST', '/api/exits/sub/preview', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return exit.previewSubscription(u.id, String(b.url || ''));
});
route('POST', '/api/exits/sub/save', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return exit.saveSubscriptionNodes(u.id, String(b.parseId || ''), Array.isArray(b.indices) ? b.indices : []);
});
route('POST', '/api/exits/node/:id/check', async (req, _res, p) => {
  const u = requireUser(req);
  return exit.checkUserNodePurity(u.id, Number(p.id));
});
route('POST', '/api/exits/proxy', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return exit.addDirectProxy(u.id, String(b.name || ''), String(b.url || ''));
});
route('DELETE', '/api/exits/nodes/:id', (req, _res, p) => exit.deleteUserNode(requireUser(req).id, Number(p.id)));

// ============================================================================
// Argon 乐园（游乐场：骨头钱包、老虎机、彩票、赛狗、VIP 出口兑换）
// ============================================================================
route('GET', '/api/fun', (req) => fun.overview(requireUser(req)));
route('POST', '/api/fun/claim', (req) => fun.claim(requireUser(req)));
route('POST', '/api/fun/borrow', async (req) => { const u = requireUser(req); return fun.borrow(u, Number((await readJSON(req))?.n)); });
route('POST', '/api/fun/repay', (req) => fun.repay(requireUser(req)));
route('POST', '/api/fun/inf', (req) => fun.toggleInf(requireUser(req)));
route('POST', '/api/fun/slots/boost', async (req) => fun.boostSlots(requireUser(req)));
route('POST', '/api/fun/slots', async (req) => { const u = requireUser(req); return fun.slots(u, Number((await readJSON(req))?.bet)); });
route('POST', '/api/fun/vip-redeem', async (req) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return fun.redeemVip(u, Number(b?.count ?? 1));
});
route('POST', '/api/fun/g4a', async (req) => { const u = requireUser(req); return fun.g4a(u, (await readJSON(req))?.n); });
route('GET', '/api/fun/stream', (req, res) => { requireUser(req); fun.stream(req, res); });
route('POST', '/api/fun/lotto/buy', async (req) => { const u = requireUser(req); const b = await readJSON(req); return fun.lottoBuy(u, b?.nums, b?.sp, b?.mult ?? 1); });
route('POST', '/api/fun/lotto/draw', (req) => { requireAdmin(req); return fun.lottoDrawNow(); });
route('POST', '/api/fun/race', async (req) => { const u = requireUser(req); return fun.raceCreate(u, await readJSON(req)); });
route('GET', '/api/fun/race/:id', (req, _res, p) => fun.raceGet(requireUser(req).id, Number(p.id)));
route('POST', '/api/fun/race/:id/join', (req, _res, p) => fun.raceJoin(requireUser(req), Number(p.id)));
route('POST', '/api/fun/race/:id/dog', async (req, _res, p) => { const u = requireUser(req); return fun.raceDog(u, Number(p.id), (await readJSON(req))?.dog); });
route('POST', '/api/fun/race/:id/pet', async (req, _res, p) => {
  const u = requireUser(req);
  const b = await readJSON(req);
  return fun.racePet(u, Number(p.id), b?.petId === null ? null : Number(b?.petId));
});
route('POST', '/api/fun/race/:id/leave', (req, _res, p) => fun.raceLeave(requireUser(req), Number(p.id)));
route('POST', '/api/fun/race/:id/ready', (req, _res, p) => fun.raceReady(requireUser(req), Number(p.id)));
route('GET', '/api/fun/pets', (req) => fun.listPets(requireUser(req).id));
route('POST', '/api/fun/pets', async (req) => fun.petCreate(requireUser(req), await readJSON(req, 4 * 1024 * 1024)));
route('PATCH', '/api/fun/pets/:id', async (req, _res, p) => fun.petUpdate(requireUser(req), Number(p.id), await readJSON(req, 4 * 1024 * 1024)));
route('DELETE', '/api/fun/pets/:id', (req, _res, p) => fun.petDelete(requireUser(req), Number(p.id)));
route('POST', '/api/fun/admin/pets/:id/reset-avatar', (req, _res, p) => fun.petAdminResetAvatar(requireAdmin(req), Number(p.id)));
route('GET', '/api/fun/pet-avatar/:file', (req, res, p) => {
  requireUser(req);
  const full = fun.petAvatarFilePath(p.file);
  if (!full) throw new HttpError(404, 'not_found');
  const buf = readFileSync(full);
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': String(buf.length),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
});
