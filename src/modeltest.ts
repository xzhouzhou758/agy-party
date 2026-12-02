// 凭证详情页「模型可用性测试」：携带单账号 X-AGM-Allowed-Accounts 白名单向共享总 AGM 发起精准测活并校验归属
import http from 'node:http';
import https from 'node:https';
import { config } from './config.ts';
import { one, run, now } from './db.ts';
import { maskSecrets } from './util.ts';
import { noteAction, clearAction } from './accaction.ts';

export type TestResult = { ok: boolean; status: number; ms: number; reply: string; error: string };

function postToAgmWithAllow(allowValue: string, body: string, timeoutMs: number): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const baseUrl = (process.env.AGM_BASE_URL || config.agmBaseUrl).replace(/\/+$/, '');
  const apiKey = process.env.AGM_API_KEY !== undefined ? process.env.AGM_API_KEY : config.agmApiKey;
  const target = new URL(baseUrl + '/v1/chat/completions');
  const tls = target.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const r = (tls ? https : http).request({
      host: target.hostname,
      port: target.port || (tls ? 443 : 80),
      method: 'POST',
      path: target.pathname + target.search,
      headers: {
        authorization: 'Bearer ' + apiKey,
        'x-api-key': apiKey,
        'X-AGM-Allowed-Accounts': allowValue,
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
      },
      timeout: timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        if (size < 65536) {
          chunks.push(c);
          size += c.length;
        }
      });
      res.on('end', () => resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    r.end(body);
  });
}

function errorText(status: number, body: string): string {
  let m = '';
  try {
    const j = JSON.parse(body);
    m = String(j?.error?.message || j?.message || j?.error || '');
  } catch {
    m = body;
  }
  m = maskSecrets(m.replace(/\s+/g, ' ').trim()).slice(0, 200);
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(m)) return '额度用完或被限流' + (m ? '：' + m : '');
  if (/no.*account|allowlist|unavailable/i.test(m)) return '这个号现在不可用（停用、冷却或不支持这个模型）';
  return m || 'HTTP ' + status;
}

const busy = new Set<number>();
export async function testModel(callerUserId: number, authId: string, model: string): Promise<TestResult> {
  if (busy.has(callerUserId)) return { ok: false, status: 429, ms: 0, reply: '', error: '上一个测试还没结束' };
  busy.add(callerUserId);

  const accRow = one("SELECT auth_id, owner_id, email FROM accounts WHERE auth_id = ? AND backend = 'agm'", authId);
  const ownerId = Number(accRow?.owner_id || callerUserId);
  const expectedEmail = String(accRow?.email || '').trim().toLowerCase();
  const allowItems = [authId.toLowerCase(), ...(expectedEmail ? [expectedEmail] : [])].join(',');
  const start = now();
  let res: TestResult;

  try {
    const r = await postToAgmWithAllow(
      allowItems,
      JSON.stringify({ model, stream: false, max_tokens: 64, messages: [{ role: 'user', content: 'Reply with one short word: ok' }] }),
      90000,
    );
    const servedEmail = String(r.headers['x-account-email'] || '').trim().toLowerCase();
    const ms = now() - start;

    // 校验返回邮箱不得偏离被测账号
    if (r.status >= 200 && r.status < 300 && servedEmail && expectedEmail && servedEmail !== expectedEmail) {
      res = { ok: false, status: 503, ms, reply: '', error: '安全拦截：上游响应账号与指定测试账号不符' };
    } else if (r.status >= 200 && r.status < 300) {
      let reply = '';
      try {
        const j = JSON.parse(r.body);
        const c = j?.choices?.[0]?.message?.content;
        reply = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => p?.text || '').join('') : '';
      } catch {}
      res = { ok: true, status: r.status, ms, reply: reply.trim().slice(0, 200), error: '' };
      clearAction(authId);
    } else {
      noteAction(authId, r.body);
      res = { ok: false, status: r.status, ms, reply: '', error: errorText(r.status, r.body) };
    }
  } catch (e) {
    const m = (e as Error).message;
    res = { ok: false, status: 0, ms: now() - start, reply: '', error: m === 'timeout' ? '超时（90 秒没有回应）' : '总凭证服务连接失败' };
  } finally {
    busy.delete(callerUserId);
  }

  const result = res.ok ? 'ok' : res.status === 429 ? 'quota' : res.status && res.status < 500 ? 'client' : 'upstream';
  run(
    `INSERT INTO usage(ts, user_id, key_id, pool, auth_id, owner_id, model, requested_model, path, status, result, reason, latency_ms, stream, request_id)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,NULL)`,
    start, callerUserId, null, 'private', authId, ownerId, model, model, '/portal/model-test', res.status || 502, result,
    res.ok ? '模型测试' : ('模型测试：' + res.error).slice(0, 200), res.ms,
  );
  return res;
}
