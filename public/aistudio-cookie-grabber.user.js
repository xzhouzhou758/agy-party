// ==UserScript==
// @name         AGY Party AI Studio Cookie 助手
// @namespace    agy-party-aistudio
// @version      2.0.0
// @description  在 Google AI Studio 页面一键抓取完整登录 Cookie（含 HttpOnly）并复制为标准 Cookie-Editor JSON，可直接粘贴导入 AGY Party
// @match        https://aistudio.google.com/*
// @match        https://accounts.google.com/*
// @connect      alkalimakersuite-pa.clients6.google.com
// @connect      accounts.google.com
// @grant        GM_cookie
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const PORTAL_URL = '__AGY_PORTAL_URL__';
  const AISTUDIO_ORIGIN = 'https://aistudio.google.com';
  const BENEFIT_TIER_URL =
    'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/GetAiStudioBenefitTier';
  const DEFAULT_AISTUDIO_KEY = ['AIzaSyB5A', 'baa22215c26f', 'B878F596c003', 'b06f2c'].join('');

  const ACCOUNT_HOST_ONLY = new Set([
    'LSID',
    '__Host-1PLSID',
    '__Host-3PLSID',
    '__Host-GAPS',
    'ACCOUNT_CHOOSER',
  ]);

  // 仅保留认证与会话核心 Cookie，过滤广告/分析追踪 Cookie
  const CORE_COOKIES = new Set([
    'SID',
    'HSID',
    'SSID',
    'APISID',
    'SAPISID',
    'OSID',
    '__Secure-OSID',
    '__Secure-BUCKET',
    '__Secure-1PSID',
    '__Secure-3PSID',
    '__Secure-1PAPISID',
    '__Secure-3PAPISID',
    '__Secure-1PSIDTS',
    '__Secure-3PSIDTS',
    'SIDCC',
    '__Secure-1PSIDCC',
    '__Secure-3PSIDCC',
    'NID',
    'LSID',
    '__Host-1PLSID',
    '__Host-3PLSID',
    '__Host-GAPS',
    'ACCOUNT_CHOOSER',
    'SMSV',
    'LSOLH',
    'OTZ',
  ]);

  const capturedMeta = { authUser: null, g1Tier: null };

  // 监听页面自身发出的请求头与权益探测接口，精准识别多账号 /u/N/ 序号与等级
  try {
    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const origOpen = win.XMLHttpRequest.prototype.open;
    const origSetHeader = win.XMLHttpRequest.prototype.setRequestHeader;
    win.XMLHttpRequest.prototype.open = function (_method, url) {
      try {
        if (String(url || '').includes('GetAiStudioBenefitTier')) {
          this.addEventListener('load', function () {
            try {
              const data = JSON.parse(this.responseText);
              const code = Array.isArray(data) ? data[0] : 0;
              if (code === 1) capturedMeta.g1Tier = 'PRO';
              else if (code === 2) capturedMeta.g1Tier = 'ULTRA';
              else if (code === 3) capturedMeta.g1Tier = 'FREE';
            } catch {}
          });
        }
      } catch {}
      return origOpen.apply(this, arguments);
    };
    win.XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      try {
        const lower = String(name || '').toLowerCase();
        if (lower === 'x-goog-authuser' && value !== undefined) {
          const n = Number(value);
          if (Number.isInteger(n) && n >= 0) capturedMeta.authUser = n;
        } else if (lower === 'x-aistudio-g1-tier' && value) {
          capturedMeta.g1Tier = String(value);
        }
      } catch {}
      return origSetHeader.apply(this, arguments);
    };
  } catch {}

  function detectMetaFromPage() {
    let authUser = capturedMeta.authUser;
    if (authUser === null || Number.isNaN(authUser)) {
      const m =
        location.pathname.match(/\/u\/(\d+)(?:\/|$)/) ||
        location.search.match(/[?&]authuser=(\d+)/i);
      authUser = m ? Number(m[1]) : 0;
    }
    let tier = capturedMeta.g1Tier;
    if (!tier && location.hostname === 'aistudio.google.com') {
      try {
        const text = document.body ? document.body.innerText : '';
        if (/\bULTRA\b/i.test(text)) tier = 'ULTRA';
        else if (/\bPRO\b/i.test(text)) tier = 'PRO';
      } catch {}
    }
    return { authUser, g1Tier: tier || null };
  }

  async function sha1Hex(str) {
    const buf = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-1', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async function buildAuthHeader(cookieMap) {
    const sapisid =
      cookieMap.get('SAPISID') || cookieMap.get('__Secure-3PAPISID') || cookieMap.get('APISID');
    if (!sapisid) return '';
    const ts = Math.floor(Date.now() / 1000);
    const parts = [`SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${AISTUDIO_ORIGIN}`)}`];
    const p1 = cookieMap.get('__Secure-1PAPISID');
    if (p1) parts.push(`SAPISID1PHASH ${ts}_${await sha1Hex(`${ts} ${p1} ${AISTUDIO_ORIGIN}`)}`);
    const p3 = cookieMap.get('__Secure-3PAPISID');
    if (p3 && p3 !== sapisid) {
      parts.push(`SAPISID3PHASH ${ts}_${await sha1Hex(`${ts} ${p3} ${AISTUDIO_ORIGIN}`)}`);
    }
    return parts.join(' ');
  }

  function probeBenefitTier(cookieMap, authUser) {
    return new Promise(async (resolve) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        return resolve({ ok: false, status: 0, g1Tier: null });
      }
      try {
        const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        const apiKey =
          (win && win.WIZ_global_data && win.WIZ_global_data.PeqOQb) || DEFAULT_AISTUDIO_KEY;
        const authHeader = await buildAuthHeader(cookieMap);
        const rpcCookies = Array.from(cookieMap.entries())
          .filter(([k]) => !ACCOUNT_HOST_ONLY.has(k))
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');

        GM_xmlhttpRequest({
          method: 'POST',
          url: BENEFIT_TIER_URL,
          timeout: 4500,
          headers: {
            'Content-Type': 'application/json+protobuf',
            'X-User-Agent': 'grpc-web-javascript/0.1',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-AuthUser': String(authUser ?? 0),
            Authorization: authHeader,
            Cookie: rpcCookies,
            Origin: AISTUDIO_ORIGIN,
            Referer: `${AISTUDIO_ORIGIN}/`,
          },
          data: '[]',
          onload: (res) => {
            if (res.status === 200) {
              try {
                const arr = JSON.parse(res.responseText);
                const code = Array.isArray(arr) ? arr[0] : 0;
                const g1Tier = code === 1 ? 'PRO' : code === 2 ? 'ULTRA' : 'FREE';
                return resolve({ ok: true, status: 200, g1Tier });
              } catch {}
            }
            resolve({ ok: false, status: res.status || 0, g1Tier: null });
          },
          onerror: () => resolve({ ok: false, status: 0, g1Tier: null }),
          ontimeout: () => resolve({ ok: false, status: 0, g1Tier: null }),
        });
      } catch {
        resolve({ ok: false, status: 0, g1Tier: null });
      }
    });
  }

  function listCookies(url) {
    return new Promise((resolve) => {
      if (typeof GM_cookie === 'undefined' || typeof GM_cookie.list !== 'function') {
        return resolve({ unsupported: true, cookies: [] });
      }
      try {
        GM_cookie.list({ url }, (cookies, err) => {
          if (err) resolve({ unsupported: false, error: String(err), cookies: [] });
          else resolve({ unsupported: false, cookies: Array.isArray(cookies) ? cookies : [] });
        });
      } catch (e) {
        resolve({ unsupported: true, error: String(e), cookies: [] });
      }
    });
  }

  function toEditorCookie(c) {
    const out = {
      domain: String(c.domain || ''),
      name: String(c.name || ''),
      value: String(c.value || ''),
      path: String(c.path || '/'),
      httpOnly: !!c.httpOnly,
      secure: !!c.secure,
    };
    if (c.sameSite) out.sameSite = String(c.sameSite);
    if (Number.isFinite(Number(c.expirationDate)) && Number(c.expirationDate) > 0) {
      out.expirationDate = Number(c.expirationDate);
    }
    return out;
  }

  function copyText(text) {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text');
      return true;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      return true;
    }
    return false;
  }

  async function grabAndCopy() {
    const urls = [
      'https://aistudio.google.com/',
      'https://accounts.google.com/',
      'https://console.cloud.google.com/',
    ];
    const results = await Promise.all(urls.map(listCookies));
    if (results.every((r) => r.unsupported)) {
      return {
        ok: false,
        reason: 'unsupported',
        message: '当前油猴版本不支持 GM_cookie，请改用 Tampermonkey Beta 或 Cookie-Editor 扩展',
      };
    }

    const dedup = new Map();
    const valueMap = new Map();
    for (const r of results) {
      for (const c of r.cookies) {
        if (!c || !c.name || !c.value) continue;
        if (!CORE_COOKIES.has(c.name) && !String(c.domain || '').includes('aistudio')) continue;
        const key = `${c.domain}|${c.path || '/'}|${c.name}`;
        dedup.set(key, toEditorCookie(c));
        valueMap.set(c.name, String(c.value));
      }
    }

    const items = Array.from(dedup.values());
    const httpOnlyCount = items.filter((c) => c.httpOnly).length;
    const hasSid = valueMap.has('SAPISID') && (valueMap.has('__Secure-1PSID') || valueMap.has('SID'));
    if (!items.length || httpOnlyCount === 0 || !hasSid) {
      return {
        ok: false,
        reason: httpOnlyCount === 0 ? 'no_httponly' : 'not_logged_in',
        cookieCount: items.length,
        httpOnlyCount,
        message:
          httpOnlyCount === 0
            ? '未读到 HttpOnly Cookie：请确认使用 Tampermonkey Beta 并开启全部 Cookie 访问权限，或改用 Cookie-Editor'
            : '未检测到有效 Google 登录态，请先登录 AI Studio 页面后再抓取',
      };
    }

    const meta = detectMetaFromPage();
    let authUser = meta.authUser;
    let g1Tier = meta.g1Tier;
    const probe = await probeBenefitTier(valueMap, authUser);
    if (probe.ok) {
      g1Tier = probe.g1Tier || g1Tier;
    } else if (probe.status === 401 && authUser !== 0) {
      const p0 = await probeBenefitTier(valueMap, 0);
      if (p0.ok) {
        authUser = 0;
        g1Tier = p0.g1Tier || g1Tier;
      }
    }

    // 单号默认输出标准 Cookie-Editor JSON 数组；多账号 (/u/N/) 额外携带 authUser
    const payload =
      authUser > 0 ? { cookies: items, authUser, g1Tier: g1Tier || undefined } : items;
    const jsonText = JSON.stringify(payload);
    copyText(jsonText);

    return {
      ok: true,
      cookieCount: items.length,
      httpOnlyCount,
      authUser,
      g1Tier: g1Tier || 'FREE',
    };
  }

  try {
    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    win.__agyGrabCookies = grabAndCopy;
  } catch {}

  try {
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('📋 复制 AI Studio Cookie JSON', () => {
        void grabAndCopy();
      });
    }
  } catch {}

  function ensureWidget() {
    if (!location.hostname.endsWith('google.com')) return;
    if (location.hostname === 'accounts.google.com') return;
    const root = document.body || document.documentElement;
    if (!root || document.getElementById('agy-ais-grab-box')) return;

    const box = document.createElement('div');
    box.id = 'agy-ais-grab-box';
    box.style.cssText = [
      'position:fixed',
      'right:18px',
      'bottom:18px',
      'z-index:2147483647',
      'display:flex',
      'gap:6px',
      'align-items:center',
      'padding:5px',
      'border-radius:999px',
      'background:rgba(15,23,42,.82)',
      'backdrop-filter:blur(14px)',
      '-webkit-backdrop-filter:blur(14px)',
      'border:1px solid rgba(255,255,255,.16)',
      'box-shadow:0 8px 28px rgba(0,0,0,.35)',
      'font-family:system-ui,-apple-system,sans-serif',
    ].join(';');

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.textContent = '📋 一键复制 Cookie';
    btnCopy.style.cssText = [
      'padding:7px 14px',
      'border-radius:999px',
      'border:0',
      'background:#2563eb',
      'color:#fff',
      'font-size:12.5px',
      'font-weight:600',
      'cursor:pointer',
      'white-space:nowrap',
    ].join(';');

    btnCopy.onclick = async () => {
      btnCopy.disabled = true;
      btnCopy.textContent = '⏳ 正在读取 Cookie…';
      try {
        const res = await grabAndCopy();
        if (res.ok) {
          btnCopy.style.background = '#16a34a';
          btnCopy.textContent = `✅ 已复制 ${res.cookieCount} 项 (${res.g1Tier} · u=${res.authUser})`;
        } else {
          btnCopy.style.background = '#dc2626';
          btnCopy.textContent = `⚠️ ${res.reason === 'unsupported' ? '需 Tampermonkey Beta' : res.reason === 'no_httponly' ? '缺 HttpOnly 权限' : '未登录或无效'}`;
          btnCopy.title = res.message || '';
          alert(res.message || '抓取失败');
        }
      } finally {
        btnCopy.disabled = false;
      }
    };

    box.appendChild(btnCopy);

    if (/^https?:\/\//i.test(PORTAL_URL)) {
      const btnGo = document.createElement('a');
      btnGo.href = PORTAL_URL;
      btnGo.target = '_blank';
      btnGo.rel = 'noopener noreferrer';
      btnGo.textContent = '↗ 回小锅饭粘贴';
      btnGo.style.cssText = [
        'padding:7px 12px',
        'border-radius:999px',
        'background:rgba(255,255,255,.12)',
        'color:#f8fafc',
        'font-size:12.5px',
        'font-weight:500',
        'text-decoration:none',
        'white-space:nowrap',
      ].join(';');
      box.appendChild(btnGo);
    }

    root.appendChild(box);
  }

  setInterval(ensureWidget, 1200);
})();
