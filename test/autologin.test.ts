// 买号 JSON 解析、TOTP 校验、站内托管油猴脚本及自动登录任务全链路集成测试
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { startMockAGM, type MockAGMHandle } from './mock-agm-bin.ts';
import { extractTotpSecret, isValidTotpSecret, generateTotp, parseAccountPayload } from '../src/autologin.ts';
import { unwrapCookieInput } from '../src/aistudio2.ts';

const AIS2_KEY = 'ais2-al-key';
const AIS2_PASS = 'ais2-al-pass';
const AUTOLOGIN_TOKEN = 'autologin-secret-token-123456';

function startMockAIS2() {
  const accounts = new Map<string, { id: string; state: string; benefit_tier: string; enabled: boolean; proxy: string }>();
  const tasks = new Map<string, any>();
  let seq = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const P = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const M = (req.method || 'GET').toUpperCase();
    const send = (code: number, obj: unknown, extraHeaders: Record<string, string> = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...extraHeaders });
      res.end(obj === null ? '' : JSON.stringify(obj));
    };

    if (P === '/api/auth/login' && M === 'POST') {
      return send(200, { authenticated: true }, { 'Set-Cookie': 'aistudio_admin=tok-al; Path=/api; HttpOnly' });
    }
    if (!String(req.headers.cookie || '').includes('aistudio_admin=tok-al')) {
      return send(401, { error: { message: 'unauthorized' } });
    }
    if (P === '/api/status') return send(200, { running: true });
    if (P === '/api/control/start') return send(200, { running: true });
    if (P === '/api/accounts' && M === 'GET') {
      return send(200, { accounts: [...accounts.values()] });
    }
    if (P === '/api/accounts/import/cookies/discover' && M === 'POST') {
      const j = JSON.parse(raw || '{}');
      const txt = String(j.cookies || '');
      let email = '';
      try {
        const arr = JSON.parse(txt);
        const sapisid = Array.isArray(arr) ? arr.find((c: any) => c.name === 'SAPISID')?.value : '';
        if (sapisid) email = String(sapisid);
      } catch {
        const m = /SAPISID=([^;\s]+)/.exec(txt);
        if (m) email = m[1];
      }
      if (!email) return send(400, { error: { message: '缺少 SAPISID' } });
      return send(200, { accounts: [{ email, auth_user: 0, signed_out: false, restricted: false, device_bound: false }] });
    }
    if (P === '/api/accounts/import/cookies' && M === 'POST') {
      const j = JSON.parse(raw || '{}');
      const email = String(j.items?.[0]?.email || '').toLowerCase();
      const tid = 't-' + (++seq);
      const task: any = { id: tid, state: 'running', items: [{ label: email, state: 'running' }] };
      tasks.set(tid, task);
      setTimeout(() => {
        accounts.set(email, { id: email, state: 'ready', benefit_tier: 'pro', enabled: true, proxy: '' });
        task.state = 'done';
        task.items = [{ label: email, state: 'done' }];
      }, 20);
      return send(202, { task });
    }
    if (P === '/api/accounts/tasks') return send(200, { tasks: [...tasks.values()] });
    if (P.startsWith('/api/accounts/tasks/') && M === 'DELETE') {
      res.writeHead(204).end();
      return;
    }
    if (P.startsWith('/api/accounts/') && M === 'PUT') {
      const email = decodeURIComponent(P.slice('/api/accounts/'.length)).toLowerCase();
      const acc = accounts.get(email);
      if (!acc) return send(404, { error: { message: 'not found' } });
      const b = JSON.parse(raw || '{}');
      acc.proxy = String(b.proxy || '');
      return send(200, { account: acc });
    }
    send(404, { error: { message: 'not found' } });
  });

  return { server, accounts };
}

function startMockAutologinWorker(vncPort: number) {
  const jobs = new Map<string, any>();
  const received: any[] = [];
  let seq = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const P = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const M = (req.method || 'GET').toUpperCase();
    const send = (code: number, obj: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    if (req.headers.authorization !== 'Bearer ' + AUTOLOGIN_TOKEN) return send(401, { errorCode: 'unauthorized' });

    if (P === '/jobs' && M === 'POST') {
      const b = JSON.parse(raw || '{}');
      received.push(b);
      const jid = 'mj-' + (++seq);
      const job: any = {
        jobId: jid,
        status: 'running',
        stage: 'logging_in',
        detail: '正在输入邮箱密码',
        vncPort: String(b.email).includes('captcha') ? vncPort : undefined,
      };
      jobs.set(jid, job);
      setTimeout(() => {
        if (String(b.email).includes('sms')) {
          job.status = 'failed';
          job.stage = 'failed';
          job.errorCode = 'need_phone_verify';
          job.message = 'Google 触发手机短信验证，请改用「浏览器」手动登录';
        } else if (String(b.email).includes('captcha')) {
          job.status = 'need_human';
          job.stage = 'need_human';
          job.detail = 'Google 触发了人机验证，请在弹窗中完成验证';
          job.vncPort = vncPort;
        } else if (b.mode === 'verify_aistudio') {
          job.status = 'need_human';
          job.stage = 'need_human';
          job.email = b.email;
          job.detail = '已自动登录并打开验证页，请完成验证后点我已完成';
          job.vncPort = vncPort;
        } else if (b.mode === 'appeal') {
          job.status = 'done';
          job.stage = 'done';
          job.appealResult = { submitted: true, kind: 'form' };
        } else {
          job.status = 'done';
          job.stage = 'done';
          job.cookies = [
            { domain: '.google.com', name: 'SAPISID', value: b.email, path: '/', httpOnly: false, secure: true },
            { domain: '.aistudio.google.com', name: 'OSID', value: 'osid-ok', path: '/', httpOnly: true, secure: true },
          ];
        }
      }, 60);
      return send(202, { jobId: jid });
    }
    if (P.endsWith('/resume') && M === 'POST') {
      const jid = decodeURIComponent(P.slice('/jobs/'.length, -'/resume'.length));
      const job = jobs.get(jid);
      if (job) {
        job.status = 'done';
        job.stage = 'done';
        job.vncPort = null;
        job.cookies = [{ domain: '.google.com', name: 'SAPISID', value: job.email || 'captchabuyer@gmail.com', path: '/', httpOnly: false, secure: true }];
      }
      return send(200, { ok: true });
    }
    if (P.endsWith('/cancel') && M === 'POST') {
      const jid = decodeURIComponent(P.slice('/jobs/'.length, -'/cancel'.length));
      const job = jobs.get(jid);
      if (job) {
        job.status = 'failed';
        job.stage = 'failed';
        job.errorCode = 'cancelled';
        job.message = 'cancelled';
        job.vncPort = null;
      }
      return send(200, { ok: true });
    }
    if (P.startsWith('/jobs/') && M === 'GET') {
      const jid = decodeURIComponent(P.slice('/jobs/'.length));
      const job = jobs.get(jid);
      if (!job) return send(404, { errorCode: 'not_found' });
      return send(200, job);
    }
    send(404, { errorCode: 'not_found' });
  });

  return { server, received };
}

test('TOTP RFC 6238 向量校验与 otpauth 提取', () => {
  assert.equal(extractTotpSecret('otpauth://totp/Google:a@b.com?secret=jbsw y3dp-ehpk3pxp&issuer=Google'), 'JBSWY3DPEHPK3PXP');
  assert.equal(isValidTotpSecret('JBSWY3DPEHPK3PXP'), true);
  assert.equal(isValidTotpSecret('bad!@#'), false);
  // RFC 6238 官方测试向量 (secret='12345678901234567890' -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ, t=59s -> 287082)
  assert.equal(generateTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000, 30, 6), '287082');
});

test('unwrapCookieInput 兼容新油猴数组包装格式', () => {
  const arr = [{ domain: '.google.com', name: 'SAPISID', value: 'ok' }];
  const res = unwrapCookieInput(JSON.stringify({ cookies: arr, authUser: 2 }));
  assert.equal(res.preferredAuthUser, 2);
  assert.deepEqual(JSON.parse(res.cookieText), arr);
});

test('parseAccountPayload 兼容单对象、数组、嵌套结构与四段分隔文本', () => {
  const single = parseAccountPayload(JSON.stringify({
    account: { mail: 'Buyer1@gmail.com', pwd: 'p1!' },
    twoFactor: { secret: 'jbsw y3dp ehpk 3pxp' },
    backup_email: 'rec1@outlook.com',
  }));
  assert.equal(single.length, 1);
  assert.equal(single[0].email, 'buyer1@gmail.com');
  assert.equal(single[0].password, 'p1!');
  assert.equal(single[0].totpSecret, 'JBSWY3DPEHPK3PXP');
  assert.equal(single[0].recoveryEmail, 'rec1@outlook.com');
  assert.equal(single[0].issue, null);

  const lines = parseAccountPayload('alpha@gmail.com----pw123----rec@qq.com----JBSWY3DPEHPK3PXP\nbeta@gmail.com----pw456----MFRGGZDFMZTWQ2LK');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].email, 'alpha@gmail.com');
  assert.equal(lines[0].recoveryEmail, 'rec@qq.com');
  assert.equal(lines[0].totpSecret, 'JBSWY3DPEHPK3PXP');
  assert.equal(lines[1].email, 'beta@gmail.com');
  assert.equal(lines[1].totpSecret, 'MFRGGZDFMZTWQ2LK');

  // 真实买号渠道常见形态：account 键排在 email 之前且内嵌 "邮箱----16位含Base32字符集混合密码----32位小写Base32密钥"
  const agyChannel = parseAccountPayload(JSON.stringify({
    access_token: 'ya29.fake',
    refresh_token: '1//fake',
    account: 'SampleUser@gmail.com----AbcdEfghIjkl36Mn----agoqnmbcz2wzjmbqjukfiemyk7zq33oi',
    email: 'SampleUser@gmail.com',
  }));
  assert.equal(agyChannel.length, 1);
  assert.equal(agyChannel[0].email, 'sampleuser@gmail.com');
  assert.equal(agyChannel[0].password, 'AbcdEfghIjkl36Mn');
  assert.equal(agyChannel[0].totpSecret, 'AGOQNMBCZ2WZJMBQJUKFIEMYK7ZQ33OI');
  assert.equal(agyChannel[0].issue, null);

  // 即使完全没有顶层 email 字段，仅靠 account 拼接串也能正常抽出纯邮箱
  const onlyAccountKey = parseAccountPayload(JSON.stringify({
    account: 'OnlyAcc@gmail.com----MixPassWord12345----agoqnmbcz2wzjmbqjukfiemyk7zq33oi',
  }));
  assert.equal(onlyAccountKey[0].email, 'onlyacc@gmail.com');
  assert.equal(onlyAccountKey[0].password, 'MixPassWord12345');
  assert.equal(onlyAccountKey[0].totpSecret, 'AGOQNMBCZ2WZJMBQJUKFIEMYK7ZQ33OI');
});

const ais2 = startMockAIS2();
const mockVncServer = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<html>noVNC mock</html>');
});
let worker: ReturnType<typeof startMockAutologinWorker>;
let mockAgm: MockAGMHandle;
let portal: ChildProcess;
let base = '';
let dataDir = '';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  mockAgm = await startMockAGM();
  await new Promise<void>((r) => ais2.server.listen(0, '127.0.0.1', () => r()));
  const tryListenVnc = (port: number) => new Promise<number>((resolve, reject) => {
    mockVncServer.once('error', reject);
    mockVncServer.listen(port, '127.0.0.1', () => resolve(port));
  });
  let vncPort = 6088;
  for (let p = 6088; p <= 6095; p++) {
    try { vncPort = await tryListenVnc(p); break; } catch {}
  }
  worker = startMockAutologinWorker(vncPort);
  await new Promise<void>((r) => worker.server.listen(0, '127.0.0.1', () => r()));
  const ais2Port = (ais2.server.address() as AddressInfo).port;
  const workerPort = (worker.server.address() as AddressInfo).port;
  dataDir = mkdtempSync(join(tmpdir(), 'agy-pot-al-'));
  writeFileSync(join(dataDir, 'exit-nodes.json'), JSON.stringify([
    { id: 'us-1', name: '美国节点1', airport: 'test', port: 22001, ip: '1.2.3.4', proxyUrl: 'socks5://172.17.0.1:22001', group: 'G22001' },
  ]));
  const port = 21200 + Math.floor(Math.random() * 500);
  base = `http://127.0.0.1:${port}`;
  portal = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      PUBLIC_URL: 'https://example.invalid/xgf',
      DATA_DIR: dataDir,
      AGM_BASE_URL: mockAgm.baseUrl,
      AGM_API_KEY: mockAgm.apiKey,
      DISABLE_DISCORD: '1',
      DEV_LOGIN: '1',
      COOKIE_SECURE: '0',
      QUOTA_REFRESH_MINUTES: '0',
      ROLE_RECHECK_MINUTES: '0',
      AISTUDIO2_URL: `http://127.0.0.1:${ais2Port}`,
      AISTUDIO2_API_KEY: AIS2_KEY,
      AISTUDIO2_ADMIN_USER: 'admin',
      AISTUDIO2_ADMIN_PASSWORD: AIS2_PASS,
      AISTUDIO2_RECHECK_MINUTES: '0',
      AUTOLOGIN_URL: `http://127.0.0.1:${workerPort}`,
      AUTOLOGIN_TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/healthz')).ok) break; } catch {}
    await sleep(100);
  }
});

after(async () => {
  if (portal && portal.exitCode === null) {
    const exited = new Promise<void>((r) => portal.once('exit', () => r()));
    portal.kill('SIGTERM');
    await Promise.race([exited, sleep(2000)]);
  }
  ais2.server.closeAllConnections();
  ais2.server.close();
  mockVncServer.closeAllConnections();
  mockVncServer.close();
  worker?.server.closeAllConnections();
  worker?.server.close();
  await mockAgm?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('站内油猴脚本路由可访问、不含旧18802且注入门户跳转地址', async () => {
  const r = await fetch(base + '/aistudio-cookie-grabber.user.js');
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.match(body, /@name\s+AGY Party AI Studio Cookie 助手/);
  assert.match(body, /https:\/\/example\.invalid\/xgf\/#aistudio2/);
  assert.equal(body.includes('18802'), false);
});

test('买号 JSON 解析脱敏预览、自动登录入池并绑定同出口节点', async () => {
  let cookie = '';
  const api = async (method: string, path: string, body?: any) => {
    const headers: Record<string, string> = { 'X-Portal-CSRF': '1' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('agy_sid=')) cookie = c.split(';')[0];
    return { status: res.status, data: await res.json() };
  };

  assert.equal((await api('POST', '/api/dev-login', { discordId: '500001', name: 'buyer' })).status, 200);

  const rawJson = JSON.stringify([
    { email: 'okbuyer@gmail.com', password: 'secret-password-1', totp: 'JBSWY3DPEHPK3PXP', recovery: 'help@qq.com' },
    { email: 'smsbuyer@gmail.com', password: 'secret-password-2', totp: 'JBSWY3DPEHPK3PXP' },
  ]);

  const prev = await api('POST', '/api/aistudio2/autologin/parse', { raw: rawJson });
  assert.equal(prev.status, 200);
  assert.equal(prev.data.total, 2);
  assert.equal(prev.data.accounts[0].hasPassword, true);
  assert.equal(prev.data.accounts[0].totpValid, true);
  assert.equal(prev.data.accounts[0].recoveryHint, 'he***@qq.com');
  assert.equal(JSON.stringify(prev.data).includes('secret-password-1'), false, '预览结果不得回传明文密码');
  assert.equal(JSON.stringify(prev.data).includes('JBSWY3DPEHPK3PXP'), false, '预览结果不得回传 2FA 密钥');

  const start = await api('POST', '/api/aistudio2/autologin/start', { raw: rawJson, nodeId: 'us-1' });
  assert.equal(start.status, 200);
  const jobId = start.data.id;

  let finalJob: any = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const poll = await api('GET', '/api/aistudio2/autologin/' + encodeURIComponent(jobId));
    assert.equal(poll.status, 200);
    if (poll.data.state === 'done') {
      finalJob = poll.data;
      break;
    }
  }
  assert.ok(finalJob, '自动登录任务应在超时前完成');
  assert.equal(finalJob.summary.done, 1);
  assert.equal(finalJob.summary.failed, 1);
  assert.equal(finalJob.items[0].state, 'done');
  assert.equal(finalJob.items[1].state, 'failed');
  assert.match(finalJob.items[1].detail, /手机短信验证/);
  assert.equal(ais2.accounts.get('okbuyer@gmail.com')?.proxy, 'socks5://172.17.0.1:22001');
  assert.equal(worker.received[0].proxyUrl, 'socks5://172.17.0.1:22001');
});

test('遇到人机验证触发 need_human 弹窗并支持严格用户隔离代理与点击完成后接力导入', async () => {
  const login = async (id: string, name: string) => {
    let ck = '';
    const r = await fetch(base + '/api/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1' },
      body: JSON.stringify({ discordId: id, name }),
    });
    for (const c of r.headers.getSetCookie()) if (c.startsWith('agy_sid=')) ck = c.split(';')[0];
    return ck;
  };
  const ckOwner = await login('500010', 'owner');
  const ckOther = await login('500011', 'other');

  const sRes = await fetch(base + '/api/aistudio2/autologin/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ raw: JSON.stringify({ email: 'captchabuyer@gmail.com', password: 'pw-1', totp: 'JBSWY3DPEHPK3PXP' }) }),
  });
  assert.equal(sRes.status, 200);
  const jobId = (await sRes.json()).id;

  let humanUrl = '';
  let liveViewUrl = '';
  for (let i = 0; i < 30; i++) {
    await sleep(60);
    const p = await (await fetch(base + '/api/aistudio2/autologin/' + encodeURIComponent(jobId), { headers: { cookie: ckOwner } })).json();
    if (!liveViewUrl && p.items?.[0]?.viewUrl) liveViewUrl = p.items[0].viewUrl;
    if (p.items?.[0]?.state === 'need_human') {
      humanUrl = p.items[0].humanUrl;
      break;
    }
  }
  assert.ok(humanUrl.startsWith(`autologin-view/${jobId}/vnc.html`), '应返回同源人工验证视图地址');
  assert.ok(!liveViewUrl || liveViewUrl.startsWith(`autologin-view/${jobId}/vnc.html`), '运行中亦可暴露实时 VNC 视图地址');

  // 他人严禁越权访问本人正在操作的人机验证窗口
  const forbid = await fetch(base + '/' + humanUrl, { headers: { cookie: ckOther } });
  assert.equal(forbid.status, 403);

  // 本人可正常访问 noVNC 代理视图
  const okView = await fetch(base + '/' + humanUrl, { headers: { cookie: ckOwner } });
  assert.equal(okView.status, 200);
  assert.match(await okView.text(), /noVNC mock/);

  // 人工点完后点「我已完成」续跑入池
  const resu = await fetch(base + `/api/aistudio2/autologin/${encodeURIComponent(jobId)}/resume`, {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', cookie: ckOwner },
  });
  assert.equal(resu.status, 200);

  let finalState = '';
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + '/api/aistudio2/autologin/' + encodeURIComponent(jobId), { headers: { cookie: ckOwner } })).json();
    if (p.state === 'done') { finalState = p.items?.[0]?.state; break; }
  }
  assert.equal(finalState, 'done');
  assert.ok(ais2.accounts.has('captchabuyer@gmail.com'));
});

test('403 自动填表申诉：校验越权与邮箱匹配、提交后自动关号并写入 appealedAt 计时、恢复后自动清零', async () => {
  const login = async (id: string, name: string) => {
    let ck = '';
    const r = await fetch(base + '/api/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1' },
      body: JSON.stringify({ discordId: id, name }),
    });
    for (const c of r.headers.getSetCookie()) if (c.startsWith('agy_sid=')) ck = c.split(';')[0];
    return ck;
  };
  const ckOwner = await login('500020', 'appeal_owner');
  const ckOther = await login('500021', 'appeal_other');

  const rtRes = await fetch(base + '/api/accounts/refresh-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ tokens: '1//rt_appeal_403_1234567890123456' }),
  });
  assert.equal(rtRes.status, 200);
  const accId = (await rtRes.json()).results[0].account;

  mockAgm.patchAccount(accId, {
    banned: true,
    validation_url: 'https://forms.gle/hGzM9MEUv2azZsrb9',
    quota: { is_forbidden: true, forbidden_reason: 'TOS_VIOLATION', models: [] },
  });

  // 刷新列表同步 action_url 入库
  const accsBefore = await (await fetch(base + '/api/accounts', { headers: { cookie: ckOwner } })).json();
  const targetAcc = accsBefore.find((x: any) => x.id === accId);
  assert.equal(targetAcc.active, true);
  assert.equal(targetAcc.action?.url, 'https://forms.gle/hGzM9MEUv2azZsrb9');
  assert.equal(targetAcc.appealedAt, null);

  // 1. 他人越权发起申诉必须被 404 拦下
  const forbidRes = await fetch(base + `/api/accounts/${encodeURIComponent(accId)}/appeal/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOther },
    body: JSON.stringify({ password: 'pw' }),
  });
  assert.equal(forbidRes.status, 404);

  // 2. 拖入不同邮箱的 JSON 必须拦截
  const mismatchRes = await fetch(base + `/api/accounts/${encodeURIComponent(accId)}/appeal/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ raw: JSON.stringify({ account: 'wrong_person@example.com----Pw123----JBSWY3DPEHPK3PXP' }) }),
  });
  assert.equal(mismatchRes.status, 400);

  // 3. 提交匹配邮箱的买号 JSON 触发 403 自动申诉
  const matchedJson = JSON.stringify({
    account: `${targetAcc.email}----AbcdEfgh12345678----agoqnmbcz2wzjmbqjukfiemyk7zq33oi`,
    email: targetAcc.email,
  });
  const startRes = await fetch(base + `/api/accounts/${encodeURIComponent(accId)}/appeal/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ raw: matchedJson }),
  });
  assert.equal(startRes.status, 200);
  const jobId = (await startRes.json()).id;

  let doneJob: any = null;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(jobId)}`, { headers: { cookie: ckOwner } })).json();
    if (p.state === 'done') { doneJob = p; break; }
  }
  assert.equal(doneJob?.items?.[0]?.state, 'done');
  assert.equal(worker.received.at(-1)?.mode, 'appeal');
  assert.equal(worker.received.at(-1)?.appealUrl, 'https://forms.gle/hGzM9MEUv2azZsrb9');

  // 4. 提交成功后该号必须已自动关闭且带有 appealedAt 计时
  const accsAfter = await (await fetch(base + '/api/accounts', { headers: { cookie: ckOwner } })).json();
  const appealedAcc = accsAfter.find((x: any) => x.id === accId);
  assert.equal(appealedAcc.active, false);
  assert.ok(Number.isFinite(appealedAcc.appealedAt) && appealedAcc.appealedAt > 0);

  // 5. 账号解封并手动重新启用后，appealedAt 自动清零
  mockAgm.patchAccount(accId, { banned: false, validation_url: null });
  const enRes = await fetch(base + `/api/accounts/${encodeURIComponent(accId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ active: true }),
  });
  assert.equal(enRes.status, 200);
  const enBody = await enRes.json();
  assert.equal(enBody.active, true);
  assert.equal(enBody.appealedAt, null);
});

test('卡住的任务可通过 GET /active 查询并用 /cancel 或 /cancel-active 立即关停释放槽位', async () => {
  let ck = '';
  const lr = await fetch(base + '/api/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1' },
    body: JSON.stringify({ discordId: '500030', name: 'cancel_tester' }),
  });
  for (const c of lr.headers.getSetCookie()) if (c.startsWith('agy_sid=')) ck = c.split(';')[0];

  // 发起一个停留在 need_human（captcha）的阻塞任务
  const s1 = await fetch(base + '/api/aistudio2/autologin/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ck },
    body: JSON.stringify({ raw: JSON.stringify({ email: 'captchastuck@gmail.com', password: 'pw-1' }) }),
  });
  assert.equal(s1.status, 200);
  const j1 = await s1.json();

  // 开启第二个任务应立刻被 409 拦住，同时 /api/autologin/active 返回当前占坑任务
  const s2 = await fetch(base + '/api/aistudio2/autologin/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ck },
    body: JSON.stringify({ raw: JSON.stringify({ email: 'okbuyer@gmail.com', password: 'pw-2' }) }),
  });
  assert.equal(s2.status, 409);

  const act = await (await fetch(base + '/api/autologin/active', { headers: { cookie: ck } })).json();
  assert.equal(act.job?.id, j1.id);

  // 点「强制关闭旧任务」必须秒级结束旧任务并释放槽位
  const clr = await fetch(base + '/api/autologin/cancel-active', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', cookie: ck },
  });
  assert.equal(clr.status, 200);
  const clrJson = await clr.json();
  assert.equal(clrJson.closed, 1);

  const actAfter = await (await fetch(base + '/api/autologin/active', { headers: { cookie: ck } })).json();
  assert.equal(actAfter.job, null);

  // 立即可开新任务不再报 409
  const s3 = await fetch(base + '/api/aistudio2/autologin/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ck },
    body: JSON.stringify({ raw: JSON.stringify({ email: 'okbuyer2@gmail.com', password: 'pw-3' }) }),
  });
  assert.equal(s3.status, 200);
  await fetch(base + '/api/autologin/cancel-active', { method: 'POST', headers: { 'X-Portal-CSRF': '1', cookie: ck } });
});

test('AI Studio 内置验证：自动登录+弹 VNC 验证后自动重导恢复并保留权重，且支持留空密码手动登录', async () => {
  let ckOwner = '', ckOther = '';
  const loginAs = async (discordId: string, name: string) => {
    const r = await fetch(base + '/api/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1' },
      body: JSON.stringify({ discordId, name }),
    });
    let ck = '';
    for (const c of r.headers.getSetCookie()) if (c.startsWith('agy_sid=')) ck = c.split(';')[0];
    return ck;
  };
  ckOwner = await loginAs('500040', 'verify_owner');
  ckOther = await loginAs('500041', 'verify_other');

  const email = 'needverify@gmail.com';
  const up = await fetch(base + '/api/aistudio2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ cookies: JSON.stringify([{ domain: '.google.com', name: 'SAPISID', value: email }]) }),
  });
  assert.equal(up.status, 200);
  const acc = await up.json();

  // 先调好优先级权重为 10
  const pw = await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ weight: 10 }),
  });
  assert.equal(pw.status, 200);

  // 1. 他人越权发起内置验证必须被 404 拦下
  const forbid = await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/verify/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOther },
    body: JSON.stringify({ password: 'pw' }),
  });
  assert.equal(forbid.status, 404);

  // 2. 传不同邮箱 JSON 必须拦下
  const mismatch = await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/verify/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ raw: JSON.stringify({ account: 'other@gmail.com----Pw123----JBSWY3DPEHPK3PXP' }) }),
  });
  assert.equal(mismatch.status, 400);

  // 3. 传匹配买号 JSON 发起内置验证 -> 进入 need_human -> 点击「我已完成」自动重导恢复并保留原权重
  const startRes = await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/verify/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({ raw: JSON.stringify({ account: `${email}----VerifyPw123----JBSWY3DPEHPK3PXP` }) }),
  });
  assert.equal(startRes.status, 200);
  const jid = (await startRes.json()).id;

  let humanJob: any = null;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(jid)}`, { headers: { cookie: ckOwner } })).json();
    if (p.items?.[0]?.state === 'need_human') { humanJob = p; break; }
  }
  assert.ok(humanJob?.items?.[0]?.humanUrl, '应触发内置 VNC 验证窗口');
  assert.equal(worker.received.at(-1)?.mode, 'verify_aistudio');
  assert.equal(worker.received.at(-1)?.verifyUrl, 'https://aistudio.google.com/verify-account');

  assert.equal((await fetch(base + `/api/autologin/${encodeURIComponent(jid)}/resume`, {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', cookie: ckOwner },
  })).status, 200);

  let doneJob: any = null;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(jid)}`, { headers: { cookie: ckOwner } })).json();
    if (p.state === 'done') { doneJob = p; break; }
  }
  assert.equal(doneJob?.items?.[0]?.state, 'done');

  const listAfter = await (await fetch(base + '/api/aistudio2', { headers: { cookie: ckOwner } })).json();
  const restored = listAfter.find((x: any) => x.id === acc.id);
  assert.equal(restored?.status, 'valid');
  assert.equal(restored?.enabled, true);
  assert.equal(restored?.weight, 10, '验证重导后必须保留原有优先级权重');
  assert.equal(restored?.savedCred?.hasPassword, true, '验证成功后应顺手加密保留账密标记');

  // 清除内置凭据后，留空密码才能恢复为纯手动登录（且他人无法清除）
  assert.equal((await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/credentials`, {
    method: 'DELETE',
    headers: { 'X-Portal-CSRF': '1', cookie: ckOther },
  })).status, 404);
  assert.equal((await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/credentials`, {
    method: 'DELETE',
    headers: { 'X-Portal-CSRF': '1', cookie: ckOwner },
  })).status, 200);

  // 4. 留空密码也能正常启动（纯手动在内置窗口登录并验证）
  const manualStart = await fetch(base + `/api/aistudio2/${encodeURIComponent(acc.id)}/verify/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: ckOwner },
    body: JSON.stringify({}),
  });
  assert.equal(manualStart.status, 200);
  const mjid = (await manualStart.json()).id;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(mjid)}`, { headers: { cookie: ckOwner } })).json();
    if (p.items?.[0]?.state === 'need_human') break;
  }
  assert.equal(worker.received.at(-1)?.password, '');
  await fetch(base + `/api/autologin/${encodeURIComponent(mjid)}/resume`, {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', cookie: ckOwner },
  });
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(mjid)}`, { headers: { cookie: ckOwner } })).json();
    if (p.state === 'done') {
      assert.equal(p.items?.[0]?.state, 'done');
      break;
    }
  }
});

test('加密凭据托管：AGM 上传自动内置、重复补全、超 10 条批量导入、跨用户隔离及 403 免上传直跑', async () => {
  const login = async (id: string, name: string) => {
    let ck = '';
    const r = await fetch(base + '/api/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1' },
      body: JSON.stringify({ discordId: id, name }),
    });
    for (const c of r.headers.getSetCookie()) if (c.startsWith('agy_sid=')) ck = c.split(';')[0];
    return ck;
  };
  const uOwner = await login('400001', 'vault_owner');
  const uOther = await login('400002', 'vault_other');
  const mail = 'vault_403@example.com';
  const rt = '1//rt_vault_403_123456';

  // 1. 首次上传买号 JSON：应自动加密托管 password / 2FA / recovery，但列表视图绝对不暴露明文
  const up1 = await fetch(base + '/api/accounts/upload?name=vault.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: uOwner },
    body: JSON.stringify({
      email: mail,
      refresh_token: rt,
      account: `${mail}----VaultPass@99----vault-rec@gmail.com----JBSWY3DPEHPK3PXP`,
    }),
  });
  assert.equal(up1.status, 200);
  const up1Json = await up1.json();
  assert.equal(up1Json.results?.[0]?.ok, true);
  assert.equal(up1Json.results?.[0]?.credSaved, true);
  const aid = up1Json.results[0].account;

  // 模拟该号遇到 403 并强制刷新同步 action_url
  mockAgm.patchAccount(aid, {
    banned: true,
    validation_url: 'https://forms.gle/hGzM9MEUv2azZsrb9',
    quota: { is_forbidden: true, forbidden_reason: 'TOS_VIOLATION', models: [] },
  });
  const refRes = await fetch(base + '/api/accounts/refresh', {
    method: 'POST',
    headers: { 'X-Portal-CSRF': '1', cookie: uOwner },
  });
  assert.equal(refRes.status, 200);

  const listRes = await fetch(base + '/api/accounts', { headers: { cookie: uOwner } });
  const listText = await listRes.text();
  assert.ok(!listText.includes('VaultPass@99'), '接口绝不能泄露明文密码');
  assert.ok(!listText.includes('JBSWY3DPEHPK3PXP'), '接口绝不能泄露明文 2FA');
  const accView = JSON.parse(listText).find((x: any) => x.id === aid);
  assert.equal(accView?.action?.url, 'https://forms.gle/hGzM9MEUv2azZsrb9');
  assert.deepEqual(
    {
      hasPassword: accView?.savedCred?.hasPassword,
      hasTotp: accView?.savedCred?.hasTotp,
      hasRecovery: accView?.savedCred?.hasRecovery,
    },
    { hasPassword: true, hasTotp: true, hasRecovery: true },
  );

  // 2. 其他用户即使强行上传同一邮箱，也不得覆盖原主的内置账密，也不能返回 credSaved
  const upOther = await fetch(base + '/api/accounts/upload?name=hijack.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: uOther },
    body: JSON.stringify({
      email: mail,
      refresh_token: rt,
      account: `${mail}----EvilPass----MZXW6YTBOI======`,
    }),
  });
  const upOtherJson = await upOther.json();
  assert.equal(upOtherJson.results?.[0]?.ok, false);
  assert.equal(upOtherJson.results?.[0]?.error, 'duplicate');
  assert.ok(!upOtherJson.results?.[0]?.credSaved);

  // 3. 原主再次上传新密码 JSON（覆盖同步），提示 duplicate + credSaved=true
  const up2 = await fetch(base + '/api/accounts/upload?name=vault-update.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: uOwner },
    body: JSON.stringify({
      email: mail,
      refresh_token: rt,
      account: `${mail}----VaultPassNew!----JBSWY3DPEHPK3PXP`,
    }),
  });
  const up2Json = await up2.json();
  assert.equal(up2Json.results?.[0]?.error, 'duplicate');
  assert.equal(up2Json.results?.[0]?.credSaved, true);

  // 4. 直接免上传、留空参数发起 403 自动申诉，应自动从托管箱解封并传给 worker
  const stAppeal = await fetch(base + `/api/accounts/${encodeURIComponent(aid)}/appeal/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: uOwner },
    body: JSON.stringify({}),
  });
  assert.equal(stAppeal.status, 200);
  const ajid = (await stAppeal.json()).id;
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const p = await (await fetch(base + `/api/autologin/${encodeURIComponent(ajid)}`, { headers: { cookie: uOwner } })).json();
    if (p.state === 'done') break;
  }
  assert.equal(worker.received.at(-1)?.mode, 'appeal');
  assert.equal(worker.received.at(-1)?.password, 'VaultPassNew!');
  assert.equal(worker.received.at(-1)?.totpSecret, 'JBSWY3DPEHPK3PXP');
  assert.equal(worker.received.at(-1)?.recoveryEmail, 'vault-rec@gmail.com');

  // 5. 测试 >10 条的批量导入接口（如 15 条文本行）不受 MAX_AUTOLOGIN_BATCH=10 截断
  const bulkLines = Array.from({ length: 15 }, (_, i) => `bulk${i}@gmail.com----BulkPwd${i}----JBSWY3DPEHPK3PXP`);
  bulkLines[0] = `${mail}----BulkPwdOverride----JBSWY3DPEHPK3PXP`;
  const bulkRes = await fetch(base + '/api/accounts/credentials/import?name=bulk.txt', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Portal-CSRF': '1', cookie: uOwner },
    body: bulkLines.join('\n'),
  });
  assert.equal(bulkRes.status, 200);
  const bulkJson = await bulkRes.json();
  assert.equal(bulkJson.saved, 15);
  assert.ok(bulkJson.matched >= 1);

  // 6. 清除个人凭据后再次留空申诉必须拒绝（400）
  assert.equal((await fetch(base + `/api/accounts/${encodeURIComponent(aid)}/credentials`, {
    method: 'DELETE',
    headers: { 'X-Portal-CSRF': '1', cookie: uOwner },
  })).status, 200);
  const failAfterDel = await fetch(base + `/api/accounts/${encodeURIComponent(aid)}/appeal/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portal-CSRF': '1', cookie: uOwner },
    body: JSON.stringify({}),
  });
  assert.equal(failAfterDel.status, 400);
});
