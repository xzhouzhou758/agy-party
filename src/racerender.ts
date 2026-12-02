// 赛狗满幅海报与实况动图 GIF 渲染桥：托管全局唯一 1 个常驻 Python Pillow 子进程（stdio JSON-RPC），
// 附带最近 6 场比赛实况 GIF 的 LRU 内存缓存；无 Python/Pillow 或超时时自动返回 null，由调用方优雅降级回文字版。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.ts';

export type RenderKind = 'lobby' | 'start' | 'gif' | 'done';
export type MediaFile = { name: string; mime: string; data: Buffer };

type Pending = {
  id: number;
  timer: NodeJS.Timeout;
  resolve: (res: any) => void;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'race_render.py');
const GIF_CACHE_MAX = 6;
const GIF_CACHE_TTL = 15 * 60e3;

const gifCache = new Map<number, { file: MediaFile; at: number }>();

let child: ChildProcessWithoutNullStreams | null = null;
let buf = '';
let reqSeq = 0;
let queue: Promise<void> = Promise.resolve();
let activeReq: Pending | null = null;
let disabledUntil = 0;

function isEnabled(): boolean {
  if (process.env.FORCE_RACE_RENDER === '1') return existsSync(SCRIPT);
  if (process.env.DISABLE_DISCORD === '1') return false;
  if (Date.now() < disabledUntil) return false;
  return existsSync(SCRIPT);
}

function cleanupChild(markCooldown = false) {
  const p = activeReq;
  activeReq = null;
  if (p) {
    clearTimeout(p.timer);
    p.resolve(null);
  }
  const c = child;
  child = null;
  buf = '';
  if (c) {
    try { c.kill('SIGKILL'); } catch { /* ignore */ }
  }
  if (markCooldown) disabledUntil = Date.now() + 15e3;
}

function ensureWorker(): ChildProcessWithoutNullStreams | null {
  if (child && !child.killed && child.exitCode === null) return child;
  const py = process.env.RACE_RENDER_PYTHON || 'python3';
  try {
    const proc = spawn(py, [SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', DATA_DIR: config.dataDir },
    });
    child = proc;
    buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const cur = activeReq;
        if (!cur) continue;
        try {
          const j: any = JSON.parse(line);
          if (j.id != null && j.id !== cur.id) continue;
          activeReq = null;
          clearTimeout(cur.timer);
          cur.resolve(j);
        } catch (e) {
          console.error('[race-render] parse error:', (e as Error).message);
          activeReq = null;
          clearTimeout(cur.timer);
          cur.resolve(null);
        }
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d: string) => {
      const s = d.trim();
      if (s) console.error('[race-render]', s.slice(0, 300));
    });
    proc.once('error', (err) => {
      console.error('[race-render] spawn failed:', err.message);
      if (child === proc) cleanupChild(true);
    });
    proc.once('exit', (code, sig) => {
      if (child === proc) {
        if (code && code !== 0) console.error(`[race-render] worker exited code=${code} sig=${sig}`);
        cleanupChild(code !== 0);
      }
    });
    return proc;
  } catch (e) {
    console.error('[race-render] init failed:', (e as Error).message);
    disabledUntil = Date.now() + 30e3;
    return null;
  }
}

export function getCachedGif(raceId: number): MediaFile | null {
  const hit = gifCache.get(raceId);
  if (!hit) return null;
  if (Date.now() - hit.at > GIF_CACHE_TTL) {
    gifCache.delete(raceId);
    return null;
  }
  return hit.file;
}

function putCachedGif(raceId: number, file: MediaFile) {
  if (!raceId) return;
  gifCache.delete(raceId);
  gifCache.set(raceId, { file, at: Date.now() });
  while (gifCache.size > GIF_CACHE_MAX) {
    const oldest = gifCache.keys().next().value;
    if (oldest != null) gifCache.delete(oldest);
    else break;
  }
}

/** 向常驻 Python worker 串行派发一次 RPC 请求。 */
function dispatchWorker(payload: Record<string, unknown>, limit: number, beforeRun?: () => any): Promise<any> {
  let finishTask!: (res: any) => void;
  const out = new Promise<any>((r) => { finishTask = r; });
  queue = queue.then(async () => {
    if (beforeRun) {
      const early = beforeRun();
      if (early !== undefined) { finishTask(early); return; }
    }
    const w = ensureWorker();
    if (!w) { finishTask(null); return; }
    const id = ++reqSeq;
    const res = await new Promise<any>((resolve) => {
      const timer = setTimeout(() => {
        console.error(`[race-render] timeout kind=${String(payload.kind || '')} after ${limit}ms`);
        cleanupChild(false);
        resolve(null);
      }, limit);
      activeReq = { id, timer, resolve };
      try {
        w.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
      } catch (e) {
        console.error('[race-render] write failed:', (e as Error).message);
        cleanupChild(true);
        resolve(null);
      }
    });
    finishTask(res);
  }).catch(() => finishTask(null));
  return out;
}

/** 使用 Pillow 安全解码并居中裁剪为 128×128 圆形徽章 PNG 写入 outPath。 */
export async function processPetAvatar(rawBytes: Buffer, outPath: string, timeoutMs = 5000): Promise<{ ok: boolean; error?: string }> {
  if (!existsSync(SCRIPT)) return { ok: false, error: '图片处理器不可用' };
  const j = await dispatchWorker({ kind: 'avatar', data_b64: rawBytes.toString('base64'), out_path: outPath }, timeoutMs);
  if (j && j.ok) return { ok: true };
  return { ok: false, error: String(j?.error || '图片格式不支持或处理超时') };
}

/** 渲染一张赛狗满幅海报或整场实况 GIF；任何环境缺失/超时均安全返回 null。 */
export function renderRaceMedia(kind: RenderKind, view: any, timeoutMs?: number): Promise<MediaFile | null> {
  if (!isEnabled()) return Promise.resolve(null);
  const raceId = Number(view?.id || 0);
  if (kind === 'gif' && raceId > 0) {
    const hit = getCachedGif(raceId);
    if (hit) return Promise.resolve(hit);
  }
  const limit = timeoutMs ?? (kind === 'gif' ? 16000 : 2400);

  return dispatchWorker(
    { kind, view },
    limit,
    kind === 'gif' && raceId > 0 ? () => { const h = getCachedGif(raceId); return h ? { __cached: h } : undefined; } : undefined,
  ).then((j) => {
    if (j?.__cached) return j.__cached as MediaFile;
    if (j && j.ok && typeof j.b64 === 'string' && j.b64.length > 0) {
      const file: MediaFile = {
        name: String(j.filename || 'race.jpg'),
        mime: String(j.mime || 'image/jpeg'),
        data: Buffer.from(j.b64, 'base64'),
      };
      if (kind === 'gif' && raceId > 0) putCachedGif(raceId, file);
      return file;
    }
    if (j?.error) console.error('[race-render] worker error:', j.error);
    return null;
  });
}

/** 优雅关闭常驻渲染进程（供应用退出或单元测试清理使用）。 */
export function shutdownRaceRenderer(): void {
  const c = child;
  cleanupChild(false);
  if (c) {
    try { c.stdin.end(); } catch { /* ignore */ }
  }
}

process.once('exit', () => shutdownRaceRenderer());
