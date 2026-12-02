// 响应流 Token 用量嗅探器（同时支持 OpenAI / Anthropic / Gemini 流式 SSE 与非流式 JSON）
import type { IncomingMessage } from 'node:http';

export type Tok = { in: number; out: number; think: number; cache: number; cacheWrite: number; total?: number };

export function usageSniffer() {
  const t: Tok = { in: 0, out: 0, think: 0, cache: 0, cacheWrite: 0, total: 0 };
  let rest = '', whole = '', wholeOK = true;
  const max = (k: keyof Tok, v: unknown) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > (t[k] || 0)) t[k] = n;
  };
  const take = (j: any) => {
    if (!j || typeof j !== 'object') return;
    if (Array.isArray(j)) return j.forEach(take);
    const a = j.message?.usage || (j.type === 'message_delta' || j.type === 'message' ? j.usage : null);
    if (a) {
      // Anthropic 格式：input_tokens 不含缓存读写，需累加计入总输入
      const cr = Number(a.cache_read_input_tokens || 0), cw = Number(a.cache_creation_input_tokens || 0);
      if (a.input_tokens != null) max('in', Number(a.input_tokens) + cr + cw);
      max('cache', cr);
      max('cacheWrite', cw);
      max('out', a.output_tokens);
    } else if (j.usage || (j.type === 'response.completed' && j.response?.usage)) {
      // OpenAI Chat Completions / Responses 格式
      const u = j.usage || j.response.usage;
      max('in', u.prompt_tokens ?? u.input_tokens);
      max('out', u.completion_tokens ?? u.output_tokens);
      max('cache', u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens);
      max('think', u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens);
      max('total', u.total_tokens);
    }
    // Gemini v1beta 格式
    const g = j.usageMetadata || j.response?.usageMetadata;
    if (g) {
      max('in', g.promptTokenCount);
      max('out', g.candidatesTokenCount);
      max('think', g.thoughtsTokenCount);
      max('cache', g.cachedContentTokenCount);
      max('total', g.totalTokenCount);
    }
  };
  const line = (l: string) => {
    const m = /^data:\s?(.*)$/.exec(l.trim());
    if (!m || m[1] === '[DONE]' || !m[1].includes('sage')) return;
    try { take(JSON.parse(m[1])); } catch {}
  };
  return {
    feed(c: Buffer) {
      const s = c.toString('utf8');
      if (wholeOK) {
        if (/^\s*(data:|event:|:\s*keep-alive|:\s*ping)/m.test(s)) {
          wholeOK = false;
          whole = '';
        } else {
          whole += s;
          if (whole.length > 4 << 20) {
            wholeOK = false;
            whole = '';
          }
        }
      }
      const parts = (rest + s).split('\n');
      rest = parts.pop() || '';
      if (rest.length > 1 << 20) rest = '';
      for (const p of parts) line(p);
    },
    done(): Tok {
      if (rest) line(rest);
      if (wholeOK && whole && !/^\s*(data:|event:)/m.test(whole)) {
        try { take(JSON.parse(whole)); } catch {}
      }
      return t;
    },
  };
}

export type { IncomingMessage };
