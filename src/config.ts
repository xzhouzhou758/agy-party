// 运行时环境变量配置（进程启动时加载一次）
import process from 'node:process';

const env = process.env;

function str(name: string, def = ''): string {
  const v = env[name];
  return v === undefined ? def : v.trim();
}
function int(name: string, def: number): number {
  const v = Number.parseInt(str(name), 10);
  return Number.isFinite(v) ? v : def;
}
function bool(name: string, def = false): boolean {
  const v = str(name).toLowerCase();
  if (!v) return def;
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}
function list(name: string): string[] {
  return str(name).split(',').map((s) => s.trim()).filter(Boolean);
}

const dataDir = str('DATA_DIR', './data');

export const config = {
  host: str('HOST', '127.0.0.1'),
  port: int('PORT', 8320),
  dataDir,
  publicURL: str('PUBLIC_URL', '').replace(/\/+$/, ''), // 展示给用户的 API 根地址，如 https://party.example.com
  basePath: str('BASE_PATH', '').replace(/\/+$/, '').replace(/^(?=[^/])/, '/'), // 子路径前缀，如 /xgf
  cookieSecure: bool('COOKIE_SECURE', true),
  sessionDays: int('SESSION_DAYS', 14),
  trustProxy: bool('TRUST_PROXY', true),

  // 单共享总 AGM 容器（agy-pot-agm）多租户安全转发配置
  agmBaseUrl: str('AGM_BASE_URL', 'http://127.0.0.1:8890').replace(/\/+$/, ''),
  agmApiKey: str('AGM_API_KEY', ''),
  agmAdminPassword: str('AGM_ADMIN_PASSWORD', ''),
  agmKeepaliveMs: int('AGM_KEEPALIVE_MS', 15_000), // 网关 SSE 延迟预心跳与空闲补心跳周期（默认 15 秒）
  allowHeader: str('ALLOW_HEADER', 'X-AGM-Allowed-Accounts'), // 单实例 AGM 账号选号白名单隔离请求头

  // 配额定时巡检间隔（分钟，0 表示关闭后台自动巡检）
  quotaRefreshMinutes: int('QUOTA_REFRESH_MINUTES', 15),

  // Discord 登录与机器人配置
  discordClientID: str('DISCORD_CLIENT_ID'),
  discordClientSecret: str('DISCORD_CLIENT_SECRET'),
  discordRedirectURI: str('DISCORD_REDIRECT_URI'),
  discordGuildID: str('DISCORD_GUILD_ID'),
  discordRoleIDs: list('DISCORD_ROLE_IDS'),
  discordBotToken: str('DISCORD_BOT_TOKEN'),
  roleRecheckMinutes: int('ROLE_RECHECK_MINUTES', 30),
  adminDiscordIDs: new Set(list('ADMIN_DISCORD_IDS')),

  // AI Studio 2（Mag1cFall/AIStudio2API）配置，密钥为空时关闭该池
  aistudio2URL: str('AISTUDIO2_URL', 'http://127.0.0.1:18803').replace(/\/+$/, ''),
  aistudio2Key: str('AISTUDIO2_API_KEY'),
  aistudio2AdminUser: str('AISTUDIO2_ADMIN_USER', 'admin'),
  aistudio2AdminPass: str('AISTUDIO2_ADMIN_PASSWORD'),
  aistudio2RecheckMinutes: int('AISTUDIO2_RECHECK_MINUTES', 60), // 0 = 关闭

  // 买号 JSON 自动登录隔离引擎（ops/autologin，基于 Camoufox）
  autologinURL: str('AUTOLOGIN_URL', 'http://127.0.0.1:8335').replace(/\/+$/, ''),
  autologinToken: str('AUTOLOGIN_TOKEN'),

  // Vertex AI（赠金 V）复用 CPA v8 配置（通过每用户独立 prefix 与 force-model-prefix 物理隔离）
  vertexCpaUrl: str('VERTEX_CPA_URL', '').replace(/\/+$/, ''),
  vertexCpaApiKey: str('VERTEX_CPA_API_KEY', ''),
  vertexCpaMgmtKey: str('VERTEX_CPA_MGMT_KEY', ''),

  // 共享远程浏览器配置（宿主机 ops/browserd.py），Token 为空时隐藏入口
  browserdURL: str('BROWSERD_URL', 'http://127.0.0.1:8330').replace(/\/+$/, ''),
  browserdToken: str('BROWSERD_TOKEN'),
  browserUpstream: str('BROWSER_UPSTREAM', 'http://127.0.0.1:3010').replace(/\/+$/, ''),
  browserSessionMinutes: int('BROWSER_SESSION_MINUTES', 15),

  // Embedding / Rerank 中转配置目录（sf.ts）
  sfDir: str('SF_DIR', './sf'),

  devLogin: bool('DEV_LOGIN', false),

  maxBodyBytes: int('MAX_BODY_MB', 20) * 1024 * 1024,
  upstreamTimeoutMs: int('UPSTREAM_TIMEOUT_MS', 1200_000), // 上游请求超时默认 20 分钟（1200_000ms）
  usageRetentionDays: int('USAGE_RETENTION_DAYS', 90),
};

export function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost' || host.startsWith('127.');
}

export function validateConfig(): string[] {
  const errs: string[] = [];
  if (config.devLogin && !isLoopback(config.host)) errs.push('DEV_LOGIN=1 refuses to start on a non-loopback HOST');
  if (!/^https?:\/\/\S+$/i.test(config.agmBaseUrl)) errs.push('AGM_BASE_URL must be a valid http(s) URL');
  return errs;
}
