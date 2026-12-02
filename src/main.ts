// 门户 HTTP 服务主入口：挂载推理网关、JSON API、共享浏览器、Discord 交互与 AGM 子进程生命周期管理
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, validateConfig } from './config.ts';
import './db.ts';
import { sendError, HttpError } from './util.ts';
import { handleAPI } from './api.ts';
import { handleGateway } from './gateway.ts';
import { handleBrowser, handleBrowserUpgrade, startBrowser } from './browser.ts';
import { handleAutologinView, handleAutologinViewUpgrade } from './autologin.ts';
import { discordLogin, discordCallback, startRoleRecheck, pruneSessions } from './auth.ts';
import { pruneUsage } from './usage.ts';
import { initSetup, setupDone } from './site.ts';
import { handleInteraction, startBot } from './bot.ts';
import { startBotChat } from './botchat.ts';
import { startRestartLog, recordStop } from './restarts.ts';
import { startAIStudio2Recheck } from './aistudio2.ts';
import { syncUserNodesToMihomo } from './exit.ts';
import { startFun } from './fun.ts';
import { startStockWatch } from './stock.ts';
import { sfInit } from './sf.ts';
import { startQuotaRefresher } from './quota.ts';
import { startAppealProber } from './appealprobe.ts';
import { startAutoSleep } from './autosleep.ts';
import { startAutoDisable } from './autodisable.ts';

const errs = validateConfig();
if (errs.length) {
  for (const e of errs) console.error('[config]', e);
  process.exit(1);
}

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const SEC = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

// 启动时缓存前端静态文件并注入文件哈希版本号防浏览器旧缓存
const files = new Map<string, Buffer>();
for (const f of [
  'index.html', 'app.js', 'filter.js', 'app.css', 'themes.css', 'setup.html', 'setup.js', 'theme.js',
  'games.js', 'games.css', 'aistudio-cookie-grabber.user.js', 'icons/gemini.svg', 'icons/claude.svg', 'icons/openai.svg', 'icons/openai-dark.svg',
  'favicon.png', 'apple-touch-icon.png', 'logo.jpg', 'eva-omedeto.gif', 'fonts/manrope-brand.woff2', 'fonts/maple-cn.ttf',
]) {
  const p = join(PUBLIC, f);
  if (existsSync(p)) files.set(f, readFileSync(p));
}
{
  const grabber = files.get('aistudio-cookie-grabber.user.js');
  if (grabber) {
    const target = config.publicURL ? config.publicURL + '/#aistudio2' : '';
    files.set('aistudio-cookie-grabber.user.js', Buffer.from(grabber.toString().replace(/__AGY_PORTAL_URL__/g, target)));
  }
}
{
  const v = (f: string) => createHash('sha256').update(files.get(f) || '').digest('hex').slice(0, 10);
  for (const page of ['index.html', 'setup.html']) {
    const html = files.get(page);
    if (html) {
      files.set(
        page,
        Buffer.from(
          html.toString().replace(
            /(src|href)="(app\.js|filter\.js|app\.css|themes\.css|theme\.js|setup\.js|games\.js|games\.css)"/g,
            (_m, k, f) => `${k}="${f}?v=${v(f)}"`,
          ),
        ),
      );
    }
  }
}

function sendStatic(res: http.ServerResponse, name: string) {
  const b = files.get(name);
  if (!b) throw new HttpError(404, 'not_found');
  const ext = name.slice(name.lastIndexOf('.'));
  res.writeHead(200, {
    ...SEC,
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Content-Length': b.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  res.end(b);
}

const server = http.createServer(async (req, res) => {
  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://local');
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (config.basePath) {
    if (url.pathname === config.basePath) {
      res.writeHead(301, { Location: config.basePath + '/' + url.search }).end();
      return;
    }
    if (url.pathname.startsWith(config.basePath + '/')) url.pathname = url.pathname.slice(config.basePath.length);
  }
  const p = url.pathname;
  try {
    if (p.startsWith('/v1/') || p === '/v1' || p.startsWith('/v1beta/')) return await handleGateway(req, res, url);
    if (p.startsWith('/api/')) return await handleAPI(req, res, url);
    if (p === '/browser' || p.startsWith('/browser/')) return await handleBrowser(req, res, url);
    if (p.startsWith('/autologin-view/')) return await handleAutologinView(req, res, url);
    if (p === '/auth/discord/login') return discordLogin(req, res);
    if (p === '/auth/discord/callback') return await discordCallback(req, res, url);
    if (p === '/discord/interactions') return await handleInteraction(req, res);
    if (p === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
    if (p === '/setup') {
      if (setupDone()) throw new HttpError(404, 'not_found');
      return sendStatic(res, 'setup.html');
    }
    if (
      p === '/app.js' || p === '/filter.js' || p === '/app.css' || p === '/themes.css' ||
      p === '/games.js' || p === '/games.css' || p === '/aistudio-cookie-grabber.user.js' ||
      p === '/fonts/manrope-brand.woff2' || p === '/fonts/maple-cn.ttf' || p === '/setup.js' || p === '/theme.js' ||
      (p.startsWith('/icons/') && files.has(p.slice(1))) ||
      p === '/favicon.png' || p === '/apple-touch-icon.png' || p === '/logo.jpg' || p === '/eva-omedeto.gif'
    ) {
      return sendStatic(res, p.slice(1));
    }
    if (p === '/' || p === '/index.html') return sendStatic(res, 'index.html');
    throw new HttpError(404, 'not_found');
  } catch (e) {
    if (res.headersSent) return res.destroy();
    sendError(res, e);
  }
});

server.on('upgrade', (req, socket, head) => {
  const p = String(req.url || '');
  const alPrefix = config.basePath + '/autologin-view/';
  if (p.startsWith(alPrefix) || p.startsWith('/autologin-view/')) {
    return handleAutologinViewUpgrade(req, socket, head);
  }
  return handleBrowserUpgrade(req, socket, head);
});
server.headersTimeout = 60000;
server.requestTimeout = 0; // 流式与 20 分钟长工具调用禁止在 HTTP Server 层硬超时截断
server.keepAliveTimeout = 65000;

server.listen(config.port, config.host, () => {
  console.log(`[portal] 监听于 ${config.host}:${config.port}${config.devLogin ? '（DEV_LOGIN 已启用）' : ''}`);
  initSetup();
  sfInit();
  if (process.env.DISABLE_DISCORD !== '1') {
    startRoleRecheck();
    startBot();
    startBotChat();
    startStockWatch();
  }
  startQuotaRefresher();
  startAppealProber();
  startAutoSleep();
  startAutoDisable();
  startAIStudio2Recheck();
  syncUserNodesToMihomo();
  startRestartLog();
  startBrowser();
  startFun();
  setInterval(() => {
    try { pruneSessions(); pruneUsage(); } catch (e) { console.error('[prune]', e); }
  }, 3600000).unref();
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    recordStop();
    server.close();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
