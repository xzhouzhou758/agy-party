// 门户 SQLite 数据库初始化与通用查询封装（基于 Node 24 内置 node:sqlite）
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(join(config.dataDir, 'portal.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 3000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  discord_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  disabled_reason TEXT,             -- 'admin' | 'discord'
  default_pool TEXT NOT NULL DEFAULT 'private',
  created_at INTEGER NOT NULL,
  last_login INTEGER,
  role_checked_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exit_bindings (
  kind TEXT NOT NULL,
  acc_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, acc_id)
);

CREATE TABLE IF NOT EXISTS user_exit_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  config_json TEXT NOT NULL,
  port INTEGER,
  proxy_url TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS proxies (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- 凭证归属与配额缓存表（兼容历史记录与纯小锅饭 AGM 槽位凭证）
CREATE TABLE IF NOT EXISTS accounts (
  auth_id TEXT PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL DEFAULT '',
  shared INTEGER NOT NULL DEFAULT 0,
  proxy_id INTEGER UNIQUE REFERENCES proxies(id) ON DELETE SET NULL,
  suspended INTEGER NOT NULL DEFAULT 0,
  quota_json TEXT,
  quota_at INTEGER,
  quota_err TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  pool TEXT NOT NULL CHECK (pool IN ('private','shared','aistudio2','vertex','external')),
  key_hash TEXT NOT NULL UNIQUE,
  tail TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  last_used_at INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- 网关单次请求审计与用量记录表（永不落库请求/响应正文）
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  user_id INTEGER,
  key_id INTEGER,
  pool TEXT NOT NULL,
  auth_id TEXT,
  owner_id INTEGER,
  model TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL,
  result TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  stream INTEGER NOT NULL DEFAULT 0,
  request_id TEXT,
  in_tok INTEGER,
  out_tok INTEGER,
  total_tok INTEGER
);
CREATE INDEX IF NOT EXISTS usage_user_ts ON usage(user_id, ts);
CREATE INDEX IF NOT EXISTS usage_owner_ts ON usage(owner_id, ts);
CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts);
CREATE INDEX IF NOT EXISTS usage_req ON usage(request_id);

CREATE TABLE IF NOT EXISTS alarms (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_flows (
  state TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  auth_id TEXT,
  message TEXT
);
`);

// 本地用户名密码账号支持（管理员后台创建，discord_id 为 'local:<username>'）
if (!(db.prepare("SELECT name FROM pragma_table_info('users') WHERE name = 'pass_hash'").get())) {
  db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  db.exec('ALTER TABLE users ADD COLUMN pass_hash TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username) WHERE username IS NOT NULL');
}
if (!(db.prepare("SELECT name FROM pragma_table_info('api_keys') WHERE name = 'key_enc'").get())) db.exec('ALTER TABLE api_keys ADD COLUMN key_enc TEXT');
if (!(db.prepare("SELECT name FROM pragma_table_info('usage') WHERE name = 'cache_tok'").get())) db.exec('ALTER TABLE usage ADD COLUMN cache_tok INTEGER');
if (!(db.prepare("SELECT name FROM pragma_table_info('usage') WHERE name = 'ttfb_ms'").get())) db.exec('ALTER TABLE usage ADD COLUMN ttfb_ms INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS usage_auth_ts ON usage(auth_id, ts)');

const addCol = (table: string, col: string, type: string) => {
  if (!(db.prepare(`SELECT name FROM pragma_table_info('${table}') WHERE name = ?`).get(col))) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
};
addCol('usage', 'requested_model', 'TEXT');   // 客户端原始请求的模型别名
addCol('usage', 'upstream_model', 'TEXT');    // 上游实际映射执行的模型名
addCol('usage', 'reasoning_tok', 'INTEGER');  // 思考 Token 数
addCol('usage', 'cache_write_tok', 'INTEGER');
addCol('usage', 'attempts', 'INTEGER');
addCol('usage', 'cpa_ttft_ms', 'INTEGER');
addCol('usage', 'cpa_latency_ms', 'INTEGER');
addCol('usage', 'upstream_status', 'INTEGER');
addCol('usage', 'reasoning_effort', 'TEXT');
addCol('usage', 'reason', 'TEXT');            // 非成功请求的可读原因摘要
addCol('usage', 'in_est', 'INTEGER');         // 请求体预估输入 Token 数

// Discord 机器人连续报错与超大输入提醒记录
db.exec(`CREATE TABLE IF NOT EXISTS bot_user_alerts (user_id INTEGER PRIMARY KEY, err_streak INTEGER, err_at INTEGER, big_at INTEGER)`);

// 凭证异常自动停用、闲置休眠、Google 403 验证/申诉链接及 AGM 后端标识列
addCol('accounts', 'auto_disabled_at', 'INTEGER');
addCol('accounts', 'sleep_at', 'INTEGER');
addCol('accounts', 'auto_disabled_reason', 'TEXT');
addCol('accounts', 'action_url', 'TEXT');
addCol('accounts', 'action_kind', 'TEXT'); // 'verify' | 'appeal'
addCol('accounts', 'action_at', 'INTEGER');
addCol('accounts', 'appealed_at', 'INTEGER');        // 最近一次提交 403 申诉的时间戳（毫秒）
addCol('accounts', 'appeal_checked_at', 'INTEGER');  // 最近一次认罪号探狱时间戳（毫秒）
addCol('accounts', 'appeal_released_at', 'INTEGER'); // 首次确认认罪号已解封放出的时间戳（毫秒）
addCol('accounts', 'appeal_notified_at', 'INTEGER'); // Discord 解封报喜已发送的时间戳（毫秒）
addCol('accounts', 'appeal_check_err', 'TEXT');      // 最近一次探狱失败的简短错误原因
addCol('accounts', 'backend', 'TEXT');     // 'agm' 表示总 AGM 实例中的个人凭证，NULL 表示历史旧记录
addCol('accounts', 'note', 'TEXT');        // 用户自定义备注名称
addCol('accounts', 'reserve', 'INTEGER');  // 保留旧列无损兼容现网库结构
addCol('accounts', 'project_id', 'TEXT');       // 关联的 Google Cloud / Vertex AI Project ID
addCol('accounts', 'oauth_client_key', 'TEXT'); // 账号授权使用的 AGM OAuth 客户端标识
addCol('oauth_flows', 'client_key', 'TEXT');    // 本次 OAuth 流程使用的客户端标识

// Discord 机器人单账号异常告警状态表
db.exec(`CREATE TABLE IF NOT EXISTS bot_alerts (
  auth_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  since INTEGER NOT NULL,
  notified_at INTEGER
)`);
addCol('bot_alerts', 'cleared_at', 'INTEGER');
addCol('bot_alerts', 'closed', 'INTEGER');

// 站内公告表
db.exec(`CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info',
  pinned INTEGER NOT NULL DEFAULT 0,
  author_id INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`);
addCol('users', 'ann_seen', 'INTEGER');

// Discord 机器人知识库表
db.exec(`CREATE TABLE IF NOT EXISTS kb_docs (id INTEGER PRIMARY KEY, title TEXT NOT NULL, source TEXT, body TEXT NOT NULL, created_at INTEGER NOT NULL)`);

// 用户个性化设置与游乐场 VIP 次数列（无损兼容现网列）
addCol('users', 'daily_limit', 'INTEGER');
addCol('users', 'input_limit', 'INTEGER');
addCol('users', 'auto_sleep', 'INTEGER');
addCol('users', 'ais2_slim', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'ais2_models', 'TEXT');
addCol('users', 'ais2_strategy', "TEXT NOT NULL DEFAULT 'round_robin'");
addCol('user_exit_nodes', 'purity_json', 'TEXT');
addCol('users', 'vip_quota', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'bot_quiet', 'INTEGER');
addCol('users', 'rotation_mode', 'TEXT');
addCol('users', 'session_salt', 'TEXT');
addCol('users', 'vertex_daily_usd', 'REAL');
addCol('users', 'vertex_total_usd', 'REAL');
addCol('users', 'vertex_cost_since', 'INTEGER');

// 历史表结构保留（不删除已有表，防止破坏现网数据）
db.exec(`CREATE TABLE IF NOT EXISTS upstreams (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  key_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  owner_id INTEGER,
  created_at INTEGER NOT NULL
)`);
addCol('upstreams', 'models_allow', 'TEXT');
addCol('upstreams', 'mgmt_key_enc', 'TEXT');

// 兼容旧版 api_keys.pool CHECK 约束自动升级以支持 'aistudio2'、'vertex' 与 'external'（嫖一点外站共享池）
{
  const t = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'api_keys'").get() as { sql: string } | undefined;
  if (t && (!t.sql.includes("'aistudio2'") || !t.sql.includes("'vertex'") || !t.sql.includes("'external'") || t.sql.includes("'aistudio'"))) {
    const hadOldAistudio = t.sql.includes("'aistudio'");
    const sql = t.sql.replace(/CHECK\s*\(\s*pool\s+IN\s*\([^)]*\)\s*\)/i, "CHECK (pool IN ('private','shared','aistudio2','vertex','external'))");
    if (sql === t.sql) throw new Error('api_keys: unexpected schema, cannot upgrade pool constraint');
    const cols = (db.prepare("SELECT name FROM pragma_table_info('api_keys')").all() as { name: string }[]).map((c) => `"${c.name}"`).join(', ');
    db.exec('PRAGMA secure_delete = ON');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (hadOldAistudio) {
        db.exec("DELETE FROM usage WHERE pool = 'aistudio'; DELETE FROM api_keys WHERE pool = 'aistudio'; DROP TABLE IF EXISTS aistudio_accounts;");
      }
      db.exec(sql.replace(/^CREATE TABLE\s+("?)api_keys\1/i, 'CREATE TABLE api_keys_new'));
      db.exec(`INSERT INTO api_keys_new(${cols}) SELECT ${cols} FROM api_keys`);
      db.exec('DROP TABLE api_keys');
      db.exec('ALTER TABLE api_keys_new RENAME TO api_keys');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

// 管理员外站 API 共享池（「嫖一点」）配置表：独立于历史废弃 upstreams 表，密钥 AES-GCM 加密落库
db.exec(`CREATE TABLE IF NOT EXISTS external_upstreams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  key_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  models_allow TEXT,
  owner_id INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`);

db.exec(`CREATE TABLE IF NOT EXISTS aistudio2_accounts (
  account_id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tier TEXT,
  label TEXT,
  status TEXT NOT NULL DEFAULT 'valid',
  in_relay INTEGER NOT NULL DEFAULT 1,
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0
)`);
db.exec('CREATE INDEX IF NOT EXISTS aistudio2_owner ON aistudio2_accounts(owner_id, status)');
// AI Studio 2 单账号开关与优先级权重（默认启用、权重 50，0~100 数字越小越优先）
addCol('aistudio2_accounts', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
addCol('aistudio2_accounts', 'weight', 'INTEGER NOT NULL DEFAULT 50');

// Vertex AI（赠金 V）多租户凭证归属表：仅保存元数据与归属关系，实际密钥/私钥文件托管在复用 CPA 目录内
db.exec(`CREATE TABLE IF NOT EXISTS vertex_accounts (
  auth_id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('sa','apikey')),
  project_id TEXT,
  client_email TEXT,
  location TEXT NOT NULL DEFAULT 'global',
  key_tail TEXT,
  note TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  last_status TEXT,
  last_error TEXT,
  checked_at INTEGER,
  created_at INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS vertex_owner ON vertex_accounts(owner_id, disabled)');

// 个人账号 Google 登录凭据加密托管箱（按 user_id + email 隔离，仅保存 AES-256-GCM 密文与布尔标记，绝不明文落库或返回前端）
db.exec(`CREATE TABLE IF NOT EXISTS account_credentials (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  cred_enc TEXT NOT NULL,
  has_pwd INTEGER NOT NULL DEFAULT 0,
  has_totp INTEGER NOT NULL DEFAULT 0,
  has_recovery INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, email)
)`);

export type Row = Record<string, any>;

export function one(sql: string, ...params: any[]): Row | undefined {
  return db.prepare(sql).get(...params) as Row | undefined;
}
export function all(sql: string, ...params: any[]): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}
export function run(sql: string, ...params: any[]) {
  return db.prepare(sql).run(...params);
}
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getSetting(k: string): string | undefined {
  return one('SELECT v FROM settings WHERE k = ?', k)?.v;
}
export function setSetting(k: string, v: string) {
  run('INSERT INTO settings(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
}

/** 非管理员过滤条件：排行榜单隐去站长本人，全站汇总统计仍包含站长 */
export const notAdmin = (a = '') => `(${a}user_id IS NULL OR ${a}user_id NOT IN (SELECT id FROM users WHERE role = 'admin'))`;
export function now() {
  return Date.now();
}
