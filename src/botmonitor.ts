// 全维度凭证与账号监控聚合模块：
// 覆盖小锅饭 AGM 动态配额凭证、AI Studio 2 Cookie 凭证（含后端实时登录态）、Vertex AI 赠金凭证与预算、
// 用户账号限额/权限/API Key/异常趋势，以及三大上游后端与出口分流健康状态。
import { one, all, now, type Row } from './db.ts';
import * as agm from './agm.ts';
import * as aistudio2 from './aistudio2.ts';
import * as vertex from './vertex.ts';
import * as exit from './exit.ts';
import * as site from './site.ts';
import { poolView, storedQuota, type QuotaPool } from './quota.ts';
import { classify, errText, safeGoogleURL } from './accerr.ts';
import { actionOf } from './accaction.ts';
import { dayStart } from './limits.ts';

// ---------- 公共格式化辅助 ----------

/** 邮箱打码：保留前缀最多 3 位与域名 */
export function maskEmailLocal(e: string): string {
  const [u, d] = String(e || '').split('@');
  if (!d) return u ? u.slice(0, 3) + '***' : '—';
  return (u.length <= 3 ? u[0] + '**' : u.slice(0, 3) + '***') + '@' + d;
}

/** 格式化 Token 数量 */
export function fmtTok(n: number): string {
  n = Number(n) || 0;
  return n >= 1e8 ? (n / 1e8).toFixed(2) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + ' 万' : String(n);
}

/** 格式化未来时间倒计时（如 42 分、3 时 15 分、2 天 4 时） */
export function fmtRemain(isoOrMs: string | number | null | undefined, refNow = Date.now()): string {
  if (isoOrMs == null) return '';
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(String(isoOrMs));
  if (!Number.isFinite(ts) || ts <= refNow) return '';
  const mins = Math.max(1, Math.ceil((ts - refNow) / 60000));
  if (mins < 60) return `${mins}分`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return remM ? `${hrs}时${remM}分` : `${hrs}时`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH ? `${days}天${remH}时` : `${days}天`;
}

/** 格式化过去相对时间 */
export function fmtAgo(ts: number | null | undefined, refNow = Date.now()): string {
  if (!ts || !Number.isFinite(Number(ts))) return '未检测';
  const diff = Math.max(0, refNow - Number(ts));
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}小时前`;
  return `${Math.floor(hrs / 24)}天前`;
}

/** 格式化池名称 */
export function poolDisplayName(pool: string | null | undefined): string {
  switch (String(pool || '')) {
    case 'aistudio2': return 'AI Studio';
    case 'vertex': return 'Vertex AI';
    case 'external': return '嫖一点';
    case 'shared': return '大锅饭';
    case 'private': return '小锅饭';
    default: return String(pool || '小锅饭');
  }
}

/** 限时等待 Promise，防止慢后端阻塞 Discord 3 秒交互响应 */
async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      p,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------- 三池凭证问题分类 ----------

export type MonitorProblem = {
  /** 问题类型标识（用于去重与状态机跟踪） */
  kind: string;
  /** 中文简短标签 */
  label: string;
  /** 给号主的中文处理建议 */
  hint: string;
  /** 可选直达验证/申诉链接（已做 Google 域名安全校验） */
  actionUrl?: string | null;
  /** 链接动作文案 */
  actionLabel?: string;
};

const AIS2_VERIFY_URL = 'https://aistudio.google.com/verify-account';
const AIS2_REGION_RE = /region not supported|不支持当前出口地区|available-regions/i;
const AIS2_VERIFY_RE = /verify-account|先验证该账户|verify your account|account verification/i;

/** 提取文本里首个合法的 Google 链接 */
function extractSafeUrl(text: string): string | null {
  const m = /https:\/\/[^\s"'<>)]+/i.exec(String(text || ''));
  return m ? safeGoogleURL(m[0]) : null;
}

/** 判定单个 AI Studio 2 凭证的健康问题（综合数据库状态与后端实时状态） */
export function classifyAis2Problem(
  row: Row,
  live: aistudio2.RawAccount | undefined,
  hasLiveList: boolean,
): MonitorProblem | null {
  const dbStatus = String(row.status || 'valid');
  const dbErr = String(row.last_error || '').trim();
  const liveMsg = String(live?.message || '').trim();
  const combined = liveMsg || dbErr;

  if (dbStatus !== 'valid') {
    if (AIS2_VERIFY_RE.test(dbErr)) {
      const url = extractSafeUrl(dbErr) || AIS2_VERIFY_URL;
      return {
        kind: 'ais2_verify',
        label: 'AI Studio 需要验证',
        hint: '前往官网完成 Google 账号验证后，重新导出 Cookie 上传',
        actionUrl: url,
        actionLabel: '验证链接',
      };
    }
    if (AIS2_REGION_RE.test(dbErr)) {
      return {
        kind: 'ais2_region',
        label: 'AI Studio 出口地区不支持',
        hint: '在「出口分流」为该号切换美国或支持地区的出口节点后重新上传/检测',
      };
    }
    const clean = errText(dbErr) || dbErr.slice(0, 100);
    return {
      kind: 'ais2_dead',
      label: 'AI Studio 已失效',
      hint: `${clean ? clean + '；' : ''}请重新登录 AI Studio 导出 Cookie 上传`,
    };
  }
  if (row.enabled === 0) return null;

  // 数据库认为 valid，但后端实时状态已出现异常
  if (live) {
    const st = String(live.state || '').toLowerCase();
    if (st === 'auth_required' || /隔离登录态失效|signed.?out|login/i.test(liveMsg)) {
      const deviceTip = live.deviceBound
        ? '检测到设备绑定会话（易掉登录态），建议用无痕窗口重新登录 AI Studio 后导出 Cookie'
        : '登录态已过期，请重新登录 AI Studio 导出最新 Cookie 上传';
      return {
        kind: 'ais2_auth',
        label: 'AI Studio 登录态失效',
        hint: deviceTip,
      };
    }
    if (st === 'restricted' || AIS2_VERIFY_RE.test(liveMsg)) {
      const url = extractSafeUrl(liveMsg) || (AIS2_VERIFY_RE.test(liveMsg) ? AIS2_VERIFY_URL : null);
      return {
        kind: 'ais2_restricted',
        label: 'AI Studio 账号受限',
        hint: 'Google AI Studio 限制了该账号访问，请登录官网检查验证或受限提示',
        actionUrl: url,
        actionLabel: '验证链接',
      };
    }
    if (AIS2_REGION_RE.test(liveMsg)) {
      return {
        kind: 'ais2_region',
        label: 'AI Studio 出口地区不支持',
        hint: '当前出口节点地区不受 AI Studio 支持，建议在「出口分流」切换美国节点',
      };
    }
    if (!live.enabled) {
      return {
        kind: 'ais2_disabled',
        label: 'AI Studio 后端已停用',
        hint: liveMsg ? errText(liveMsg) : '该号在 AI Studio 后端处于停用状态，请点击重新检测或重新上传',
      };
    }
    if (st && st !== 'ready' && st !== 'busy' && st !== 'ok' && st !== 'idle') {
      return {
        kind: 'ais2_error',
        label: `AI Studio 状态异常（${st}）`,
        hint: liveMsg ? errText(liveMsg) : '建议在门户「AI Studio」页点一次检测',
      };
    }
    return null;
  }

  if (hasLiveList) {
    return {
      kind: 'ais2_missing',
      label: 'AI Studio 后端缺失',
      hint: '后端池里找不到这个号，请重新上传 Cookie 恢复',
    };
  }
  return null;
}

/** 判定单个 Vertex AI（赠金 V）凭证的健康问题 */
export function classifyVertexProblem(
  row: Row,
  liveView: vertex.VertexAccountView | undefined,
  cpaHasFile: boolean,
  hasLiveList: boolean,
): MonitorProblem | null {
  if (row.disabled) return null;
  const msg = String(liveView?.statusMessage || row.last_error || '').trim();
  const isErr = liveView?.status === 'error' || String(row.last_status || '') === 'error';

  if (hasLiveList && !cpaHasFile) {
    return {
      kind: 'vtx_missing',
      label: 'Vertex 托管凭证缺失',
      hint: '后端找不到该凭证文件，请在「Vertex AI」页删除后重新上传',
    };
  }
  if (!isErr) return null;

  if (/billing|payment|credit|account.{0,20}(disabled|closed|suspended)/i.test(msg)) {
    return {
      kind: 'vtx_billing',
      label: 'Vertex 账单/赠金异常',
      hint: '请检查 GCP 控制台结算账号与赠金余额是否可用',
    };
  }
  if (/SERVICE_DISABLED|aiplatform\.googleapis\.com|has not been used|not enabled/i.test(msg)) {
    return {
      kind: 'vtx_api',
      label: '未启用 Vertex AI API',
      hint: '请在 GCP 控制台为该项目启用 Vertex AI API',
    };
  }
  if (/permission_denied|\b403\b|\b401\b|unauthenticated|api_key_invalid|invalid.*key|invalid_grant/i.test(msg)) {
    const isSa = row.kind === 'sa';
    return {
      kind: 'vtx_auth',
      label: 'Vertex 鉴权失败',
      hint: isSa
        ? '请检查服务账号是否已授予 roles/aiplatform.user 且密钥未撤销'
        : 'Express API Key 无效或已撤销，请更换新 Key',
    };
  }
  return {
    kind: 'vtx_error',
    label: 'Vertex 凭证报错',
    hint: (errText(msg) || msg.slice(0, 120) || '请前往「Vertex AI」页点击测试排查'),
  };
}

// ---------- 出口绑定与节点名称解析 ----------

export type ExitBindingsIndex = {
  enabled: boolean;
  publicNodes: exit.ExitNode[];
  /** key: kind:idOrLowerEmail -> 人类可读出口标签 */
  labelFor(kind: 'agm' | 'ais2' | 'vertex', id: string, email?: string | null): string;
};

/** 一次性加载出口节点名称与绑定关系，避免循环查库 */
export function loadExitIndex(userId?: number): ExitBindingsIndex {
  const enabled = exit.isExitEnabled();
  const publicNodes = exit.loadNodes();
  const pubMap = new Map<string, string>();
  for (const n of publicNodes) {
    pubMap.set(n.id, n.vip ? `${n.name}[VIP]` : n.name);
  }
  const usrRows = userId != null
    ? all('SELECT id, name FROM user_exit_nodes WHERE user_id = ?', userId)
    : all('SELECT id, name FROM user_exit_nodes');
  const usrMap = new Map<string, string>();
  for (const r of usrRows) usrMap.set(`usr:${r.id}`, `私有:${String(r.name || r.id)}`);

  const bindRows = all('SELECT kind, acc_id, node_id FROM exit_bindings');
  const byKey = new Map<string, string>();
  for (const r of bindRows) {
    const k = String(r.kind || '');
    const aid = String(r.acc_id || '');
    const nid = String(r.node_id || '');
    byKey.set(`${k}:${aid}`, nid);
    byKey.set(`${k}:${aid.toLowerCase()}`, nid);
  }

  return {
    enabled,
    publicNodes,
    labelFor(kind, id, email) {
      if (!enabled) return '';
      const nid = byKey.get(`${kind}:${id}`)
        || byKey.get(`${kind}:${id.toLowerCase()}`)
        || (email ? byKey.get(`${kind}:${email.toLowerCase()}`) : '')
        || '';
      if (!nid) return '';
      return pubMap.get(nid) || usrMap.get(nid) || nid;
    },
  };
}

// ---------- 动态配额桶简洁文案 ----------

/** 将动态配额桶格式化为紧凑单行（带 5H / 周百分比及重置倒计时） */
export function formatPoolsCompact(pools: QuotaPool[], refNow = Date.now()): string {
  if (!pools.length) return '';
  return pools.map((p) => {
    const segs: string[] = [];
    if (p.h5) {
      const rem = p.h5.frac < 0.999 ? fmtRemain(p.h5.reset, refNow) : '';
      segs.push(`5H ${Math.round(p.h5.frac * 100)}%${rem ? `(${rem})` : ''}`);
    }
    if (p.week) {
      const rem = p.week.frac < 0.999 ? fmtRemain(p.week.reset, refNow) : '';
      segs.push(`周 ${Math.round(p.week.frac * 100)}%${rem ? `(${rem})` : ''}`);
    }
    const shortName = p.label
      .replace(/^Gemini Models$/i, 'Gemini')
      .replace(/^Gemini 4 Argon$/i, 'Argon');
    return `${shortName}: ${segs.join(' / ') || '—'}`;
  }).join(' ｜ ');
}

/** 判断一个已启用 AGM 凭证的全部动态配额桶是否均已归零耗尽 */
export function isAllPoolsExhausted(pools: QuotaPool[]): boolean {
  if (!pools.length) return false;
  return pools.every((p) => {
    const fracs: number[] = [];
    if (p.h5) fracs.push(p.h5.frac);
    if (p.week) fracs.push(p.week.frac);
    return fracs.length > 0 && Math.min(...fracs) <= 0.001;
  });
}

// ---------- 单用户全景视图（供 /我的号 与机器人问答共用） ----------

const TOK_EXPR = 'COALESCE(total_tok, COALESCE(in_tok,0) + COALESCE(out_tok,0) + COALESCE(reasoning_tok,0))';

export type UserMonitorOptions = {
  /** 是否对邮箱打码（/我的号 仅本人可见传 false；频道问答上下文强制传 true） */
  maskEmails?: boolean;
  /** 筛选单个池或全部池 */
  pool?: 'all' | 'agm' | 'aistudio2' | 'vertex';
  /** 字符上限（Discord 单条消息 2000 字） */
  maxLen?: number;
  /** 可选注入已拉取的 AGM 凭证集合 */
  agmCreds?: agm.Creds;
  /** 可选注入已拉取的 AI Studio 2 后端列表 */
  ais2Raw?: aistudio2.RawAccount[] | null;
  /** 可选注入已拉取的 Vertex 视图 */
  vertexViews?: vertex.VertexAccountView[] | null;
  /** 外部 AGM 问题分类器（复用 bot.ts accountProblem 保持口径完全一致） */
  agmProblemFn?: (row: Row, cred: agm.Cred | undefined) => { kind: string; label: string; hint: string } | null;
};

/** 收集并格式化某位用户的「账号 + 三池凭证 + 限额预算」全景视图 */
export async function buildUserMonitorReport(discordId: string, opts: UserMonitorOptions = {}): Promise<string> {
  const u = one('SELECT * FROM users WHERE discord_id = ?', discordId);
  const base = site.publicURL();
  if (!u) return `你还没登录过小锅饭${base ? `：${base}/` : ''}`;

  const uid = Number(u.id);
  const poolFilter = opts.pool || 'all';
  const maxLen = opts.maxLen ?? 1960;
  const fmtMail = (e: string) => (opts.maskEmails ? maskEmailLocal(e) : String(e || '—'));
  const refNow = now();
  const since = dayStart(refNow);

  const agmRows = all("SELECT * FROM accounts WHERE owner_id = ? AND backend = 'agm' ORDER BY created_at", uid);
  const ais2Rows = all('SELECT * FROM aistudio2_accounts WHERE owner_id = ? ORDER BY created_at', uid);
  const vtxRows = all('SELECT * FROM vertex_accounts WHERE owner_id = ? ORDER BY created_at DESC', uid);

  // 并行拉取实时状态（带短超时保护，永不卡死 Discord 3s 交互）
  const [agmCreds, ais2Raw, vtxViews] = await Promise.all([
    opts.agmCreds !== undefined
      ? Promise.resolve(opts.agmCreds)
      : (agmRows.length ? withTimeout(agm.listUserAccounts(uid, { wake: false }).catch(() => ({ list: [], byId: new Map(), byEmail: new Map() } as agm.Creds)), 1600, { list: [], byId: new Map(), byEmail: new Map() } as agm.Creds) : Promise.resolve({ list: [], byId: new Map(), byEmail: new Map() } as agm.Creds)),
    opts.ais2Raw !== undefined
      ? Promise.resolve(opts.ais2Raw)
      : (ais2Rows.length && aistudio2.aistudio2On() ? withTimeout(aistudio2.listRawAccounts().catch(() => null), 1400, null) : Promise.resolve(null)),
    opts.vertexViews !== undefined
      ? Promise.resolve(opts.vertexViews)
      : (vtxRows.length && vertex.vertexOn() ? withTimeout(vertex.listUserVertexAccounts(uid, 1500).catch(() => null), 1400, null) : Promise.resolve(null)),
  ]);

  const ais2Map = new Map<string, aistudio2.RawAccount>();
  if (Array.isArray(ais2Raw)) {
    for (const a of ais2Raw) ais2Map.set(a.id.toLowerCase(), a);
  }
  const vtxMap = new Map<string, vertex.VertexAccountView>();
  if (Array.isArray(vtxViews)) {
    for (const v of vtxViews) vtxMap.set(v.id, v);
  }

  const exits = loadExitIndex(uid);

  // 今日用量聚合（按用户总计 + 按凭证）
  const userToday = one(
    `SELECT COUNT(*) AS n, SUM(result = 'ok') AS ok, SUM(result != 'ok' AND status != 499) AS bad, SUM(${TOK_EXPR}) AS tok
     FROM usage WHERE user_id = ? AND ts >= ? AND path != '/discord/chat'`,
    uid, since,
  )!;
  const authUsage = new Map<string, { n: number; ok: number; bad: number; tok: number }>();
  for (const r of all(
    `SELECT auth_id, COUNT(*) AS n, SUM(result = 'ok') AS ok, SUM(result != 'ok' AND status != 499) AS bad, SUM(${TOK_EXPR}) AS tok
     FROM usage WHERE user_id = ? AND ts >= ? AND auth_id IS NOT NULL GROUP BY auth_id`,
    uid, since,
  )) {
    authUsage.set(String(r.auth_id), { n: Number(r.n || 0), ok: Number(r.ok || 0), bad: Number(r.bad || 0), tok: Number(r.tok || 0) });
  }

  // 有效 API Key 分布
  const keyCounts = new Map<string, number>();
  for (const r of all('SELECT pool, COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL GROUP BY pool', uid)) {
    keyCounts.set(String(r.pool), Number(r.n || 0));
  }

  // 账号概况头部
  const acctState = u.active
    ? '✅ 正常'
    : `🚫 已停用（${u.disabled_reason === 'discord' ? '未满足服务器身份组' : '管理员停用'}）`;
  const prefs: string[] = [];
  if (u.input_limit) prefs.push(`输入上限 ${fmtTok(Number(u.input_limit))}`);
  if (u.daily_limit) prefs.push(`日上限 ${u.daily_limit}次`);
  if (u.auto_sleep) prefs.push('闲置休眠开');
  if (u.bot_quiet) prefs.push('免打扰');
  if (u.rotation_mode) prefs.push(`轮换:${u.rotation_mode}`);
  const keySummary = [
    keyCounts.get('private') ? `小锅饭 ${keyCounts.get('private')}` : '',
    keyCounts.get('aistudio2') ? `AI Studio ${keyCounts.get('aistudio2')}` : '',
    keyCounts.get('vertex') ? `Vertex ${keyCounts.get('vertex')}` : '',
  ].filter(Boolean).join(' · ') || '无有效 Key';

  const headerLines = [
    `👤 **账号概况** · ${acctState} · 今日 **${Number(userToday.n || 0)}** 次（${fmtTok(Number(userToday.tok || 0))} Token${Number(userToday.bad || 0) ? `，失败 ${userToday.bad}` : ''}）`,
    `🔑 密钥：${keySummary}${prefs.length ? ` ｜ ⚙️ ${prefs.join(' · ')}` : ''}`,
  ];

  const totalCreds = agmRows.length + ais2Rows.length + vtxRows.length;
  if (!totalCreds) {
    return `${headerLines.join('\n')}\n\n你还没有添加任何凭证（小锅饭 / AI Studio / Vertex）${base ? `，去这里添加：${base}/` : ''}`;
  }

  const blocks: { priority: number; text: string }[] = [];

  // 1. 小锅饭 AGM 凭证
  if ((poolFilter === 'all' || poolFilter === 'agm') && agmRows.length) {
    let okCnt = 0, coolCnt = 0, slpCnt = 0, errCnt = 0, disCnt = 0;
    const itemBlocks: { priority: number; text: string }[] = [];
    for (const r of agmRows) {
      const aid = String(r.auth_id);
      const cred = agmCreds.byId.get(aid);
      const q = cred?.quota || storedQuota(r);
      const pools = poolView(q, refNow);
      const tier = q?.tier ? `[${q.tier}]` : '';
      const note = String(cred?.note || r.note || '').trim();
      const mail = fmtMail(cred?.email || r.email || aid);
      const exitLabel = exits.labelFor('agm', aid, cred?.email || r.email);
      const uStat = authUsage.get(aid);

      const prob = opts.agmProblemFn ? opts.agmProblemFn(r, cred) : defaultAgmProblem(r, cred);
      const retryRem = cred?.nextRetryAfter ? fmtRemain(cred.nextRetryAfter, refNow) : '';
      let stateStr = '✅ 正常';
      let pri = 3;
      if (r.suspended) { stateStr = '🚫 管理员挂起'; disCnt++; pri = 2; }
      else if (!cred && agmCreds.list.length > 0) { stateStr = '❓ 上游缺失'; errCnt++; pri = 1; }
      else if (prob) { stateStr = `⚠️ ${prob.label}`; errCnt++; pri = 1; }
      else if (r.sleep_at) { stateStr = '💤 闲置休眠'; slpCnt++; pri = 3; }
      else if (cred?.disabled) { stateStr = '⏸️ 手动停用'; disCnt++; pri = 4; }
      else if (retryRem || cred?.unavailable) { stateStr = `🧊 冷却中${retryRem ? `（剩 ${retryRem}）` : ''}`; coolCnt++; pri = 2; }
      else if (isAllPoolsExhausted(pools)) { stateStr = '🪫 额度耗尽'; coolCnt++; pri = 2; }
      else { okCnt++; pri = 3; }

      const lines = [`· **${mail}**${note ? `（${note}）` : ''} ${tier} ${stateStr}${exitLabel ? ` · 🌐 ${exitLabel}` : ''}`.replace(/\s+/g, ' ')];
      if (prob) {
        const act = (prob.kind === 'verify' || prob.kind === 'banned') ? actionOf(r) : null;
        const link = act ? ` | ${act.kind === 'appeal' ? '申诉' : '验证'}：<${act.url}>` : '';
        lines.push(`  ${prob.hint}${link}`);
      } else if (!cred && agmCreds.list.length > 0) {
        lines.push('  上游 AGM 找不到该凭证，建议删除后重新授权');
      }
      const poolLine = formatPoolsCompact(pools, refNow);
      if (poolLine) lines.push(`  📊 ${poolLine}`);
      const meta: string[] = [];
      if (uStat && uStat.n > 0) meta.push(`今日 ${uStat.n} 次（${fmtTok(uStat.tok)}${uStat.bad ? `，错 ${uStat.bad}` : ''}）`);
      else meta.push('今日 0 次');
      if (r.quota_at) meta.push(`更新于 ${fmtAgo(Number(r.quota_at), refNow)}`);
      lines.push(`  -# ${meta.join(' · ')}`);
      itemBlocks.push({ priority: pri, text: lines.join('\n') });
    }
    const summaryParts = [
      okCnt ? `正常 ${okCnt}` : '',
      coolCnt ? `冷却/耗尽 ${coolCnt}` : '',
      slpCnt ? `休眠 ${slpCnt}` : '',
      errCnt ? `异常 ${errCnt}` : '',
      disCnt ? `停用 ${disCnt}` : '',
    ].filter(Boolean).join(' · ');
    blocks.push({ priority: 0, text: `\n🔒 **小锅饭 AGM（${agmRows.length} 个：${summaryParts || '无'}）**` });
    blocks.push(...itemBlocks.sort((a, b) => a.priority - b.priority));
  }

  // 2. AI Studio 2 凭证
  if ((poolFilter === 'all' || poolFilter === 'aistudio2') && ais2Rows.length) {
    let okCnt = 0, warnCnt = 0, deadCnt = 0, disCnt = 0;
    const itemBlocks: { priority: number; text: string }[] = [];
    for (const r of ais2Rows) {
      const aid = String(r.account_id);
      const em = String(r.email || '').toLowerCase();
      const live = ais2Map.get(em);
      const prob = classifyAis2Problem(r, live, Array.isArray(ais2Raw));
      const tier = live?.benefitTier || r.tier ? `[${live?.benefitTier || r.tier}]` : '';
      const exitLabel = exits.labelFor('ais2', aid, em);
      const uStat = authUsage.get(aid);
      const weight = aistudio2.normalizeWeight(r.weight);
      const disabled = r.enabled === 0 && String(r.status || 'valid') === 'valid';

      let stateStr = '✅ 正常';
      let pri = 3;
      if (prob) {
        if (prob.kind === 'ais2_dead' || prob.kind === 'ais2_verify' || prob.kind === 'ais2_restricted') {
          stateStr = `❌ ${prob.label}`;
          deadCnt++;
          pri = 1;
        } else {
          stateStr = `⚠️ ${prob.label}`;
          warnCnt++;
          pri = 1;
        }
      } else if (disabled) {
        stateStr = '⏸️ 手动停用';
        disCnt++;
        pri = 4;
      } else {
        okCnt++;
      }

      const wStr = weight !== aistudio2.DEFAULT_WEIGHT ? ` · 权重 ${weight}` : '';
      const lines = [`· **${fmtMail(em)}** ${tier} ${stateStr}${wStr}${live?.deviceBound ? ' · 📱设备绑定' : ''}${exitLabel ? ` · 🌐 ${exitLabel}` : ''}`.replace(/\s+/g, ' ')];
      if (prob) {
        const link = prob.actionUrl ? ` | ${prob.actionLabel || '链接'}：<${prob.actionUrl}>` : '';
        lines.push(`  ${prob.hint}${link}`);
      }
      const meta: string[] = [];
      if (live && typeof live.modelCount === 'number' && live.modelCount > 0) meta.push(`${live.modelCount} 模型`);
      meta.push(uStat && uStat.n > 0 ? `今日 ${uStat.n} 次（${fmtTok(uStat.tok)}${uStat.bad ? `，错 ${uStat.bad}` : ''}）` : '今日 0 次');
      if (r.last_checked_at) meta.push(`检测于 ${fmtAgo(Number(r.last_checked_at), refNow)}`);
      lines.push(`  -# ${meta.join(' · ')}`);
      itemBlocks.push({ priority: pri, text: lines.join('\n') });
    }
    const summaryParts = [
      okCnt ? `正常 ${okCnt}` : '',
      warnCnt ? `登录态/节点异常 ${warnCnt}` : '',
      deadCnt ? `失效/受限 ${deadCnt}` : '',
      disCnt ? `停用 ${disCnt}` : '',
    ].filter(Boolean).join(' · ');
    blocks.push({ priority: 0, text: `\n🧪 **AI Studio 2（${ais2Rows.length} 个：${summaryParts || '无'}）**` });
    blocks.push(...itemBlocks.sort((a, b) => a.priority - b.priority));
  }

  // 3. Vertex AI（赠金 V）凭证与预算
  if ((poolFilter === 'all' || poolFilter === 'vertex') && vtxRows.length) {
    const budget = vertex.getUserVertexBudget(uid);
    const dayStr = budget.dailyUsd != null
      ? `$${budget.todayUsd.toFixed(2)} / $${budget.dailyUsd.toFixed(2)}（${Math.round((budget.todayUsd / budget.dailyUsd) * 100)}%）`
      : `$${budget.todayUsd.toFixed(2)}（未设日限）`;
    const totStr = budget.totalUsdLimit != null
      ? `$${budget.totalUsd.toFixed(2)} / $${budget.totalUsdLimit.toFixed(2)}（${Math.round((budget.totalUsd / budget.totalUsdLimit) * 100)}%）`
      : `$${budget.totalUsd.toFixed(2)}（未设总限）`;

    let okCnt = 0, errCnt = 0, disCnt = 0;
    const itemBlocks: { priority: number; text: string }[] = [];
    for (const r of vtxRows) {
      const aid = String(r.auth_id);
      const live = vtxMap.get(aid);
      const prob = classifyVertexProblem(r, live, Boolean(live), Array.isArray(vtxViews));
      const exitLabel = exits.labelFor('vertex', aid, r.client_email);
      const uStat = authUsage.get(aid);
      const label = live?.label || String(r.note || r.project_id || (r.key_tail ? `API Key ···${r.key_tail}` : aid));
      const safeLabel = opts.maskEmails && label.includes('@') ? maskEmailLocal(label) : label;
      const kindTag = r.kind === 'apikey' ? '[Key]' : '[SA]';

      let stateStr = '✅ 正常';
      let pri = 3;
      if (r.disabled || live?.status === 'disabled') { stateStr = '⏸️ 已停用'; disCnt++; pri = 4; }
      else if (prob) { stateStr = `⚠️ ${prob.label}`; errCnt++; pri = 1; }
      else if (live?.status === 'cooldown') {
        const rem = fmtRemain(live.nextRetryAfter, refNow);
        stateStr = `🧊 冷却中${rem ? `（剩 ${rem}）` : ''}`;
        pri = 2;
      } else { okCnt++; }

      const lines = [`· **${safeLabel}** ${kindTag} \`${r.location || 'global'}\` ${stateStr}${exitLabel ? ` · 🌐 ${exitLabel}` : ''}`];
      if (prob) lines.push(`  ${prob.hint}`);
      const meta: string[] = [];
      meta.push(uStat && uStat.n > 0 ? `今日 ${uStat.n} 次（${fmtTok(uStat.tok)}${uStat.bad ? `，错 ${uStat.bad}` : ''}）` : '今日 0 次');
      if (r.checked_at) meta.push(`测活于 ${fmtAgo(Number(r.checked_at), refNow)}`);
      lines.push(`  -# ${meta.join(' · ')}`);
      itemBlocks.push({ priority: pri, text: lines.join('\n') });
    }
    const summaryParts = [
      okCnt ? `正常 ${okCnt}` : '',
      errCnt ? `异常 ${errCnt}` : '',
      disCnt ? `停用 ${disCnt}` : '',
    ].filter(Boolean).join(' · ');
    blocks.push({ priority: 0, text: `\n💎 **Vertex AI（${vtxRows.length} 个：${summaryParts || '无'}）**\n💰 估算消费：今日 ${dayStr} ｜ 累计 ${totStr}` });
    blocks.push(...itemBlocks.sort((a, b) => a.priority - b.priority));
  }

  // 智能拼接并在接近上限时优雅折叠剩余正常条目
  const out = [...headerLines];
  let len = out.join('\n').length;
  let omitted = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const reserve = i < blocks.length - 1 ? 36 : 0;
    if (len + 1 + b.text.length + reserve > maxLen) {
      // 计算剩余的非标题条目数
      for (let j = i; j < blocks.length; j++) if (blocks[j].priority > 0) omitted++;
      break;
    }
    out.push(b.text);
    len += 1 + b.text.length;
  }
  if (omitted > 0) out.push(`\n…其余 ${omitted} 个凭证已折叠，完整信息请看小锅饭网页端`);
  return out.join('\n');
}

/** 默认 AGM 问题判定（与 bot.ts accountProblem 保持一致，避免循环依赖） */
function defaultAgmProblem(row: Row, cred: agm.Cred | undefined): { kind: string; label: string; hint: string } | null {
  if (!cred || row.suspended) return null;
  const auto = !!row.auto_disabled_at;
  const sleeping = !!row.sleep_at;
  if (cred.disabled && !auto && !sleeping) return null;
  const sources = [
    auto ? String(row.auto_disabled_reason || '403') : '',
    cred.validationBlocked ? (cred.statusMessage || 'VALIDATION_REQUIRED') : '',
    cred.banned ? (cred.statusMessage || 'account suspended') : '',
    cred.status === 'error' || cred.unavailable ? cred.statusMessage : '',
    String(row.quota_err || ''),
  ];
  let kind: 'verify' | 'auth' | 'banned' | 'error' | null = null;
  for (const s of sources) {
    const k = classify(s);
    if (k && (!kind || kind === 'error')) kind = k;
  }
  if (!kind && cred.validationBlocked) kind = 'verify';
  if (!kind && cred.banned) kind = 'banned';
  if (!kind && !sleeping && cred.status === 'error' && !(cred.nextRetryAfter && Date.parse(cred.nextRetryAfter) > Date.now()) && cred.statusMessage && !/429|quota|exhaust|rate/i.test(cred.statusMessage)) {
    kind = 'error';
  }
  if (!kind && auto) kind = 'error';
  if (!kind) return null;
  if (sleeping && kind === 'error') return null;
  const labels: Record<string, [string, string]> = {
    verify: ['需要验证', '用这个 Google 账号登录 Antigravity，按提示完成验证，之后即可恢复启用'],
    auth: ['登录失效', '去小锅饭「我的凭证」删掉这个号，再重新授权添加'],
    banned: ['可能被封', 'Google 停用了这个账号，暂时没法用了'],
    error: ['异常', ''],
  };
  const [baseLabel, baseHint] = labels[kind];
  const rawDetail = (sources.find((s) => s) || '').replace(/\s+/g, ' ').trim();
  const detail = errText(rawDetail) || rawDetail.slice(0, 120);
  const label = auto ? `${baseLabel}，已自动停用` : sleeping ? `休眠期${baseLabel}` : baseLabel;
  const hint = (baseHint || detail) + (auto ? '。验证恢复后可在「我的凭证」重新启用' : '');
  return { kind, label, hint };
}

// ---------- 全站凭证与账号健康快照（供 /巡检、日报与站长问答共用） ----------

export type HealthProblemEntry = {
  pool: 'agm' | 'aistudio2' | 'vertex';
  ownerId: number;
  ownerName: string;
  target: string; // 打码后的邮箱或凭证名
  kind: string;
  label: string;
  detail: string;
};

export type SiteHealthSnapshot = {
  at: number;
  backends: {
    agm: { ok: boolean; error: string };
    ais2: { enabled: boolean; ok: boolean; error: string };
    vertex: { enabled: boolean; ok: boolean; error: string };
    exit: { enabled: boolean; publicTotal: number; vipTotal: number; bindings: Record<string, number> };
  };
  agm: {
    total: number;
    ok: number;
    cooling: number;
    exhausted: number;
    sleeping: number;
    sleepProblem: number;
    manualDisabled: number;
    autoDisabled: number;
    suspended: number;
    missing: number;
    byProblem: Record<string, number>;
    problems: HealthProblemEntry[];
  };
  ais2: {
    total: number;
    ready: number;
    authRequired: number;
    restricted: number;
    regionErr: number;
    dead: number;
    missing: number;
    deviceBoundBad: number;
    problems: HealthProblemEntry[];
  };
  vertex: {
    total: number;
    active: number;
    cooldown: number;
    disabled: number;
    error: number;
    missing: number;
    todayUsd: number;
    problems: HealthProblemEntry[];
  };
  users: {
    total: number;
    active: number;
    disabledDiscord: number;
    disabledAdmin: number;
    active24h: number;
    quietCount: number;
    autoSleepCount: number;
    noAvailOwners: { ownerId: number; name: string; pool: string; total: number }[];
    topErrorUsers24h: { name: string; bad: number; total: number; topReason: string }[];
  };
  usage24h: {
    total: number;
    ok: number;
    bad: number;
    byPool: Record<string, { total: number; ok: number; bad: number }>;
  };
};

export type CollectHealthOptions = {
  timeoutMs?: number;
  agmCreds?: agm.Creds;
  ais2Raw?: aistudio2.RawAccount[] | null;
  vertexViews?: vertex.VertexAccountView[] | null;
};

/** 采集全站三池凭证、用户账号、24h 流量与后端健康快照 */
export async function collectSiteHealth(opts: CollectHealthOptions = {}): Promise<SiteHealthSnapshot> {
  const refNow = now();
  const timeoutMs = opts.timeoutMs ?? 2200;
  const ais2Enabled = aistudio2.aistudio2On();
  const vtxEnabled = vertex.vertexOn();

  let agmOk = true, agmErr = '';
  let ais2Ok = true, ais2Err = '';
  let vtxOk = true, vtxErr = '';

  const [agmCreds, ais2Raw, vtxViews] = await Promise.all([
    opts.agmCreds !== undefined
      ? Promise.resolve(opts.agmCreds)
      : withTimeout(
        agm.listAllOwnedAccounts(true).catch((e: any) => {
          agmOk = false;
          agmErr = String(e?.message || e).slice(0, 120);
          return null;
        }),
        timeoutMs,
        (() => null)(),
      ).then((res) => {
        if (res === null && agmOk) { agmOk = false; agmErr = '请求超时'; }
        return res;
      }),
    opts.ais2Raw !== undefined
      ? Promise.resolve(opts.ais2Raw)
      : (!ais2Enabled
        ? Promise.resolve(null)
        : withTimeout(
          aistudio2.listRawAccounts().catch((e: any) => {
            ais2Ok = false;
            ais2Err = String(e?.message || e).slice(0, 120);
            return null;
          }),
          timeoutMs,
          null,
        ).then((res) => {
          if (res === null && ais2Ok) { ais2Ok = false; ais2Err = '请求超时'; }
          return res;
        })),
    opts.vertexViews !== undefined
      ? Promise.resolve(opts.vertexViews)
      : (!vtxEnabled
        ? Promise.resolve(null)
        : withTimeout(
          vertex.listAllVertexAccounts().catch((e: any) => {
            vtxOk = false;
            vtxErr = String(e?.message || e).slice(0, 120);
            return null;
          }),
          timeoutMs,
          null,
        ).then((res) => {
          if (res === null && vtxOk) { vtxOk = false; vtxErr = '请求超时'; }
          return res;
        })),
  ]);

  // 统计每个活跃用户在各池的「总号数 vs 可用号数」以识别全号阵亡用户
  const ownerPool = new Map<string, { ownerId: number; name: string; pool: string; total: number; usable: number }>();
  const bumpOwner = (uid: number, name: string, pool: string, usable: boolean) => {
    const k = `${uid}:${pool}`;
    const cur = ownerPool.get(k) || { ownerId: uid, name, pool, total: 0, usable: 0 };
    cur.total++;
    if (usable) cur.usable++;
    ownerPool.set(k, cur);
  };

  // 1. AGM 巡检汇总
  const agmRows = all(`SELECT a.*, u.name AS owner_name, u.active AS owner_active
    FROM accounts a LEFT JOIN users u ON u.id = a.owner_id
    WHERE a.owner_id IS NOT NULL AND a.backend = 'agm'`);
  const agmStat: SiteHealthSnapshot['agm'] = {
    total: agmRows.length, ok: 0, cooling: 0, exhausted: 0, sleeping: 0, sleepProblem: 0,
    manualDisabled: 0, autoDisabled: 0, suspended: 0, missing: 0, byProblem: {}, problems: [],
  };
  const hasAgmLive = Boolean(agmCreds && agmCreds.list.length > 0);
  for (const r of agmRows) {
    const uid = Number(r.owner_id);
    const ownerName = String(r.owner_name || '—');
    const aid = String(r.auth_id);
    const cred = agmCreds?.byId.get(aid);
    if (r.auto_disabled_at) agmStat.autoDisabled++;
    if (!r.owner_active || r.suspended) {
      agmStat.suspended++;
      continue;
    }
    if (!cred) {
      if (hasAgmLive) {
        agmStat.missing++;
        agmStat.byProblem.missing = (agmStat.byProblem.missing || 0) + 1;
        agmStat.problems.push({
          pool: 'agm', ownerId: uid, ownerName, target: maskEmailLocal(r.email || aid),
          kind: 'missing', label: '上游缺失', detail: 'AGM 中找不到该凭证',
        });
        bumpOwner(uid, ownerName, '小锅饭 AGM', false);
      }
      continue;
    }
    const prob = defaultAgmProblem(r, cred);
    if (prob) {
      if (r.sleep_at) agmStat.sleepProblem++;
      agmStat.byProblem[prob.kind] = (agmStat.byProblem[prob.kind] || 0) + 1;
      agmStat.problems.push({
        pool: 'agm', ownerId: uid, ownerName, target: maskEmailLocal(cred.email || r.email),
        kind: prob.kind, label: prob.label, detail: prob.hint.slice(0, 80),
      });
      bumpOwner(uid, ownerName, '小锅饭 AGM', false);
      continue;
    }
    if (r.sleep_at) {
      agmStat.sleeping++;
      bumpOwner(uid, ownerName, '小锅饭 AGM', true); // 休眠号在请求到达时会自动毫秒唤醒，视为可用
      continue;
    }
    if (cred.disabled) {
      agmStat.manualDisabled++;
      continue; // 手动停用不计入「无可用号异常」
    }
    const cooling = Boolean(cred.nextRetryAfter && Date.parse(cred.nextRetryAfter) > refNow) || cred.unavailable;
    const pools = poolView(cred.quota || storedQuota(r), refNow);
    if (cooling) {
      agmStat.cooling++;
      bumpOwner(uid, ownerName, '小锅饭 AGM', false);
    } else if (isAllPoolsExhausted(pools)) {
      agmStat.exhausted++;
      bumpOwner(uid, ownerName, '小锅饭 AGM', false);
    } else {
      agmStat.ok++;
      bumpOwner(uid, ownerName, '小锅饭 AGM', true);
    }
  }

  // 2. AI Studio 2 巡检汇总
  const ais2Rows = all(`SELECT a.*, u.name AS owner_name, u.active AS owner_active
    FROM aistudio2_accounts a LEFT JOIN users u ON u.id = a.owner_id`);
  const ais2Map = new Map<string, aistudio2.RawAccount>();
  if (Array.isArray(ais2Raw)) {
    for (const a of ais2Raw) ais2Map.set(a.id.toLowerCase(), a);
  }
  const ais2Stat: SiteHealthSnapshot['ais2'] = {
    total: ais2Rows.length, ready: 0, authRequired: 0, restricted: 0, regionErr: 0,
    dead: 0, missing: 0, deviceBoundBad: 0, problems: [],
  };
  for (const r of ais2Rows) {
    const uid = Number(r.owner_id);
    const ownerName = String(r.owner_name || '—');
    if (!r.owner_active) continue;
    const em = String(r.email || '').toLowerCase();
    const live = ais2Map.get(em);
    const prob = classifyAis2Problem(r, live, Array.isArray(ais2Raw));
    if (!prob) {
      ais2Stat.ready++;
      bumpOwner(uid, ownerName, 'AI Studio 2', true);
      continue;
    }
    bumpOwner(uid, ownerName, 'AI Studio 2', false);
    if (prob.kind === 'ais2_auth') {
      ais2Stat.authRequired++;
      if (live?.deviceBound) ais2Stat.deviceBoundBad++;
    } else if (prob.kind === 'ais2_restricted' || prob.kind === 'ais2_verify') {
      ais2Stat.restricted++;
    } else if (prob.kind === 'ais2_region') {
      ais2Stat.regionErr++;
    } else if (prob.kind === 'ais2_missing') {
      ais2Stat.missing++;
    } else {
      ais2Stat.dead++;
    }
    ais2Stat.problems.push({
      pool: 'aistudio2', ownerId: uid, ownerName, target: maskEmailLocal(em),
      kind: prob.kind, label: prob.label, detail: prob.hint.slice(0, 80),
    });
  }

  // 3. Vertex AI 巡检汇总
  const vtxRows = all(`SELECT v.*, u.name AS owner_name, u.active AS owner_active
    FROM vertex_accounts v LEFT JOIN users u ON u.id = v.owner_id`);
  const vtxMap = new Map<string, vertex.VertexAccountView>();
  if (Array.isArray(vtxViews)) {
    for (const v of vtxViews) vtxMap.set(v.id, v);
  }
  const vtxStat: SiteHealthSnapshot['vertex'] = {
    total: vtxRows.length, active: 0, cooldown: 0, disabled: 0, error: 0, missing: 0, todayUsd: 0, problems: [],
  };
  const vtxOwners = new Set<number>();
  for (const r of vtxRows) {
    const uid = Number(r.owner_id);
    const ownerName = String(r.owner_name || '—');
    if (!r.owner_active) continue;
    vtxOwners.add(uid);
    if (r.disabled) { vtxStat.disabled++; continue; }
    const aid = String(r.auth_id);
    const live = vtxMap.get(aid);
    const prob = classifyVertexProblem(r, live, Boolean(live), Array.isArray(vtxViews));
    const rawLabel = live?.label || String(r.note || r.project_id || (r.key_tail ? `Key···${r.key_tail}` : aid));
    const safeLabel = rawLabel.includes('@') ? maskEmailLocal(rawLabel) : rawLabel;
    if (prob) {
      if (prob.kind === 'vtx_missing') vtxStat.missing++;
      else vtxStat.error++;
      vtxStat.problems.push({
        pool: 'vertex', ownerId: uid, ownerName, target: safeLabel,
        kind: prob.kind, label: prob.label, detail: prob.hint.slice(0, 80),
      });
      bumpOwner(uid, ownerName, 'Vertex AI', false);
    } else if (live?.status === 'cooldown') {
      vtxStat.cooldown++;
      bumpOwner(uid, ownerName, 'Vertex AI', false);
    } else {
      vtxStat.active++;
      bumpOwner(uid, ownerName, 'Vertex AI', true);
    }
  }
  for (const uid of vtxOwners) {
    vtxStat.todayUsd += vertex.getUserVertexBudget(uid).todayUsd;
  }
  vtxStat.todayUsd = Math.round(vtxStat.todayUsd * 100) / 100;

  // 4. 用户账号与 24h 流量健康
  const since24h = refNow - 86400e3;
  const uCounts = one(`SELECT
    COUNT(*) AS total,
    SUM(active = 1) AS active,
    SUM(active = 0 AND disabled_reason = 'discord') AS dis_discord,
    SUM(active = 0 AND disabled_reason != 'discord') AS dis_admin,
    SUM(bot_quiet = 1) AS quiet,
    SUM(auto_sleep = 1) AS auto_sleep
    FROM users`)!;
  const act24 = one(`SELECT COUNT(DISTINCT user_id) AS n FROM usage WHERE ts >= ? AND path != '/discord/chat'`, since24h)!;

  const topErrRows = all(
    `SELECT u.user_id, us.name, COUNT(*) AS total, SUM(u.result != 'ok' AND u.status != 499) AS bad
     FROM usage u JOIN users us ON us.id = u.user_id
     WHERE u.ts >= ? AND u.path != '/discord/chat'
     GROUP BY u.user_id HAVING bad >= 5 ORDER BY bad DESC LIMIT 5`,
    since24h,
  );
  const topErrorUsers24h = topErrRows.map((r) => {
    const why = one(
      `SELECT COALESCE(NULLIF(reason,''), result || ' ' || status) AS k, COUNT(*) AS c
       FROM usage WHERE user_id = ? AND ts >= ? AND result != 'ok' AND status != 499
       GROUP BY k ORDER BY c DESC LIMIT 1`,
      r.user_id, since24h,
    );
    return {
      name: String(r.name || '—'),
      bad: Number(r.bad || 0),
      total: Number(r.total || 0),
      topReason: String(why?.k || '').slice(0, 50),
    };
  });

  const byPool: Record<string, { total: number; ok: number; bad: number }> = {};
  let u24Total = 0, u24Ok = 0, u24Bad = 0;
  for (const r of all(
    `SELECT pool, COUNT(*) AS total, SUM(result = 'ok') AS ok, SUM(result != 'ok' AND status != 499) AS bad
     FROM usage WHERE ts >= ? AND path != '/discord/chat' GROUP BY pool`,
    since24h,
  )) {
    const t = Number(r.total || 0), ok = Number(r.ok || 0), bad = Number(r.bad || 0);
    byPool[String(r.pool)] = { total: t, ok, bad };
    u24Total += t; u24Ok += ok; u24Bad += bad;
  }

  // 出口绑定统计
  const pubNodes = exit.loadNodes();
  const bindCounts: Record<string, number> = {};
  for (const r of all('SELECT kind, COUNT(*) AS n FROM exit_bindings GROUP BY kind')) {
    bindCounts[String(r.kind)] = Number(r.n || 0);
  }

  const noAvailOwners = [...ownerPool.values()]
    .filter((x) => x.total > 0 && x.usable === 0)
    .map(({ ownerId, name, pool, total }) => ({ ownerId, name, pool, total }));

  return {
    at: refNow,
    backends: {
      agm: { ok: agmOk, error: agmErr },
      ais2: { enabled: ais2Enabled, ok: ais2Ok, error: ais2Err },
      vertex: { enabled: vtxEnabled, ok: vtxOk, error: vtxErr },
      exit: {
        enabled: exit.isExitEnabled(),
        publicTotal: pubNodes.length,
        vipTotal: pubNodes.filter((n) => !!n.vip).length,
        bindings: bindCounts,
      },
    },
    agm: agmStat,
    ais2: ais2Stat,
    vertex: vtxStat,
    users: {
      total: Number(uCounts.total || 0),
      active: Number(uCounts.active || 0),
      disabledDiscord: Number(uCounts.dis_discord || 0),
      disabledAdmin: Number(uCounts.dis_admin || 0),
      active24h: Number(act24?.n || 0),
      quietCount: Number(uCounts.quiet || 0),
      autoSleepCount: Number(uCounts.auto_sleep || 0),
      noAvailOwners,
      topErrorUsers24h,
    },
    usage24h: { total: u24Total, ok: u24Ok, bad: u24Bad, byPool },
  };
}

/** 格式化全站健康巡检报告（管理员含异常清单，普通成员仅脱敏总览） */
export function formatSiteHealthReport(
  snap: SiteHealthSnapshot,
  opts: { admin: boolean; section?: string; maxLen?: number },
): string {
  const sec = String(opts.section || 'all').toLowerCase();
  const maxLen = opts.maxLen ?? 1950;
  const lamp = (ok: boolean, enabled = true) => (!enabled ? '⚪ 未启用' : ok ? '🟢 正常' : '🔴 异常');

  const lines: string[] = [];
  const rate = snap.usage24h.total ? Math.round((snap.usage24h.ok / snap.usage24h.total) * 100) : 100;
  lines.push(`🩺 **小锅饭全站巡检报告**（24h ${snap.usage24h.total} 次 · 成功率 ${rate}%）`);
  lines.push(
    `🔌 后端：AGM ${lamp(snap.backends.agm.ok)} ｜ AI Studio ${lamp(snap.backends.ais2.ok, snap.backends.ais2.enabled)} ｜ Vertex ${lamp(snap.backends.vertex.ok, snap.backends.vertex.enabled)} ｜ 出口分流 ${snap.backends.exit.enabled ? '🟢 开' : '⚪ 关'}`,
  );
  if (!snap.backends.agm.ok) lines.push(`  └ AGM 报错：${snap.backends.agm.error}`);
  if (snap.backends.ais2.enabled && !snap.backends.ais2.ok) lines.push(`  └ AI Studio 报错：${snap.backends.ais2.error}`);
  if (snap.backends.vertex.enabled && !snap.backends.vertex.ok) lines.push(`  └ Vertex 报错：${snap.backends.vertex.error}`);

  if (sec === 'all' || sec === 'agm') {
    const pDetail = Object.entries(snap.agm.byProblem).map(([k, n]) => `${k}:${n}`).join(' ');
    lines.push(
      `🔒 **小锅饭 AGM**（${snap.agm.total}）：正常 ${snap.agm.ok} · 休眠 ${snap.agm.sleeping}${snap.agm.sleepProblem ? `(含异常${snap.agm.sleepProblem})` : ''} · 冷却/耗尽 ${snap.agm.cooling + snap.agm.exhausted} · 异常 ${snap.agm.problems.length}${pDetail ? `（${pDetail}）` : ''} · 手动停用 ${snap.agm.manualDisabled}`,
    );
  }
  if (sec === 'all' || sec === 'aistudio2') {
    lines.push(
      `🧪 **AI Studio 2**（${snap.ais2.total}）：正常 ${snap.ais2.ready} · 登录态失效 ${snap.ais2.authRequired}${snap.ais2.deviceBoundBad ? `(设备绑定${snap.ais2.deviceBoundBad})` : ''} · 受限/验证 ${snap.ais2.restricted} · 地区不支持 ${snap.ais2.regionErr} · 失效 ${snap.ais2.dead}${snap.ais2.missing ? ` · 缺失 ${snap.ais2.missing}` : ''}`,
    );
  }
  if (sec === 'all' || sec === 'vertex') {
    lines.push(
      `💎 **Vertex AI**（${snap.vertex.total}）：正常 ${snap.vertex.active} · 冷却 ${snap.vertex.cooldown} · 异常 ${snap.vertex.error + snap.vertex.missing} · 停用 ${snap.vertex.disabled} · 今日估算 $${snap.vertex.todayUsd.toFixed(2)}`,
    );
  }
  if (sec === 'all' || sec === 'users') {
    lines.push(
      `👥 **用户账号**（${snap.users.total}）：活跃 ${snap.users.active}（24h 在用 ${snap.users.active24h}） · 掉身份组停用 ${snap.users.disabledDiscord} · 管理员停用 ${snap.users.disabledAdmin} · 无可用号池告警 ${snap.users.noAvailOwners.length}`,
    );
  }
  if (sec === 'all' || sec === 'exits') {
    const b = snap.backends.exit.bindings;
    lines.push(
      `🌐 **出口分流**：公共节点 ${snap.backends.exit.publicTotal}（VIP ${snap.backends.exit.vipTotal}） · 绑定 AGM ${b.agm || 0} / AI Studio ${b.ais2 || 0} / Vertex ${b.vertex || 0}`,
    );
  }

  if (!opts.admin) return lines.join('\n').slice(0, maxLen);

  // 管理员追加异常凭证与账号明细（严格打码邮箱）
  const details: string[] = [];
  const allProbs = [
    ...(sec === 'all' || sec === 'agm' ? snap.agm.problems : []),
    ...(sec === 'all' || sec === 'aistudio2' ? snap.ais2.problems : []),
    ...(sec === 'all' || sec === 'vertex' ? snap.vertex.problems : []),
  ];
  if (allProbs.length) {
    details.push(`\n⚠️ **活跃凭证异常明细（共 ${allProbs.length} 条）**`);
    const tagMap = { agm: 'AGM', aistudio2: 'AIS2', vertex: 'VTX' } as const;
    for (const p of allProbs) {
      details.push(`· [${tagMap[p.pool]}] **${p.ownerName}** \`${p.target}\` — ${p.label}`);
    }
  }
  if ((sec === 'all' || sec === 'users') && snap.users.noAvailOwners.length) {
    details.push(`\n🪫 **单池无可用凭证成员（${snap.users.noAvailOwners.length}）**`);
    for (const x of snap.users.noAvailOwners.slice(0, 8)) {
      details.push(`· **${x.name}** 的 ${x.pool}（共 ${x.total} 个号，当前均不可用）`);
    }
  }
  if ((sec === 'all' || sec === 'users') && snap.users.topErrorUsers24h.length) {
    details.push(`\n🚨 **24h 高报错成员**`);
    for (const x of snap.users.topErrorUsers24h.slice(0, 5)) {
      details.push(`· **${x.name}**：失败 ${x.bad}/${x.total} 次（主因：${x.topReason || '未知'}）`);
    }
  }

  let text = lines.join('\n');
  let dropped = 0;
  for (let i = 0; i < details.length; i++) {
    const line = details[i];
    if (text.length + 1 + line.length + 28 > maxLen) {
      dropped = details.slice(i).filter((l) => l.startsWith('· ')).length;
      break;
    }
    text += '\n' + line;
  }
  if (dropped > 0) text += `\n…其余 ${dropped} 条异常已省略（可按池筛选查看）`;
  return text;
}

/** 生成附在每日日报底部的紧凑脱敏健康速报 */
export function formatDailyHealthSummary(snap: SiteHealthSnapshot): string {
  const lines = ['🩺 **全站凭证与账号健康速报**'];
  lines.push(`· 小锅饭 AGM：正常 ${snap.agm.ok} · 休眠 ${snap.agm.sleeping} · 冷却/耗尽 ${snap.agm.cooling + snap.agm.exhausted} · 异常 ${snap.agm.problems.length}`);
  if (snap.ais2.total > 0 || snap.backends.ais2.enabled) {
    lines.push(`· AI Studio 2：正常 ${snap.ais2.ready} · 登录态失效 ${snap.ais2.authRequired} · 受限/地区 ${snap.ais2.restricted + snap.ais2.regionErr} · 失效 ${snap.ais2.dead}`);
  }
  if (snap.vertex.total > 0 || snap.backends.vertex.enabled) {
    lines.push(`· Vertex AI：正常 ${snap.vertex.active} · 异常 ${snap.vertex.error + snap.vertex.missing} · 今日估算 $${snap.vertex.todayUsd.toFixed(2)}`);
  }
  const downBackends = [
    !snap.backends.agm.ok ? 'AGM' : '',
    snap.backends.ais2.enabled && !snap.backends.ais2.ok ? 'AI Studio' : '',
    snap.backends.vertex.enabled && !snap.backends.vertex.ok ? 'Vertex' : '',
  ].filter(Boolean);
  lines.push(
    `· 活跃成员：${snap.users.active} 人（24h 在用 ${snap.users.active24h} 人${snap.users.disabledDiscord ? ` · 掉身份组停用 ${snap.users.disabledDiscord} 人` : ''}）${downBackends.length ? ` ｜ 🔴 后端异常：${downBackends.join('、')}` : ''}`,
  );
  return lines.join('\n');
}
