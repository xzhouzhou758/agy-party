// 会话管理、账密登录、Discord OAuth2 登录（服务器成员与身份组校验）、开发登录与定期身份组复核
import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import { one, all, run, now, tx, type Row } from './db.ts';
import { HttpError, sha256, token, parseCookies, cookie, sleep, checkPassword, hashPassword } from './util.ts';
import { discord, discordReady, adminIds } from './site.ts';

function safeEq(a: string, b: string): boolean {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

const SID = 'agy_sid';
const OSTATE = 'agy_oauth_state';
const DAPI = 'https://discord.com/api/v10';
const DISCORD_ID_RE = /^\d{5,25}$/;

/** 统一按「服务器群昵称 > 全局显示名 > @用户名」提取 Discord 展示名与 handle */
export function pickDiscordProfile(member: any, user?: any): { name: string; handle: string } | null {
  const u = user || member?.user;
  const nick = typeof member?.nick === 'string' ? member.nick.trim() : '';
  const globalName = typeof u?.global_name === 'string' ? u.global_name.trim() : '';
  const username = typeof u?.username === 'string' ? u.username.trim() : '';
  const name = (nick || globalName || username).slice(0, 64);
  const handle = username.slice(0, 64);
  if (!name && !handle) return null;
  return { name: name || handle, handle };
}

export type User = {
  id: number;
  discord_id: string;
  name: string;
  handle: string;
  role: 'admin' | 'user';
  active: number;
  default_pool: string;
  rotation_mode?: string | null;
  session_salt?: string | null;
  input_limit?: number | null;
  auto_sleep?: number | null;
  ais2_slim?: number | null;
  ais2_models?: string | null;
  ais2_strategy?: string | null;
};

/**
 * 判断当前请求是否为加密 HTTPS 连接：
 * 当开启 COOKIE_SECURE=1 时，若经由 HTTPS 反向代理（X-Forwarded-Proto: https）或 TLS Socket 则附带 Secure；
 * 若通过明文 HTTP（如公网 IP 直连 http://198.51.100.1）访问则自动不带 Secure，防止浏览器拒收登录 Cookie。
 */
export function reqSecure(req: IncomingMessage): boolean {
  return (
    config.cookieSecure &&
    (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https' ||
      Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted))
  );
}

export function currentUser(req: IncomingMessage): User | null {
  const sid = parseCookies(req.headers.cookie)[SID];
  if (!sid) return null;
  const row = one(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    sha256(sid), now(),
  );
  return (row as User) || null;
}

export function requireUser(req: IncomingMessage): User {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'unauthorized');
  // 管理员支持切换普通成员视角预览（前端携带 X-View-As: user）
  if (u.role === 'admin' && req.headers['x-view-as'] === 'user') return { ...u, role: 'user' };
  return u;
}

export function requireAdmin(req: IncomingMessage): User {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'forbidden');
  return u;
}

function startSession(req: IncomingMessage, res: ServerResponse, userId: number, extraCookies: string[] = []) {
  const sid = token(32);
  const maxAge = config.sessionDays * 86400;
  run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)', sha256(sid), userId, now(), now() + maxAge * 1000);
  res.setHeader('Set-Cookie', [cookie(SID, sid, { maxAge, secure: reqSecure(req) }), ...extraCookies]);
}

export function logout(req: IncomingMessage, res: ServerResponse) {
  const sid = parseCookies(req.headers.cookie)[SID];
  if (sid) run('DELETE FROM sessions WHERE token_hash = ?', sha256(sid));
  res.setHeader('Set-Cookie', cookie(SID, '', { maxAge: 0, secure: reqSecure(req) }));
}

function redirect(res: ServerResponse, to: string, cookies?: string[]) {
  const h: Record<string, any> = { Location: to.startsWith('/') ? config.basePath + to : to, 'Cache-Control': 'no-store' };
  if (cookies) h['Set-Cookie'] = cookies;
  res.writeHead(302, h);
  res.end();
}

/** 身份校验通过后创建或更新用户记录；若被管理员封禁则返回 null */
async function upsertUser(discordId: string, name: string, handle: string): Promise<Row | null> {
  const role = adminIds().has(discordId) ? 'admin' : null;
  const u = one('SELECT * FROM users WHERE discord_id = ?', discordId);
  if (!u) {
    run('INSERT INTO users(discord_id, name, handle, role, active, created_at, last_login, role_checked_at) VALUES(?,?,?,?,1,?,?,?)',
      discordId, name, handle, role || 'user', now(), now(), now());
    return one('SELECT * FROM users WHERE discord_id = ?', discordId)!;
  }
  if (!u.active && u.disabled_reason !== 'discord') return null;
  run('UPDATE users SET name = ?, handle = ?, last_login = ?, role_checked_at = ?' + (role ? ", role = 'admin'" : '') + ' WHERE id = ?',
    name, handle, now(), now(), u.id);
  if (!u.active) {
    const affected = await setUserActive(u.id, true, 'discord');
    import('./bot.ts').then((b) => b.notifyUserStatusChange({
      userId: Number(u.id), name, discordId, active: true, reason: 'discord', affectedCreds: affected,
    })).catch(() => {});
  }
  return one('SELECT * FROM users WHERE id = ?', u.id)!;
}

// ---------- Discord OAuth2 登录 ----------
export function discordLogin(req: IncomingMessage, res: ServerResponse) {
  if (!discordReady()) return redirect(res, '/?err=discord_not_configured');
  const d = discord();
  const state = token(18);
  const u = new URL('https://discord.com/oauth2/authorize');
  u.searchParams.set('client_id', d.clientId);
  u.searchParams.set('redirect_uri', d.redirectURI);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'identify guilds guilds.members.read');
  u.searchParams.set('state', state);
  u.searchParams.set('prompt', 'none');
  redirect(res, u.toString(), [cookie(OSTATE, state, { maxAge: 600, secure: reqSecure(req), path: config.basePath + '/auth/discord' })]);
}

async function dfetch(url: string, init: RequestInit): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  let data: any = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

/** 校验用户是否在指定 Discord 服务器内且具备要求的身份组，通过时返回成员信息（含群昵称） */
async function verifyMembership(accessToken: string): Promise<{ err: string | null; member?: any }> {
  const d = discord();
  const auth = { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' };
  const g = await dfetch(`${DAPI}/users/@me/guilds`, { headers: auth });
  if (g.status !== 200 || !Array.isArray(g.data)) return { err: 'discord_api' };
  if (!g.data.some((x: any) => x?.id === d.guildId)) return { err: 'not_in_guild' };
  const m = await dfetch(`${DAPI}/users/@me/guilds/${d.guildId}/member`, { headers: auth });
  if (m.status !== 200) return { err: 'discord_api' };
  if (!d.roleIds.length) return { err: null, member: m.data };
  const roles = new Set<string>(m.data?.roles || []);
  return d.roleIds.some((r) => roles.has(r)) ? { err: null, member: m.data } : { err: 'missing_role' };
}

export async function discordCallback(req: IncomingMessage, res: ServerResponse, url: URL) {
  const clear = cookie(OSTATE, '', { maxAge: 0, secure: reqSecure(req), path: config.basePath + '/auth/discord' });
  const fail = (code: string) => redirect(res, '/?err=' + code, [clear]);
  const state = url.searchParams.get('state') || '';
  const want = parseCookies(req.headers.cookie)[OSTATE];
  if (!state || !want || !safeEq(state, want)) return fail('state');
  const code = url.searchParams.get('code');
  if (!code) return fail(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'code');
  if (!discordReady()) return fail('discord_not_configured');
  const d = discord();
  try {
    const body = new URLSearchParams({
      client_id: d.clientId, client_secret: d.clientSecret, code, grant_type: 'authorization_code', redirect_uri: d.redirectURI,
    });
    const t = await dfetch(`${DAPI}/oauth2/token`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } });
    const at = t.data?.access_token;
    if (!at) return fail('token');
    const me = await dfetch(`${DAPI}/users/@me`, { headers: { Authorization: 'Bearer ' + at } });
    if (me.status !== 200 || !me.data?.id || !me.data?.username) return fail('user');
    const check = await verifyMembership(at);
    if (check.err) return fail(check.err);
    const prof = pickDiscordProfile(check.member, me.data) || {
      name: String(me.data.global_name || me.data.username),
      handle: String(me.data.username),
    };
    const u = await upsertUser(String(me.data.id), prof.name, prof.handle);
    if (!u) return fail('disabled');
    startSession(req, res, u.id, [clear]);
    redirect(res, '/');
  } catch (e) {
    console.error('[discord] 回调异常:', (e as Error)?.message);
    fail('discord_api');
  }
}

// ---------- 本地用户名 + 密码登录（由管理员在后台创建，含防爆破限频） ----------
const loginFails = new Map<string, { n: number; until: number }>();
const DUMMY_HASH = hashPassword(token(12));

function verifyAccountPassword(req: IncomingMessage, username: string, password: string, user?: Row): boolean {
  const ip = String((config.trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || '');
  const tNow = now();
  if (loginFails.size > 500) {
    for (const [k, v] of loginFails) if (v.until <= tNow) loginFails.delete(k);
    while (loginFails.size > 2000) {
      const first = loginFails.keys().next().value;
      if (first === undefined) break;
      loginFails.delete(first);
    }
  }
  const ipKey = `ip:${ip}`;
  const fIp = loginFails.get(ipKey);
  if (fIp && fIp.n >= 25 && fIp.until > tNow) throw new HttpError(429, 'too_many_attempts');
  const failKey = `${ip}:${username}`;
  const f = loginFails.get(failKey);
  if (f && f.n >= 8 && f.until > tNow) throw new HttpError(429, 'too_many_attempts');
  const ok = checkPassword(password, user?.pass_hash || DUMMY_HASH) && !!user?.pass_hash;
  if (!ok) {
    const cur = f && f.until > tNow ? f : { n: 0, until: 0 };
    loginFails.set(failKey, { n: cur.n + 1, until: tNow + 15 * 60000 });
    const curIp = fIp && fIp.until > tNow ? fIp : { n: 0, until: 0 };
    loginFails.set(ipKey, { n: curIp.n + 1, until: tNow + 15 * 60000 });
    return false;
  }
  loginFails.delete(failKey);
  loginFails.delete(ipKey);
  return true;
}

export function passwordLogin(req: IncomingMessage, res: ServerResponse, body: any) {
  const username = String(body?.username || '').trim().toLowerCase();
  const password = String(body?.password || '');
  if (password.length > 128) throw new HttpError(400, 'bad_credentials');
  const u = username ? one('SELECT * FROM users WHERE username = ?', username) : undefined;
  if (!verifyAccountPassword(req, username, password, u)) throw new HttpError(401, 'bad_credentials');
  if (!u!.active) throw new HttpError(403, 'disabled');
  run('UPDATE users SET last_login = ? WHERE id = ?', now(), u!.id);
  startSession(req, res, u!.id);
}

export function changePassword(req: IncomingMessage, current: unknown, next: string) {
  const user = requireUser(req);
  const credentials = one('SELECT username, pass_hash FROM users WHERE id = ?', user.id);
  if (!credentials?.username || !credentials.pass_hash) throw new HttpError(400, 'not_password_user');
  if (typeof current !== 'string' || !current || current.length > 128 ||
      !verifyAccountPassword(req, credentials.username, current, credentials)) {
    throw new HttpError(400, 'wrong_current_password', '当前密码不正确');
  }
  const nextHash = hashPassword(next);
  const sessionHash = sha256(parseCookies(req.headers.cookie)[SID]);
  tx(() => {
    const updated = run('UPDATE users SET pass_hash = ? WHERE id = ? AND pass_hash = ? AND active = 1',
      nextHash, user.id, credentials.pass_hash);
    if (!updated.changes) throw new HttpError(409, 'password_changed', '密码状态已变化，请重试');
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', user.id, sessionHash);
  });
}

// ---------- 开发登录（仅限回环地址测试使用） ----------
export async function devLogin(req: IncomingMessage, res: ServerResponse, body: any) {
  if (!config.devLogin) throw new HttpError(404, 'not_found');
  const discordId = String(body?.discordId || '').trim();
  if (!/^\d{1,25}$/.test(discordId)) throw new HttpError(400, 'invalid_id');
  const name = String(body?.name || 'dev-' + discordId).slice(0, 40);
  const u = await upsertUser(discordId, name, name);
  if (!u) throw new HttpError(403, 'disabled');
  if (body?.admin === true) run("UPDATE users SET role = 'admin' WHERE id = ?", u.id);
  startSession(req, res, u.id);
}

// ---------- 用户启用 / 封禁（或退群）切换：同步在总 AGM 实例中挂起或恢复该用户名下的凭证 ----------
export async function setUserActive(userId: number, active: boolean, reason: 'admin' | 'discord'): Promise<number> {
  const agm = await import('./agm.ts');
  let affected = 0;
  if (!active) {
    run('UPDATE users SET active = 0, disabled_reason = ? WHERE id = ?', reason, userId);
    run('DELETE FROM sessions WHERE user_id = ?', userId);
    const creds = await agm.listUserAccounts(userId, { maxAgeMs: 0 }).catch(() => null);
    for (const a of all("SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm'", userId)) {
      const aid = String(a.auth_id);
      const cred = creds?.byId.get(aid);
      if (cred && !cred.disabled) {
        try {
          await agm.setAccountEnabled(userId, aid, false, `user_${reason}`);
          run("UPDATE accounts SET suspended = 1 WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, userId);
          affected++;
        } catch (e) {
          console.error('[suspend] 挂起用户凭证失败:', aid, (e as Error).message);
        }
      }
    }
  } else {
    run('UPDATE users SET active = 1, disabled_reason = NULL WHERE id = ?', userId);
    for (const a of all("SELECT auth_id FROM accounts WHERE owner_id = ? AND backend = 'agm' AND suspended = 1", userId)) {
      const aid = String(a.auth_id);
      try {
        await agm.setAccountEnabled(userId, aid, true);
        run("UPDATE accounts SET suspended = 0 WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", aid, userId);
        affected++;
      } catch (e) {
        console.error('[unsuspend] 恢复用户凭证失败:', aid, (e as Error).message);
      }
    }
  }
  return affected;
}

async function fetchGuildMember(guildId: string, botToken: string, discordId: string): Promise<{ status: number; data: any }> {
  const url = `${DAPI}/guilds/${guildId}/members/${discordId}`;
  const headers = { Authorization: 'Bot ' + botToken };
  let r = await dfetch(url, { headers });
  if (r.status === 429) {
    const waitMs = Math.min(10000, Math.max(500, Math.ceil((Number(r.data?.retry_after) || 1) * 1000) + 100));
    await sleep(waitMs);
    r = await dfetch(url, { headers });
  }
  return r;
}

function applyProfileSync(
  u: { id: number; name: string; handle: string },
  member: any,
  touchCheckedAt = false,
): { changed: boolean; name: string; handle: string } {
  const prof = pickDiscordProfile(member);
  const nextName = prof?.name || String(u.name || '');
  const nextHandle = prof?.handle || String(u.handle || '');
  const changed = nextName !== String(u.name || '') || nextHandle !== String(u.handle || '');
  if (changed && touchCheckedAt) {
    run('UPDATE users SET name = ?, handle = ?, role_checked_at = ? WHERE id = ?', nextName, nextHandle, now(), u.id);
  } else if (changed) {
    run('UPDATE users SET name = ?, handle = ? WHERE id = ?', nextName, nextHandle, u.id);
  } else if (touchCheckedAt) {
    run('UPDATE users SET role_checked_at = ? WHERE id = ?', now(), u.id);
  }
  return { changed, name: nextName, handle: nextHandle };
}

export type DiscordNameSyncChange = {
  id: number;
  discordId: string;
  oldName: string;
  name: string;
  oldHandle: string;
  handle: string;
};

export type DiscordNameSyncResult = {
  total: number;
  updated: number;
  unchanged: number;
  notFound: number;
  failed: number;
  changes: DiscordNameSyncChange[];
};

let nameSyncInFlight: Promise<DiscordNameSyncResult> | null = null;

/** 管理员手动一键同步所有活跃 Discord 用户的服务器群昵称与用户名（不触发封禁） */
export function syncDiscordUserNames(opts?: {
  fetchMember?: (discordId: string) => Promise<{ status: number; data: any }>;
  delayMs?: number;
}): Promise<DiscordNameSyncResult> {
  if (nameSyncInFlight && !opts?.fetchMember) return nameSyncInFlight;
  const runSync = async (): Promise<DiscordNameSyncResult> => {
    const d = discord();
    const fetcher = opts?.fetchMember || ((did: string) => fetchGuildMember(d.guildId, d.botToken, did));
    if (!opts?.fetchMember && (!d.botToken || !d.guildId)) {
      throw new HttpError(400, 'discord_not_configured', '尚未配置 Discord 机器人或服务器 ID');
    }
    const delayMs = opts?.delayMs ?? 120;
    const rows = all('SELECT id, discord_id, name, handle FROM users WHERE active = 1 ORDER BY id');
    const out: DiscordNameSyncResult = { total: 0, updated: 0, unchanged: 0, notFound: 0, failed: 0, changes: [] };
    for (const u of rows) {
      const did = String(u.discord_id || '');
      if (!DISCORD_ID_RE.test(did)) continue;
      out.total++;
      try {
        const r = await fetcher(did);
        if (r.status === 200) {
          const oldName = String(u.name || '');
          const oldHandle = String(u.handle || '');
          const res = applyProfileSync({ id: Number(u.id), name: oldName, handle: oldHandle }, r.data, false);
          if (res.changed) {
            out.updated++;
            out.changes.push({ id: Number(u.id), discordId: did, oldName, name: res.name, oldHandle, handle: res.handle });
          } else {
            out.unchanged++;
          }
        } else if (r.status === 404) {
          out.notFound++;
        } else {
          out.failed++;
        }
      } catch {
        out.failed++;
      }
      if (delayMs > 0) await sleep(delayMs);
    }
    return out;
  };
  if (opts?.fetchMember) return runSync();
  nameSyncInFlight = runSync().finally(() => { nameSyncInFlight = null; });
  return nameSyncInFlight;
}

// ---------- 定期复核 Discord 成员、身份组并同步群昵称与用户名 ----------
async function recheckOnce() {
  const d = discord();
  if (!d.botToken || !d.guildId) return;
  const admins = adminIds();
  for (const u of all('SELECT id, discord_id, name, handle, username FROM users WHERE active = 1')) {
    const did = String(u.discord_id || '');
    if (!DISCORD_ID_RE.test(did)) continue;
    // 管理员与同时具备本地账密登录的用户豁免自动停用，仅同步其最新 Discord 昵称与用户名
    const enforceRole = !admins.has(did) && !u.username;
    try {
      const r = await fetchGuildMember(d.guildId, d.botToken, did);
      let ok: boolean | null = null;
      if (r.status === 404) ok = false;
      else if (r.status === 200) ok = !d.roleIds.length || (r.data?.roles || []).some((x: string) => d.roleIds.includes(x));
      if (enforceRole && ok === false) {
        console.log('[recheck] 用户已离开服务器或失去身份组，停用:', u.id);
        const affected = await setUserActive(u.id, false, 'discord');
        import('./bot.ts').then((b) => b.notifyUserStatusChange({
          userId: Number(u.id),
          name: String(u.name || did),
          discordId: did,
          active: false,
          reason: 'discord',
          affectedCreds: affected,
          leftGuild: r.status === 404,
        })).catch(() => {});
      } else if (r.status === 200) {
        const res = applyProfileSync(
          { id: Number(u.id), name: String(u.name || ''), handle: String(u.handle || '') },
          r.data,
          enforceRole && ok === true,
        );
        if (res.changed) console.log('[recheck] 同步用户昵称:', u.id, u.name, '->', res.name, '@' + res.handle);
      }
    } catch {}
    await sleep(500);
  }
}

export function startRoleRecheck() {
  if (config.roleRecheckMinutes <= 0) return;
  const tick = () => recheckOnce().catch((e) => console.error('[recheck]', e?.message));
  setInterval(tick, config.roleRecheckMinutes * 60000).unref();
  setTimeout(tick, 30000).unref();
}

export function pruneSessions() {
  run('DELETE FROM sessions WHERE expires_at < ?', now());
  run('DELETE FROM oauth_flows WHERE created_at < ?', now() - 3600000);
}
