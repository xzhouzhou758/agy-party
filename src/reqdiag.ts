// Discord 机器人请求诊断辅助：提取提问人最近请求的结构摘要与报错说明（门户永不存储客户端请求正文）
import { all } from './db.ts';
import { estimateInput } from './inputsize.ts';

const CONTENT_BUDGET = 9000;

const textOf = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.map((p: any) => (typeof p === 'string' ? p : p?.text ?? (p?.inline_data || p?.inlineData || p?.image_url || p?.source ? '[图片/文件]' : ''))).join('')
      : c && typeof c === 'object'
        ? textOf((c as any).parts ?? (c as any).text ?? '')
        : '';

const tok = (s: string) => estimateInput(s);
const trim = (s: string, head: number, tail: number) =>
  s.length <= head + tail + 20 ? s : `${s.slice(0, head)}\n…（中间省略 ${s.length - head - tail} 字）…\n${s.slice(-tail)}`;

/** 解析客户端 JSON 请求体结构与首尾消息摘要（供单元测试与诊断使用） */
export function digestBody(raw: string): string {
  let j: any;
  try {
    j = JSON.parse(raw);
  } catch {
    return `请求体不是 JSON（${raw.length} 字）`;
  }
  let system = '', msgs: { role: string; text: string }[] = [];
  if (Array.isArray(j.messages)) {
    for (const m of j.messages) {
      if (m.role === 'system' || m.role === 'developer') system += (system ? '\n' : '') + textOf(m.content);
      else msgs.push({ role: m.role, text: textOf(m.content) });
    }
    if (j.system) system = textOf(j.system) + (system ? '\n' + system : '');
  } else if (Array.isArray(j.contents)) {
    system = textOf(j.systemInstruction ?? j.system_instruction ?? '');
    msgs = j.contents.map((c: any) => ({ role: c.role === 'model' ? 'assistant' : c.role || 'user', text: textOf(c.parts) }));
  } else if (j.input !== undefined) {
    msgs = (Array.isArray(j.input) ? j.input : [{ role: 'user', content: j.input }]).map((m: any) => ({ role: m.role || 'user', text: textOf(m.content) }));
    system = textOf(j.instructions ?? '');
  }
  const params = ['model', 'stream', 'max_tokens', 'max_completion_tokens', 'max_output_tokens', 'temperature', 'top_p', 'top_k', 'frequency_penalty', 'presence_penalty', 'stop', 'reasoning_effort']
    .filter((k) => j[k] !== undefined)
    .map((k) => `${k}=${JSON.stringify(j[k])}`);
  const gc = j.generationConfig || j.generation_config;
  if (gc) params.push('generationConfig=' + JSON.stringify(gc).slice(0, 300));
  const sizes = msgs.map((m, i) => ({ i, role: m.role, t: tok(m.text) }));
  const big = [...sizes].sort((a, b) => b.t - a.t).slice(0, 3).filter((x) => x.t > 2000);
  const lines = [
    `参数：${params.join('，') || '（无）'}`,
    `总输入约 ${estimateInput(j)} Token；系统提示词约 ${tok(system)} Token；${msgs.length} 条消息`,
    `最后一条是 ${msgs.at(-1)?.role || '无'}${msgs.at(-1)?.role === 'assistant' ? '（= 预填充，Gemini 不支持）' : ''}`,
    `最后 8 条的角色：${msgs.slice(-8).map((m) => m.role).join(' → ')}`,
  ];
  if (big.length) lines.push(`最大的消息：${big.map((x) => `第 ${x.i + 1} 条（${x.role}）约 ${x.t} Token`).join('；')}`);
  let budget = CONTENT_BUDGET;
  const parts: string[] = [];
  if (system) {
    const s = trim(system, 1500, 300);
    parts.push(`【系统提示词】\n${s}`);
    budget -= s.length;
  }
  const tail: string[] = [];
  for (let i = msgs.length - 1; i >= 0 && budget > 300 && tail.length < 6; i--) {
    const s = trim(msgs[i].text, 1000, 300);
    tail.unshift(`【第 ${i + 1} 条 · ${msgs[i].role}】\n${s}`);
    budget -= s.length;
  }
  return lines.join('\n') + '\n\n' + parts.concat(tail).join('\n\n');
}

/** 读取提问人最近第 which 条请求的流量审计摘要 */
export async function inspectRequest(userId: number, which = 0, failedOnly = true): Promise<string> {
  const rows = all(
    `SELECT id, ts, pool, model, requested_model, upstream_model, status, result, reason, latency_ms, ttfb_ms, in_tok, out_tok, in_est, stream
     FROM usage WHERE user_id = ? AND path NOT IN ('/discord/chat', '/portal/model-test')
     ${failedOnly ? "AND result != 'ok' AND status != 499" : ''} ORDER BY ts DESC LIMIT 5`,
    userId,
  );
  const r = rows[Math.max(0, Math.min(rows.length - 1, Math.floor(which) || 0))];
  if (!r) return failedOnly ? '他最近没有失败的请求' : '他最近没有请求';
  const when = new Date(r.ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const poolName = r.pool === 'aistudio2' ? 'AI Studio' : r.pool === 'vertex' ? 'Vertex AI' : r.pool === 'external' ? '嫖一点' : '小锅饭';
  const head = `${when} ${poolName} ${r.requested_model || r.model}${r.upstream_model && r.upstream_model !== r.model ? `（实际模型 ${r.upstream_model}）` : ''} → ${r.result} HTTP ${r.status}${r.reason ? `（${r.reason}）` : ''}`;
  const metrics = [
    `方式：${r.stream ? '流式 SSE' : '非流式'}`,
    `耗时：${Math.round(Number(r.latency_ms || 0) / 100) / 10} 秒`,
    r.ttfb_ms != null ? `首字：${Math.round(Number(r.ttfb_ms) / 100) / 10} 秒` : '',
    r.in_tok ? `输入 Token：${r.in_tok}` : r.in_est ? `预估输入 Token：${r.in_est}` : '',
    r.out_tok ? `输出 Token：${r.out_tok}` : '',
  ].filter(Boolean).join('；');
  return `${head}\n${metrics}\n（隐私保护开启：门户与个人凭证槽位不落盘保存聊天原文，请结合上方 HTTP 状态码、报错原因与预估输入 Token 排查）`;
}
