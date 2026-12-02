// 买号渠道 JSON/文本解析、TOTP 动态码校验与隔离自动登录任务调度（含人机验证弹窗代理）
import { createHmac } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { config } from './config.ts';
import { all, one, run, now } from './db.ts';
import { currentUser } from './auth.ts';
import { HttpError, token, seal, unseal } from './util.ts';
import { actionOf } from './accaction.ts';
import * as agm from './agm.ts';
import * as aistudio2 from './aistudio2.ts';
import * as exit from './exit.ts';

export const MAX_AUTOLOGIN_BATCH = 10;
const JOB_TTL_MS = 15 * 60_000;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export type ParsedAccountCredential = {
  index: number;
  email: string;
  password: string;
  totpSecret: string;
  recoveryEmail: string;
  cookieText: string;
  issue: string | null;
};

export type AccountPreview = {
  index: number;
  email: string;
  hasPassword: boolean;
  hasTotp: boolean;
  totpValid: boolean;
  hasRecovery: boolean;
  recoveryHint: string | null;
  hasCookies: boolean;
  ready: boolean;
  mode: 'cookie' | 'login' | 'invalid';
  issue: string | null;
};

export type AutologinStepState =
  | 'queued'
  | 'using_cookie'
  | 'launching'
  | 'logging_in'
  | 'verifying_2fa'
  | 'need_human'
  | 'verifying_account'
  | 'entering_aistudio'
  | 'submitting_appeal'
  | 'importing'
  | 'binding_exit'
  | 'done'
  | 'failed';

export type AutologinItemView = {
  index: number;
  email: string;
  state: AutologinStepState;
  detail: string;
  errorCode?: string;
  humanUrl?: string;
  viewUrl?: string;
  humanExpiresAt?: number;
  accountId?: string;
  tier?: string | null;
  appealedAt?: number | null;
};

export type AutologinJobView = {
  id: string;
  state: 'running' | 'done';
  nodeId: string;
  createdAt: number;
  finishedAt: number | null;
  summary: { total: number; done: number; failed: number; running: number };
  items: AutologinItemView[];
};

type InternalJob = AutologinJobView & {
  userId: number;
  proxyUrl: string;
  inputs: ParsedAccountCredential[];
  activeVncPort: number | null;
  activeWorkerId: string | null;
  cancelled?: boolean;
  sockets: Set<Duplex>;
};

const jobs = new Map<string, InternalJob>();

export const autologinOn = () => !!(config.autologinURL && config.autologinToken);

const EMAIL_RE = /^[^\s@<>'"|]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function isCleanEmail(v: string): boolean {
  return EMAIL_RE.test(v) && !/----|\-\-\-|\|\|/.test(v);
}

/** 脱敏辅助邮箱，避免界面列表暴露完整隐私地址 */
function maskEmailHint(email: string): string | null {
  const s = email.trim();
  const at = s.indexOf('@');
  if (at <= 0) return null;
  const local = s.slice(0, at);
  const head = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${head}***${s.slice(at)}`;
}

/** 从纯 Base32 字符串或 otpauth:// URI 提取标准化 2FA 密钥 */
export function extractTotpSecret(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';
  if (/^otpauth:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      s = u.searchParams.get('secret') || '';
    } catch {
      const m = /[?&]secret=([^&\s]+)/i.exec(s);
      s = m ? m[1] : '';
    }
  }
  return s.replace(/[\s-]+/g, '').toUpperCase();
}

/** 校验提取后的 TOTP 密钥是否为合法 Base32 */
export function isValidTotpSecret(raw: unknown): boolean {
  const clean = extractTotpSecret(raw);
  if (!clean) return false;
  const noPad = clean.replace(/=+$/, '');
  return noPad.length >= 8 && /^[A-Z2-7]+$/.test(noPad) && /^[A-Z2-7]+=*$/.test(clean);
}

/** 本地计算 RFC 6238 6 位 TOTP 动态验证码（可用于前置自检与单测） */
export function generateTotp(raw: string, nowMs = Date.now(), stepSec = 30, digits = 6): string {
  const clean = extractTotpSecret(raw).replace(/=+$/, '');
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) throw new Error('无效的 2FA Base32 密钥');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('无效的 2FA Base32 字符');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const key = Buffer.from(bytes);
  const counter = BigInt(Math.floor(nowMs / 1000 / stepSec));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(counter);
  const hmac = createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    10 ** digits;
  return String(code).padStart(digits, '0');
}

function normKeyName(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** 从对象及其一层嵌套子对象里按候选别名优先级顺序提取字符串字段 */
function pickString(obj: Record<string, any>, aliases: string[]): string {
  const containers: Record<string, any>[] = [obj];
  for (const subKey of ['account', 'credentials', 'credential', 'auth', 'google', 'info', 'user', 'profile', 'twoFactor', 'two_factor', '2fa', 'mfa']) {
    const v = obj[subKey];
    if (v && typeof v === 'object' && !Array.isArray(v)) containers.push(v);
  }
  const normalizedContainers = containers.map((box) => {
    const m = new Map<string, any>();
    for (const [k, v] of Object.entries(box)) m.set(normKeyName(k), v);
    return m;
  });
  for (const alias of aliases) {
    const key = normKeyName(alias);
    for (const m of normalizedContainers) {
      if (!m.has(key)) continue;
      const v = m.get(key);
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'object' && v !== null && !Array.isArray(v) && typeof v.secret === 'string' && v.secret.trim()) {
        return v.secret.trim();
      }
    }
  }
  return '';
}

/** 提取条目自带的 Cookies（兼容数组、Cookie 字符串或 storage_state 结构） */
function pickCookies(obj: Record<string, any>): string {
  const candidates = [
    obj.cookies,
    obj.cookie,
    obj.storage_state?.cookies,
    obj.storageState?.cookies,
    obj.browser?.cookies,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 10) return c.trim();
    if (Array.isArray(c) && c.length > 0 && typeof c[0] === 'object') return JSON.stringify(c);
  }
  return '';
}

function parseJsonObject(obj: Record<string, any>, index: number): ParsedAccountCredential {
  // 先识别嵌在 account / info / raw / note 等字符串字段中的分隔文本（如 "邮箱----密码----2FA"）
  let fromComposite: ParsedAccountCredential | null = null;
  for (const key of ['account', 'credentials', 'credential', 'info', 'raw', 'line', 'note', 'remark']) {
    const val = obj[key];
    if (typeof val === 'string' && /(----|\-\-\-|\|\||\|)/.test(val)) {
      fromComposite = parseTextLine(val, index);
      if (fromComposite) break;
    }
  }

  const rawEmail = pickString(obj, ['email', 'mail', 'gmail', 'user', 'username', 'login', 'login_email', 'account_email', 'google_account', 'account']).toLowerCase();
  const email = isCleanEmail(rawEmail) ? rawEmail : (fromComposite?.email || '');
  const password = pickString(obj, ['password', 'passwd', 'pwd', 'pass', 'login_password', 'google_password']) || fromComposite?.password || '';
  const rawTotp = pickString(obj, [
    'totp_secret', 'totpSecret', 'totp', '2fa', '2fa_secret', 'twofa', 'two_factor', 'two_factor_secret',
    'otp_secret', 'otp', 'secret', 'secret_key', 'secretKey', 'auth_secret', 'ga_secret', 'mfa_secret', 'mfa',
  ]);
  const totpSecret = extractTotpSecret(rawTotp) || fromComposite?.totpSecret || '';
  const recoveryEmail = (pickString(obj, [
    'recovery_email', 'recoveryEmail', 'recovery', 'backup_email', 'backupEmail', 'backup', 'sub_email', 'auxiliary_email', 'assist_email',
  ]) || fromComposite?.recoveryEmail || '').toLowerCase();
  const cookieText = pickCookies(obj);

  let issue: string | null = null;
  if (!email && !cookieText) issue = '未识别到邮箱或 Cookie';
  else if (email && !isCleanEmail(email)) issue = '邮箱格式无效';
  else if (!cookieText && !password) issue = '缺少登录密码（且无可用 Cookie）';
  else if (totpSecret && !isValidTotpSecret(totpSecret)) issue = '2FA 密钥格式无效（应为 Base32 或 otpauth 链接）';
  else if (recoveryEmail && !isCleanEmail(recoveryEmail)) issue = '辅助邮箱格式无效';

  return { index, email, password, totpSecret, recoveryEmail, cookieText, issue };
}

/** 解析常见的号商文本行：如 邮箱----密码----2FA密钥 或 邮箱----密码----辅助邮箱----2FA密钥 */
function parseTextLine(line: string, index: number): ParsedAccountCredential | null {
  const clean = line.trim();
  if (!clean) return null;
  const sep = clean.includes('----') ? '----' : clean.includes('---') ? '---' : clean.includes('||') ? '||' : clean.includes('|') ? '|' : clean.includes('\t') ? '\t' : '';
  if (!sep) return null;
  const parts = clean.split(sep).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const emailIdx = parts.findIndex((p) => isCleanEmail(p));
  if (emailIdx < 0) {
    return { index, email: '', password: parts[1] || '', totpSecret: '', recoveryEmail: '', cookieText: '', issue: '未识别到邮箱地址' };
  }

  const email = parts[emailIdx].toLowerCase();
  let password = '';
  let recoveryEmail = '';
  let totpSecret = '';

  // 号商标准格式中，紧跟在主邮箱之后的非邮箱、非 otpauth 列固定为登录密码，避免 16 位混合字母密码被误判成 Base32 密钥
  let pwdIdx = -1;
  for (let i = emailIdx + 1; i < parts.length; i++) {
    const p = parts[i];
    if (!isCleanEmail(p) && !/^otpauth:\/\//i.test(p)) {
      password = p;
      pwdIdx = i;
      break;
    }
  }

  for (let i = 0; i < parts.length; i++) {
    if (i === emailIdx || i === pwdIdx) continue;
    const part = parts[i];
    if (isCleanEmail(part)) {
      if (!recoveryEmail) recoveryEmail = part.toLowerCase();
      continue;
    }
    if (!totpSecret && (/^otpauth:\/\//i.test(part) || (isValidTotpSecret(part) && part.replace(/[\s-]+/g, '').length >= 16))) {
      totpSecret = extractTotpSecret(part);
    }
  }

  let issue: string | null = null;
  if (!password) issue = '未识别到登录密码';
  return { index, email, password, totpSecret, recoveryEmail, cookieText: '', issue };
}

/** 将渠道 JSON 文件或账号文本解析为标准登录队列（默认最多 10 条，批量凭据托管时可放宽上限） */
export function parseAccountPayload(raw: string, maxItems = MAX_AUTOLOGIN_BATCH): ParsedAccountCredential[] {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) throw new HttpError(400, 'autologin_empty', '请上传买号 JSON 文件或粘贴账号信息');
  if (text.length > 512 * 1024) throw new HttpError(400, 'autologin_too_large', '文件过大，请拆分后上传（限制 512KB）');

  if (text.startsWith('{') || text.startsWith('[')) {
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'autologin_invalid_json', 'JSON 格式解析失败，请检查文件是否完整');
    }

    // 兼容直接上传 Cookie-Editor 数组的情况：引导切到粘贴 Cookie 或直接当 cookie 条目处理
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((c) => c && typeof c === 'object' && 'name' in c && 'value' in c && 'domain' in c)) {
      return [{ index: 0, email: '', password: '', totpSecret: '', recoveryEmail: '', cookieText: text, issue: null }];
    }

    const list: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.accounts)
        ? parsed.accounts
        : Array.isArray(parsed?.list)
          ? parsed.list
          : Array.isArray(parsed?.items)
            ? parsed.items
            : Array.isArray(parsed?.data)
              ? parsed.data
              : parsed && typeof parsed === 'object'
                ? [parsed]
                : [];

    if (!list.length) throw new HttpError(400, 'autologin_empty', 'JSON 中没有识别到账号条目');
    if (list.length > maxItems) {
      throw new HttpError(400, 'autologin_batch_limit', `单批最多支持 ${maxItems} 个账号`);
    }
    return list.map((item, idx) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? parseJsonObject(item, idx)
        : { index: idx, email: '', password: '', totpSecret: '', recoveryEmail: '', cookieText: '', issue: '条目不是有效的 JSON 对象' },
    );
  }

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > maxItems) {
    throw new HttpError(400, 'autologin_batch_limit', `单批最多支持 ${maxItems} 行账号`);
  }
  const out: ParsedAccountCredential[] = [];
  for (const [idx, line] of lines.entries()) {
    const row = parseTextLine(line, idx);
    if (row) out.push(row);
  }
  if (!out.length) {
    throw new HttpError(400, 'autologin_invalid_format', '未识别到账号 JSON 或「邮箱----密码----辅助邮箱----2FA」格式');
  }
  return out;
}

export function toPreview(c: ParsedAccountCredential): AccountPreview {
  const hasPassword = !!c.password;
  const hasTotp = !!c.totpSecret;
  const totpValid = hasTotp && isValidTotpSecret(c.totpSecret);
  const hasRecovery = !!c.recoveryEmail;
  const hasCookies = !!c.cookieText;
  const mode: AccountPreview['mode'] = c.issue
    ? 'invalid'
    : hasCookies
      ? 'cookie'
      : 'login';
  return {
    index: c.index,
    email: c.email || (hasCookies ? 'Cookie 直导条目' : '未识别邮箱'),
    hasPassword,
    hasTotp,
    totpValid,
    hasRecovery,
    recoveryHint: hasRecovery ? maskEmailHint(c.recoveryEmail) : null,
    hasCookies,
    ready: !c.issue,
    mode,
    issue: c.issue,
  };
}

export function previewPayload(raw: string) {
  const list = parseAccountPayload(raw);
  return { accounts: list.map(toPreview), total: list.length };
}

function scrubCredential(c: ParsedAccountCredential) {
  c.password = '';
  c.totpSecret = '';
  c.recoveryEmail = '';
  c.cookieText = '';
}

function summarize(items: AutologinItemView[]) {
  let done = 0, failed = 0, running = 0;
  for (const it of items) {
    if (it.state === 'done') done++;
    else if (it.state === 'failed') failed++;
    else running++;
  }
  return { total: items.length, done, failed, running };
}

function pruneJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.finishedAt && job.finishedAt < cutoff) jobs.delete(id);
  }
}

function jobView(job: InternalJob): AutologinJobView {
  return {
    id: job.id,
    state: job.state,
    nodeId: job.nodeId,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    summary: summarize(job.items),
    items: job.items.map((x) => ({ ...x })),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const WORKER_STAGE_TEXT: Record<string, { state: AutologinStepState; detail: string }> = {
  queued: { state: 'queued', detail: '等待隔离浏览器空位…' },
  launching: { state: 'launching', detail: '正在启动隔离浏览器…' },
  logging_in: { state: 'logging_in', detail: '正在填写 Google 邮箱与密码…' },
  verifying_2fa: { state: 'verifying_2fa', detail: '正在校验 2FA / 安全验证…' },
  need_human: { state: 'need_human', detail: '检测到需要人工验证，请在弹窗中点击完成…' },
  verifying_account: { state: 'verifying_account', detail: '已登录，正在打开 AI Studio 验证页…' },
  entering_aistudio: { state: 'entering_aistudio', detail: '正在进入 AI Studio 并提取 Cookie…' },
  submitting_appeal: { state: 'submitting_appeal', detail: '正在打开并自动填写 403 申诉表单…' },
};

function dropJobSockets(job: InternalJob) {
  job.activeVncPort = null;
  for (const s of job.sockets) s.destroy();
  job.sockets.clear();
}

function buildHumanViewUrl(jobId: string): string {
  const basePrefix = config.basePath ? config.basePath.replace(/^\/+/, '') + '/' : '';
  const wsPath = `${basePrefix}autologin-view/${encodeURIComponent(jobId)}/websockify`;
  return `autologin-view/${encodeURIComponent(jobId)}/vnc.html?autoconnect=1&resize=scale&path=${encodeURIComponent(wsPath)}`;
}

async function runWorkerTask(
  job: InternalJob,
  cred: ParsedAccountCredential,
  opts: { mode: 'aistudio' | 'appeal' | 'verify_aistudio'; appealUrl?: string; verifyUrl?: string },
  onProgress: (state: AutologinStepState, detail: string, extra?: { humanUrl?: string; viewUrl?: string; humanExpiresAt?: number }) => void,
): Promise<{ cookies?: string; appealResult?: any }> {
  if (!autologinOn()) {
    throw new HttpError(503, 'autologin_not_configured', '自动登录浏览器引擎尚未启用，请先配置 agy-autologin 服务');
  }
  const headers = {
    Authorization: 'Bearer ' + config.autologinToken,
    'Content-Type': 'application/json',
  };
  let startRes: Response;
  try {
    startRes = await fetch(config.autologinURL + '/jobs', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: opts.mode,
        appealUrl: opts.appealUrl || undefined,
        verifyUrl: opts.verifyUrl || undefined,
        email: cred.email,
        password: cred.password || '',
        totpSecret: cred.totpSecret || undefined,
        recoveryEmail: cred.recoveryEmail || undefined,
        proxyUrl: job.proxyUrl || undefined,
        timeoutSec: opts.mode === 'verify_aistudio' ? 180 : 110,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new HttpError(502, 'autologin_unreachable', '无法连接到自动登录浏览器引擎，请稍后重试');
  }

  let startJson: any = null;
  try { startJson = await startRes.json(); } catch {}
  if (!startRes.ok || !startJson?.jobId) {
    throw new HttpError(
      startRes.status >= 500 ? 502 : 400,
      String(startJson?.errorCode || 'autologin_failed'),
      String(startJson?.message || `任务启动失败 (${startRes.status})`),
    );
  }

  const workerId = String(startJson.jobId);
  job.activeWorkerId = workerId;
  let deadline = Date.now() + (opts.mode === 'verify_aistudio' ? 240_000 : 145_000);
  let miss404 = 0;
  try {
    while (Date.now() < deadline) {
      if (job.cancelled) throw new HttpError(400, 'cancelled', '用户已手动关闭当前任务');
      await sleep(1100);
      if (job.cancelled) throw new HttpError(400, 'cancelled', '用户已手动关闭当前任务');
      let poll: Response;
      try {
        poll = await fetch(`${config.autologinURL}/jobs/${encodeURIComponent(workerId)}`, {
          headers: { Authorization: 'Bearer ' + config.autologinToken },
          signal: AbortSignal.timeout(10000),
        });
      } catch {
        continue;
      }
      if (poll.status === 404) {
        miss404++;
        if (miss404 >= 2) {
          throw new HttpError(502, 'autologin_worker_lost', '后台浏览器任务已结束或失效，请重新开始');
        }
        continue;
      }
      let st: any = null;
      try { st = await poll.json(); } catch {}
      if (!poll.ok || !st) continue;
      miss404 = 0;

      const hasVnc = Number(st.vncPort) >= 6080 && Number(st.vncPort) <= 6095 && (st.status === 'running' || st.status === 'need_human');
      if (hasVnc) {
        job.activeVncPort = Number(st.vncPort);
      } else if (job.activeVncPort) {
        dropJobSockets(job);
      }
      const viewUrl = hasVnc ? buildHumanViewUrl(job.id) : undefined;

      if (st.status === 'need_human' && hasVnc) {
        const expMs = Number(st.humanExpiresAt) ? Number(st.humanExpiresAt) * 1000 : Date.now() + 210_000;
        deadline = Math.max(deadline, expMs + 35_000);
        onProgress('need_human', String(st.detail || '检测到人机或安全验证，请在弹窗中完成点击'), {
          humanUrl: viewUrl,
          viewUrl,
          humanExpiresAt: expMs,
        });
        continue;
      }

      if (st.stage && WORKER_STAGE_TEXT[st.stage]) {
        const mapped = WORKER_STAGE_TEXT[st.stage];
        onProgress(mapped.state, String(st.detail || mapped.detail), { viewUrl });
      } else if (viewUrl) {
        onProgress('launching', String(st.detail || '正在运行隔离浏览器…'), { viewUrl });
      }
      if (st.status === 'done') {
        if (opts.mode === 'appeal') {
          return { appealResult: st.appealResult || { submitted: true } };
        }
        const cookies = Array.isArray(st.cookies) ? JSON.stringify(st.cookies) : String(st.cookies || '');
        if (!cookies) throw new HttpError(502, 'autologin_no_cookie', '登录完成但未提取到有效 Cookie');
        return { cookies };
      }
      if (st.status === 'failed') {
        throw new HttpError(
          400,
          String(st.errorCode || 'autologin_failed'),
          String(st.message || '自动操作未通过'),
        );
      }
    }
    throw new HttpError(504, 'autologin_timeout', '自动操作超时，请改用「内置浏览器」手动处理或稍后重试');
  } finally {
    dropJobSockets(job);
    job.activeWorkerId = null;
  }
}

async function processJob(job: InternalJob) {
  try {
    for (let i = 0; i < job.inputs.length; i++) {
      if (job.cancelled) break;
      const cred = job.inputs[i];
      const item = job.items[i];
      try {
        if (cred.issue) throw new HttpError(400, 'invalid_credential', cred.issue);

        let cookiePayload = '';
        let imported: any = null;

        if (cred.cookieText) {
          item.state = 'using_cookie';
          item.detail = '正在直接校验内置 Cookie…';
          try {
            imported = await aistudio2.upload(job.userId, cred.cookieText, false);
          } catch (e) {
            // 若自带 Cookie 过期但同条目还有账密，自动回退走浏览器重登
            if (!cred.password) throw e;
            item.state = 'launching';
            item.detail = '自带 Cookie 已失效，自动切换浏览器重登…';
          }
        }

        if (!imported) {
          const wres = await runWorkerTask(job, cred, { mode: 'aistudio' }, (s, detail, extra) => {
            if (job.cancelled) return;
            item.state = s;
            item.detail = detail;
            item.humanUrl = extra?.humanUrl;
            item.viewUrl = extra?.viewUrl;
            item.humanExpiresAt = extra?.humanExpiresAt;
          });
          if (job.cancelled) throw new HttpError(400, 'cancelled', '用户已手动关闭当前任务');
          cookiePayload = wres.cookies || '';
          item.humanUrl = undefined;
          item.viewUrl = undefined;
          item.humanExpiresAt = undefined;
          item.state = 'importing';
          item.detail = '正在导入 AI Studio 并校验可用性…';
          imported = await aistudio2.upload(job.userId, cookiePayload, false);
        }

        const accEmail = String(imported?.email || cred.email || '').trim().toLowerCase();
        if (job.nodeId && accEmail) {
          item.state = 'binding_exit';
          item.detail = '正在自动绑定同出口节点…';
          try {
            await exit.bindUserAccount(job.userId, accEmail, job.nodeId, 'ais2');
          } catch (e) {
            item.state = 'done';
            item.accountId = imported?.id;
            item.tier = imported?.tier || null;
            item.detail = `已导入 AI Studio，但绑定节点失败：${(e as Error).message}`;
            continue;
          }
        }

        item.state = 'done';
        item.accountId = imported?.id;
        item.tier = imported?.tier || null;
        item.detail = job.nodeId ? '导入成功并已绑定同出口节点' : '导入 AI Studio 成功';
      } catch (e) {
        const he = e as HttpError;
        item.humanUrl = undefined;
        item.viewUrl = undefined;
        item.humanExpiresAt = undefined;
        item.state = 'failed';
        item.errorCode = he?.code || 'autologin_failed';
        item.detail = he?.message || '自动登录失败';
      } finally {
        scrubCredential(cred);
      }
    }
  } finally {
    dropJobSockets(job);
    for (const c of job.inputs) scrubCredential(c);
    job.state = 'done';
    if (!job.finishedAt) job.finishedAt = Date.now();
  }
}

export type SavedCredentialMeta = {
  hasPassword: boolean;
  hasTotp: boolean;
  hasRecovery: boolean;
  updatedAt: number;
};

type StoredCredentialPayload = {
  password: string;
  totpSecret: string;
  recoveryEmail: string;
};

/** 从本地托管箱解密读取当前用户指定邮箱的账号凭据（仅后端按需解密使用，绝不下发前端） */
export function loadSavedCredential(userId: number, email: string): StoredCredentialPayload | null {
  const cleanEmail = email.trim().toLowerCase();
  if (!userId || !isCleanEmail(cleanEmail)) return null;
  const row = one('SELECT cred_enc FROM account_credentials WHERE user_id = ? AND email = ?', userId, cleanEmail);
  if (!row?.cred_enc) return null;
  const plain = unseal(String(row.cred_enc));
  if (!plain) return null;
  try {
    const j = JSON.parse(plain);
    const password = typeof j?.password === 'string' ? j.password : '';
    const totpSecret = extractTotpSecret(j?.totpSecret || '');
    const recoveryEmail = typeof j?.recoveryEmail === 'string' && isCleanEmail(j.recoveryEmail) ? j.recoveryEmail.trim().toLowerCase() : '';
    if (!password && !totpSecret && !recoveryEmail) return null;
    return {
      password,
      totpSecret: totpSecret && isValidTotpSecret(totpSecret) ? totpSecret : '',
      recoveryEmail,
    };
  } catch {
    return null;
  }
}

/** 获取指定用户所有已内置加密凭据的非敏布尔摘要 Map（不解密密文，专供列表与弹窗渲染状态） */
export function getSavedCredentialMetaMap(userId: number): Map<string, SavedCredentialMeta> {
  const out = new Map<string, SavedCredentialMeta>();
  if (!userId) return out;
  for (const r of all('SELECT email, has_pwd, has_totp, has_recovery, updated_at FROM account_credentials WHERE user_id = ?', userId)) {
    const em = String(r.email || '').trim().toLowerCase();
    if (!em) continue;
    out.set(em, {
      hasPassword: Number(r.has_pwd) > 0,
      hasTotp: Number(r.has_totp) > 0,
      hasRecovery: Number(r.has_recovery) > 0,
      updatedAt: Number(r.updated_at) || 0,
    });
  }
  return out;
}

/** 获取单个账号已内置加密凭据的非敏布尔摘要 */
export function getSavedCredentialMeta(userId: number, email: string): SavedCredentialMeta | null {
  const cleanEmail = email.trim().toLowerCase();
  if (!userId || !cleanEmail) return null;
  const r = one(
    'SELECT has_pwd, has_totp, has_recovery, updated_at FROM account_credentials WHERE user_id = ? AND email = ?',
    userId, cleanEmail,
  );
  if (!r) return null;
  return {
    hasPassword: Number(r.has_pwd) > 0,
    hasTotp: Number(r.has_totp) > 0,
    hasRecovery: Number(r.has_recovery) > 0,
    updatedAt: Number(r.updated_at) || 0,
  };
}

/** 将单个账号的登录密码/2FA/辅助邮箱 AES-GCM 加密写入个人托管箱（合并保留既有非空字段） */
export function saveUserAccountCredential(
  userId: number,
  cred: { email: string; password?: string; totpSecret?: string; recoveryEmail?: string },
): boolean {
  const cleanEmail = String(cred.email || '').trim().toLowerCase();
  if (!userId || !isCleanEmail(cleanEmail)) return false;

  const existing = loadSavedCredential(userId, cleanEmail);
  const nextPassword = String(cred.password || '').trim() ? String(cred.password) : (existing?.password || '');
  if (!nextPassword) return false;

  const rawTotp = extractTotpSecret(cred.totpSecret || '');
  const nextTotp = rawTotp && isValidTotpSecret(rawTotp) ? rawTotp : (existing?.totpSecret || '');
  const rawRec = String(cred.recoveryEmail || '').trim().toLowerCase();
  const nextRec = rawRec && isCleanEmail(rawRec) ? rawRec : (existing?.recoveryEmail || '');

  const enc = seal(JSON.stringify({ password: nextPassword, totpSecret: nextTotp, recoveryEmail: nextRec }));
  run(
    `INSERT INTO account_credentials(user_id, email, cred_enc, has_pwd, has_totp, has_recovery, updated_at)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(user_id, email) DO UPDATE SET
       cred_enc = excluded.cred_enc,
       has_pwd = excluded.has_pwd,
       has_totp = excluded.has_totp,
       has_recovery = excluded.has_recovery,
       updated_at = excluded.updated_at`,
    userId, cleanEmail, enc, nextPassword ? 1 : 0, nextTotp ? 1 : 0, nextRec ? 1 : 0, now(),
  );
  return true;
}

/** 清除当前用户某账号已托管的加密账密 */
export function deleteSavedCredential(userId: number, email: string): boolean {
  const cleanEmail = email.trim().toLowerCase();
  if (!userId || !cleanEmail) return false;
  const r = run('DELETE FROM account_credentials WHERE user_id = ? AND email = ?', userId, cleanEmail);
  return Number(r.changes || 0) > 0;
}

/** 从单个已解析 JSON 对象顺手抽取账号凭据并加密托管（用于上传 Refresh Token JSON 时自动保留） */
export function saveCredentialsFromJsonObject(userId: number, obj: unknown): boolean {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const parsed = parseJsonObject(obj as Record<string, any>, 0);
  if (!parsed.email || !parsed.password) return false;
  return saveUserAccountCredential(userId, parsed);
}

/** 批量解析多个文本/JSON 文件并加密托管所有包含登录密码的账号条目 */
export function importSavedCredentials(
  userId: number,
  inputs: Array<{ name?: string; text: string }>,
): { saved: number; matched: number; skipped: number; emails: string[] } {
  const savedSet = new Set<string>();
  let skipped = 0;
  for (const inp of inputs) {
    const raw = String(inp?.text || '').trim();
    if (!raw || raw.length > 512 * 1024) {
      skipped++;
      continue;
    }
    let items: ParsedAccountCredential[];
    try {
      items = parseAccountPayload(raw, 500);
    } catch {
      skipped++;
      continue;
    }
    for (const item of items) {
      if (!item.email || !item.password) {
        skipped++;
        continue;
      }
      if (saveUserAccountCredential(userId, item)) {
        savedSet.add(item.email);
      } else {
        skipped++;
      }
    }
  }
  const ownedEmails = new Set<string>();
  for (const r of all('SELECT email FROM accounts WHERE owner_id = ?', userId)) {
    if (r.email) ownedEmails.add(String(r.email).trim().toLowerCase());
  }
  for (const r of all('SELECT email FROM aistudio2_accounts WHERE owner_id = ?', userId)) {
    if (r.email) ownedEmails.add(String(r.email).trim().toLowerCase());
  }
  const emails = [...savedSet];
  const matched = emails.filter((e) => ownedEmails.has(e)).length;
  return { saved: emails.length, matched, skipped, emails };
}

function resolveAppealCredential(
  userId: number,
  accEmail: string,
  input: { raw?: string; password?: string; totpSecret?: string; recoveryEmail?: string },
): ParsedAccountCredential {
  const target = accEmail.trim().toLowerCase();
  const raw = String(input.raw || '').trim();
  if (raw) {
    const parsed = parseAccountPayload(raw);
    const matched = (target ? parsed.find((x) => x.email === target) : null) || (parsed.length === 1 ? parsed[0] : null);
    if (!matched) {
      throw new HttpError(400, 'appeal_email_mismatch', `上传的数据里找不到当前账号（${target}），请核对后再提交`);
    }
    if (matched.email && target && matched.email !== target) {
      throw new HttpError(400, 'appeal_email_mismatch', `上传的账号（${matched.email}）与当前 403 凭证（${target}）不一致`);
    }
    if (!matched.password) throw new HttpError(400, 'missing_password', matched.issue || '未识别到该账号的登录密码');
    const resolved = { ...matched, email: target || matched.email };
    saveUserAccountCredential(userId, resolved);
    return resolved;
  }

  const saved = target ? loadSavedCredential(userId, target) : null;
  const inputPwd = String(input.password || '');
  const password = inputPwd || saved?.password || '';
  if (!password) throw new HttpError(400, 'missing_password', '请拖入买号 JSON 或填写账号密码');
  const rawTotp = extractTotpSecret(input.totpSecret || '');
  if (rawTotp && !isValidTotpSecret(rawTotp)) {
    throw new HttpError(400, 'invalid_2fa', '2FA 密钥格式无效（应为 Base32 或 otpauth 链接）');
  }
  const totpSecret = rawTotp || saved?.totpSecret || '';
  const rawRec = String(input.recoveryEmail || '').trim().toLowerCase();
  if (rawRec && !isCleanEmail(rawRec)) {
    throw new HttpError(400, 'invalid_recovery', '辅助邮箱格式无效');
  }
  const recoveryEmail = rawRec || saved?.recoveryEmail || '';
  const resolved = { index: 0, email: target, password, totpSecret, recoveryEmail, cookieText: '', issue: null };
  if (inputPwd || rawTotp || rawRec) saveUserAccountCredential(userId, resolved);
  return resolved;
}

function assertJobSlotAvailable(userId: number) {
  for (const j of jobs.values()) {
    if (j.userId === userId && j.state === 'running') {
      throw new HttpError(409, 'autologin_busy', '你已有一个正在进行的自动登录任务，请等它完成后再试');
    }
  }
  const activeTotal = [...jobs.values()].filter((j) => j.state === 'running').length;
  if (activeTotal >= 2) {
    throw new HttpError(429, 'autologin_queue_full', '当前自动登录排队人数较多，请稍后再试');
  }
}

function resolveJobProxy(userId: number, nodeId: string): { cleanNode: string; proxyUrl: string } {
  const cleanNode = String(nodeId || '').trim();
  const nodes = exit.loadNodes();
  const proxyUrl = cleanNode ? exit.resolveProxyUrl(cleanNode, nodes, userId) : '';
  if (proxyUrl === null) throw new HttpError(400, 'invalid_node', '所选出口节点不存在或无权使用');
  if (cleanNode && nodes.some((n) => n.id === cleanNode && n.vip)) {
    const vq = Number(one('SELECT vip_quota FROM users WHERE id = ?', userId)?.vip_quota || 0);
    if (vq <= 0) throw new HttpError(400, 'vip_quota_empty', 'VIP 节点次数不足，请先前往游乐场用 20 🦴 兑换');
  }
  return { cleanNode, proxyUrl: proxyUrl || '' };
}

async function processAppealJob(job: InternalJob, authId: string, appealUrl: string) {
  const cred = job.inputs[0];
  const item = job.items[0];
  try {
    const wres = await runWorkerTask(job, cred, { mode: 'appeal', appealUrl }, (s, detail, extra) => {
      if (job.cancelled) return;
      item.state = s;
      item.detail = detail;
      item.humanUrl = extra?.humanUrl;
      item.viewUrl = extra?.viewUrl;
      item.humanExpiresAt = extra?.humanExpiresAt;
    });
    if (job.cancelled) throw new HttpError(400, 'cancelled', '用户已手动关闭当前任务');
    item.humanUrl = undefined;
    item.viewUrl = undefined;
    item.humanExpiresAt = undefined;

    // 提交成功后自动关闭该凭证，并记录 appealed_at 开始计时
    const appealedAt = now();
    await agm.setAccountEnabled(job.userId, authId, false, '已认罪😭，等待解封');
    run(
      `UPDATE accounts
       SET appealed_at = ?, appeal_checked_at = NULL, appeal_released_at = NULL,
           appeal_notified_at = NULL, appeal_check_err = NULL,
           auto_disabled_at = NULL, auto_disabled_reason = NULL, sleep_at = NULL
       WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'`,
      appealedAt, authId, job.userId,
    );

    item.state = 'done';
    item.accountId = authId;
    item.appealedAt = appealedAt;
    item.detail = wres?.appealResult?.alreadyResponded
      ? 'Google 表单显示此前已提交过认罪，已自动关号并开始计时'
      : '已认罪 😭 已自动停用该号并开始计时';
  } catch (e) {
    const he = e as HttpError;
    item.humanUrl = undefined;
    item.viewUrl = undefined;
    item.humanExpiresAt = undefined;
    item.state = 'failed';
    item.errorCode = he?.code || 'appeal_failed';
    item.detail = he?.message || '自动申诉失败';
  } finally {
    scrubCredential(cred);
    dropJobSockets(job);
    job.state = 'done';
    if (!job.finishedAt) job.finishedAt = Date.now();
  }
}

export async function startAppealJob(
  userId: number,
  accountId: string,
  input: { raw?: string; password?: string; totpSecret?: string; recoveryEmail?: string; nodeId?: string },
): Promise<AutologinJobView> {
  pruneJobs();
  if (!autologinOn()) {
    throw new HttpError(503, 'autologin_not_configured', '自动登录浏览器引擎尚未开启，请先启用 agy-autologin 服务');
  }
  assertJobSlotAvailable(userId);

  const row = one("SELECT auth_id, email, action_url, action_kind, appealed_at FROM accounts WHERE auth_id = ? AND owner_id = ? AND backend = 'agm'", accountId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该个人凭证');
  const act = actionOf(row);
  if (!act) throw new HttpError(400, 'no_action_url', '该凭证当前没有待处理的 403 验证或申诉链接');

  const email = String(row.email || '').trim().toLowerCase();
  const cred = resolveAppealCredential(userId, email, input);
  const fallbackNode = input.nodeId !== undefined ? input.nodeId : exit.getAgmAccountExitInfo(userId, accountId, email).nodeId;
  const { cleanNode, proxyUrl } = resolveJobProxy(userId, fallbackNode);

  const id = 'al_' + token(10);
  const job: InternalJob = {
    id,
    userId,
    state: 'running',
    nodeId: cleanNode,
    proxyUrl,
    createdAt: Date.now(),
    finishedAt: null,
    inputs: [cred],
    items: [{
      index: 0,
      email: email || accountId,
      state: 'queued',
      detail: '已加入队列…',
    }],
    summary: { total: 1, done: 0, failed: 0, running: 1 },
    activeVncPort: null,
    activeWorkerId: null,
    sockets: new Set<Duplex>(),
  };
  jobs.set(id, job);
  void processAppealJob(job, String(row.auth_id), act.url);
  return jobView(job);
}

/** 解析 AI Studio 内置验证凭证：支持买号 JSON 自动匹配、手填账密、已托管内置凭据自动回填或全留空手动弹窗 */
function resolveAis2VerifyCredential(
  userId: number,
  accEmail: string,
  input: { raw?: string; password?: string; totpSecret?: string; recoveryEmail?: string },
): ParsedAccountCredential {
  const target = accEmail.trim().toLowerCase();
  const raw = String(input.raw || '').trim();
  if (raw) {
    const parsed = parseAccountPayload(raw);
    const matched = (target ? parsed.find((x) => x.email === target) : null) || (parsed.length === 1 ? parsed[0] : null);
    if (!matched) {
      throw new HttpError(400, 'verify_email_mismatch', `上传的数据里找不到当前账号（${target}），请核对后再提交`);
    }
    if (matched.email && target && matched.email !== target) {
      throw new HttpError(400, 'verify_email_mismatch', `上传的账号（${matched.email}）与当前 AI Studio 账号（${target}）不一致`);
    }
    const resolved = { ...matched, email: target || matched.email, cookieText: '' };
    if (resolved.password) saveUserAccountCredential(userId, resolved);
    return resolved;
  }

  const saved = target ? loadSavedCredential(userId, target) : null;
  const inputPwd = String(input.password || '');
  const password = inputPwd || saved?.password || '';
  const rawTotp = extractTotpSecret(input.totpSecret || '');
  if (rawTotp && !isValidTotpSecret(rawTotp)) {
    throw new HttpError(400, 'invalid_2fa', '2FA 密钥格式无效（应为 Base32 或 otpauth 链接）');
  }
  const totpSecret = rawTotp || saved?.totpSecret || '';
  const rawRec = String(input.recoveryEmail || '').trim().toLowerCase();
  if (rawRec && !isCleanEmail(rawRec)) {
    throw new HttpError(400, 'invalid_recovery', '辅助邮箱格式无效');
  }
  const recoveryEmail = rawRec || saved?.recoveryEmail || '';
  const resolved = { index: 0, email: target, password, totpSecret, recoveryEmail, cookieText: '', issue: null };
  if (inputPwd || (password && (rawTotp || rawRec))) saveUserAccountCredential(userId, resolved);
  return resolved;
}

async function processAis2VerifyJob(job: InternalJob, _accountId: string, verifyUrl: string) {
  const cred = job.inputs[0];
  const item = job.items[0];
  try {
    const wres = await runWorkerTask(job, cred, { mode: 'verify_aistudio', verifyUrl }, (s, detail, extra) => {
      if (job.cancelled) return;
      item.state = s;
      item.detail = detail;
      item.humanUrl = extra?.humanUrl;
      item.viewUrl = extra?.viewUrl;
      item.humanExpiresAt = extra?.humanExpiresAt;
    });
    if (job.cancelled) throw new HttpError(400, 'cancelled', '用户已手动关闭当前任务');
    const cookiePayload = wres.cookies || '';
    item.humanUrl = undefined;
    item.viewUrl = undefined;
    item.humanExpiresAt = undefined;
    item.state = 'importing';
    item.detail = '验证完成，正在自动重新导入 AI Studio 恢复入池…';

    const imported = await aistudio2.upload(job.userId, cookiePayload, false);
    const accEmail = String(imported?.email || cred.email || '').trim().toLowerCase();
    if (job.nodeId && accEmail) {
      item.state = 'binding_exit';
      item.detail = '正在同步绑定同出口节点…';
      try {
        await exit.bindUserAccount(job.userId, accEmail, job.nodeId, 'ais2');
      } catch (e) {
        item.state = 'done';
        item.accountId = imported?.id;
        item.tier = imported?.tier || null;
        item.detail = `验证并重新导入成功，但绑定节点失败：${(e as Error).message}`;
        return;
      }
    }

    item.state = 'done';
    item.accountId = imported?.id;
    item.tier = imported?.tier || null;
    item.detail = job.nodeId ? '验证完成并已自动重新入池（已绑定同出口节点）' : '验证完成并已自动重新入池恢复可用';
  } catch (e) {
    const he = e as HttpError;
    item.humanUrl = undefined;
    item.viewUrl = undefined;
    item.humanExpiresAt = undefined;
    item.state = 'failed';
    item.errorCode = he?.code || 'verify_failed';
    item.detail = he?.message || '内置验证失败';
  } finally {
    scrubCredential(cred);
    dropJobSockets(job);
    job.state = 'done';
    if (!job.finishedAt) job.finishedAt = Date.now();
  }
}

export async function startAis2VerifyJob(
  userId: number,
  accountId: string,
  input: { raw?: string; password?: string; totpSecret?: string; recoveryEmail?: string; nodeId?: string },
): Promise<AutologinJobView> {
  if (!aistudio2.aistudio2On()) throw new HttpError(404, 'not_found');
  pruneJobs();
  if (!autologinOn()) {
    throw new HttpError(503, 'autologin_not_configured', '自动登录浏览器引擎尚未开启，请先启用 agy-autologin 服务');
  }
  assertJobSlotAvailable(userId);

  const row = one('SELECT account_id, email, status, last_error FROM aistudio2_accounts WHERE account_id = ? AND owner_id = ?', accountId, userId);
  if (!row) throw new HttpError(404, 'not_found', '未找到该 AI Studio 账号');

  const email = String(row.email || '').trim().toLowerCase();
  const cred = resolveAis2VerifyCredential(userId, email, input);
  const diag = aistudio2.diagnoseAccountError(String(row.status || 'valid'), row.last_error);
  const verifyUrl = diag?.actionUrl || aistudio2.AIS2_VERIFY_URL;

  const existingBind = one(
    "SELECT node_id FROM exit_bindings WHERE kind = 'ais2' AND (acc_id = ? OR lower(acc_id) = ?) LIMIT 1",
    accountId, email,
  );
  const fallbackNode = input.nodeId !== undefined ? input.nodeId : String(existingBind?.node_id || '');
  const { cleanNode, proxyUrl } = resolveJobProxy(userId, fallbackNode);

  const id = 'al_' + token(10);
  const job: InternalJob = {
    id,
    userId,
    state: 'running',
    nodeId: cleanNode,
    proxyUrl,
    createdAt: Date.now(),
    finishedAt: null,
    inputs: [cred],
    items: [{
      index: 0,
      email: email || accountId,
      state: 'queued',
      detail: '已加入队列…',
    }],
    summary: { total: 1, done: 0, failed: 0, running: 1 },
    activeVncPort: null,
    activeWorkerId: null,
    sockets: new Set<Duplex>(),
  };
  jobs.set(id, job);
  void processAis2VerifyJob(job, String(row.account_id), verifyUrl);
  return jobView(job);
}

export async function startAutologinJob(userId: number, raw: string, nodeId = ''): Promise<AutologinJobView> {
  if (!aistudio2.aistudio2On()) throw new HttpError(404, 'not_found');
  pruneJobs();
  assertJobSlotAvailable(userId);

  const parsed = parseAccountPayload(raw);
  const validCount = parsed.filter((x) => !x.issue).length;
  if (!validCount) {
    throw new HttpError(400, 'autologin_no_valid', parsed[0]?.issue || '没有可导入的有效账号条目');
  }

  // 若包含需要浏览器登录的条目，在入队前先确认引擎已启用
  const needsBrowser = parsed.some((x) => !x.issue && !x.cookieText);
  if (needsBrowser && !autologinOn()) {
    throw new HttpError(503, 'autologin_not_configured', '自动登录浏览器引擎尚未开启，目前仅支持带有效 Cookie 的 JSON 或粘贴 Cookie 导入');
  }

  const curCount = Number(one('SELECT COUNT(*) AS n FROM aistudio2_accounts WHERE owner_id = ?', userId)?.n || 0);
  if (curCount >= 20) {
    throw new HttpError(400, 'aistudio_too_many', '每人最多 20 个号');
  }

  for (const c of parsed) {
    if (!c.issue && c.email && c.password) saveUserAccountCredential(userId, c);
  }

  const { cleanNode, proxyUrl } = resolveJobProxy(userId, nodeId);

  const id = 'al_' + token(10);
  const job: InternalJob = {
    id,
    userId,
    state: 'running',
    nodeId: cleanNode,
    proxyUrl: proxyUrl || '',
    createdAt: Date.now(),
    finishedAt: null,
    inputs: parsed,
    items: parsed.map((c) => ({
      index: c.index,
      email: c.email || (c.cookieText ? 'Cookie 条目' : `条目 #${c.index + 1}`),
      state: c.issue ? 'failed' : 'queued',
      detail: c.issue || '已加入队列…',
      errorCode: c.issue ? 'invalid_credential' : undefined,
    })),
    summary: { total: parsed.length, done: 0, failed: 0, running: parsed.length },
    activeVncPort: null,
    activeWorkerId: null,
    sockets: new Set<Duplex>(),
  };
  jobs.set(id, job);
  void processJob(job);
  return jobView(job);
}

export function getAutologinJob(userId: number, jobId: string): AutologinJobView {
  pruneJobs();
  const job = jobs.get(jobId);
  if (!job || job.userId !== userId) throw new HttpError(404, 'not_found');
  return jobView(job);
}

function terminateJobLocally(job: InternalJob, reason = '已手动关闭当前任务') {
  job.cancelled = true;
  const workerId = job.activeWorkerId;
  dropJobSockets(job);
  for (const c of job.inputs) scrubCredential(c);
  for (const it of job.items) {
    if (it.state !== 'done' && it.state !== 'failed') {
      it.state = 'failed';
      it.errorCode = 'cancelled';
      it.detail = reason;
      it.humanUrl = undefined;
      it.viewUrl = undefined;
      it.humanExpiresAt = undefined;
    }
  }
  job.state = 'done';
  job.finishedAt = Date.now();
  if (workerId && autologinOn()) {
    void fetch(`${config.autologinURL}/jobs/${encodeURIComponent(workerId)}/cancel`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + config.autologinToken },
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
}

export function getActiveAutologinJob(userId: number): AutologinJobView | null {
  pruneJobs();
  for (const j of jobs.values()) {
    if (j.userId === userId && j.state === 'running') return jobView(j);
  }
  return null;
}

export function cancelActiveAutologinJobs(userId: number): { ok: true; closed: number } {
  pruneJobs();
  let closed = 0;
  for (const j of jobs.values()) {
    if (j.userId === userId && j.state === 'running') {
      terminateJobLocally(j, '已手动强制关闭旧任务');
      closed++;
    }
  }
  return { ok: true, closed };
}

export async function resumeAutologinJob(userId: number, jobId: string) {
  const job = jobs.get(jobId);
  if (!job || job.userId !== userId) throw new HttpError(404, 'not_found');
  if (!job.activeWorkerId || !autologinOn()) return { ok: true };
  await fetch(`${config.autologinURL}/jobs/${encodeURIComponent(job.activeWorkerId)}/resume`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.autologinToken },
    signal: AbortSignal.timeout(8000),
  }).catch(() => {});
  return { ok: true };
}

export async function cancelAutologinJob(userId: number, jobId: string) {
  const job = jobs.get(jobId);
  if (!job || job.userId !== userId) throw new HttpError(404, 'not_found');
  terminateJobLocally(job);
  return { ok: true, job: jobView(job) };
}

// ---------- 同源人工验证 noVNC 代理（严格校验用户身份与任务归属） ----------
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer', 'host', 'cookie', 'authorization', 'content-length']);

function parseViewPath(pathname: string): { jobId: string; restPath: string } | null {
  const m = /^\/autologin-view\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m) return null;
  try {
    return { jobId: decodeURIComponent(m[1]), restPath: m[2] || '/' };
  } catch {
    return null;
  }
}

function authorizedViewJob(req: IncomingMessage, jobId: string): InternalJob | null {
  const job = jobs.get(jobId);
  if (!job || job.state !== 'running' || !job.activeVncPort) return null;
  const u = currentUser(req);
  if (!u || u.id !== job.userId) return null;
  return job;
}

export async function handleAutologinView(req: IncomingMessage, res: ServerResponse, url: URL) {
  const parsed = parseViewPath(url.pathname);
  if (!parsed) throw new HttpError(404, 'not_found');
  const job = authorizedViewJob(req, parsed.jobId);
  if (!job || !job.activeVncPort) throw new HttpError(403, 'forbidden');

  const host = new URL(config.autologinURL).hostname || '127.0.0.1';
  const headers: Record<string, any> = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith('x-forwarded') && k !== 'x-real-ip') headers[k] = v;
  if (req.headers['content-length']) headers['content-length'] = req.headers['content-length'];

  return new Promise<void>((resolve) => {
    const up = http.request({ hostname: host, port: job.activeVncPort!, path: parsed.restPath + url.search, method: req.method, headers }, (ur) => {
      const h: Record<string, any> = {};
      for (const [k, v] of Object.entries(ur.headers)) if (!HOP.has(k) && k !== 'set-cookie' && k !== 'x-frame-options' && k !== 'content-security-policy') h[k] = v;
      h['x-frame-options'] = 'SAMEORIGIN';
      h['cache-control'] = 'no-store';
      res.writeHead(ur.statusCode || 502, h);
      ur.pipe(res);
      ur.on('end', () => resolve());
      ur.on('error', () => { res.destroy(); resolve(); });
    });
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"error":"autologin_view_unavailable"}');
      else res.destroy();
      resolve();
    });
    req.pipe(up);
  });
}

function refuseSocket(socket: Duplex, status: string) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function handleAutologinViewUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  socket.on('error', () => socket.destroy());
  let pathname: string, search: string;
  try {
    const u = new URL(req.url || '/', 'http://local');
    pathname = u.pathname;
    search = u.search;
  } catch {
    return refuseSocket(socket, '400 Bad Request');
  }
  if (config.basePath && pathname.startsWith(config.basePath + '/')) {
    pathname = pathname.slice(config.basePath.length);
  }
  const parsed = parseViewPath(pathname);
  if (!parsed) return refuseSocket(socket, '404 Not Found');
  const job = authorizedViewJob(req, parsed.jobId);
  if (!job || !job.activeVncPort) return refuseSocket(socket, '403 Forbidden');

  const host = new URL(config.autologinURL).hostname || '127.0.0.1';
  const up = net.connect(job.activeVncPort, host);
  job.sockets.add(socket);
  job.sockets.add(up);
  const drop = () => { socket.destroy(); up.destroy(); job.sockets.delete(socket); job.sockets.delete(up); };
  socket.on('close', drop);
  up.on('close', drop);
  up.on('error', drop);
  up.on('connect', () => {
    let raw = `${req.method} ${parsed.restPath + search} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i].toLowerCase();
      if (k === 'cookie' || k === 'authorization' || k.startsWith('x-forwarded') || k === 'x-real-ip') continue;
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    up.write(raw + '\r\n');
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
}
