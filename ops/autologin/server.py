#!/usr/bin/env python3
"""agy-autologin: 隔离 Camoufox 自动登录 Google & 提取 AI Studio Cookie 服务（支持人机验证弹窗人工接管）。

常规账号全程运行在隐藏的 Xvfb 虚拟屏幕内无感全自动完成；
一旦触发人机验证码（reCAPTCHA）、短信验证或邮箱收码等人工交互步骤，保持现场并按需拉起该槽位的 x11vnc + websockify/noVNC，
通过门户同源鉴权代理给发起用户本人点击操作，用户过完验证后后台自动接力完成剩余步骤并提取 Cookie。

安全红线：账号密码、2FA 密钥、辅助邮箱和 Cookie 仅存于单次任务内存中，任务结束即彻底销毁，绝不落盘、不打日志。
"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse

import pyotp

try:
    from camoufox.async_api import AsyncCamoufox
except ImportError:
    AsyncCamoufox = None

HOST = os.environ.get("AUTOLOGIN_HOST", "127.0.0.1")
PORT = int(os.environ.get("AUTOLOGIN_PORT", "8335"))
TOKEN = os.environ.get("AUTOLOGIN_TOKEN", "")
MAX_WORKERS = max(1, min(2, int(os.environ.get("MAX_WORKERS", "2"))))
JOB_TTL_SEC = 300
HUMAN_WAIT_SEC = 210
VERIFY_WAIT_SEC = 300

AISTUDIO_HOME = "https://aistudio.google.com/prompts/new_chat?temporary=true"
AISTUDIO_VERIFY_URL = "https://aistudio.google.com/verify-account"
GOOGLE_LOGIN_URL = (
    "https://accounts.google.com/ServiceLogin?hl=en&continue="
    + urllib.parse.quote("https://aistudio.google.com/", safe="")
)
GOOGLE_APPEAL_LOGIN_URL = (
    "https://accounts.google.com/ServiceLogin?hl=en&continue="
    + urllib.parse.quote("https://myaccount.google.com/", safe="")
)


def is_login_host(url: str) -> bool:
    try:
        h = (urllib.parse.urlsplit(url or "").hostname or "").lower()
        return h == "accounts.google.com" or h.endswith(".accounts.google.com")
    except Exception:
        return False


def is_interstitial_host(url: str) -> bool:
    try:
        h = (urllib.parse.urlsplit(url or "").hostname or "").lower()
        return h == "gds.google.com" or h.endswith(".gds.google.com")
    except Exception:
        return False

JOBS = {}
JOBS_LOCK = threading.Lock()
SLOTS = threading.Semaphore(MAX_WORKERS)
SLOT_BUSY = [False] * MAX_WORKERS
SLOT_LOCK = threading.Lock()
EXECUTOR = ThreadPoolExecutor(max_workers=MAX_WORKERS)

HAS_DISPLAY_STACK = all(shutil.which(cmd) for cmd in ("Xvfb", "x11vnc", "websockify"))


def log(*args):
    """仅打印脱敏后的状态事件，严禁输出邮箱密码、密钥或 Cookie。"""
    print("[autologin]", *args, flush=True)


def mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, dom = email.split("@", 1)
    head = local[:2] if len(local) > 2 else local[:1]
    return f"{head}***@{dom}"


def acquire_slot() -> int:
    SLOTS.acquire()
    with SLOT_LOCK:
        for i in range(MAX_WORKERS):
            if not SLOT_BUSY[i]:
                SLOT_BUSY[i] = True
                return i
    return 0


def release_slot(slot: int):
    with SLOT_LOCK:
        if 0 <= slot < MAX_WORKERS:
            SLOT_BUSY[slot] = False
    SLOTS.release()


def parse_proxy(proxy_url: str):
    if not proxy_url:
        return None
    u = urllib.parse.urlsplit(proxy_url.strip())
    if u.scheme not in ("socks5", "socks5h", "http", "https") or not u.hostname or not u.port:
        raise ValueError("不支持的代理协议或地址")
    server = f"{u.scheme}://{u.hostname}:{u.port}"
    out = {"server": server}
    if u.username:
        out["username"] = urllib.parse.unquote(u.username)
    if u.password:
        out["password"] = urllib.parse.unquote(u.password)
    return out


def compute_totp(secret: str) -> str:
    clean = re.sub(r"[\s-]+", "", secret or "").upper()
    if clean.lower().startswith("otpauth://"):
        parsed = urllib.parse.urlsplit(clean)
        qs = urllib.parse.parse_qs(parsed.query)
        clean = (qs.get("secret") or [""])[0].strip().upper()
    totp = pyotp.TOTP(clean)
    rem = 30 - (time.time() % 30)
    if rem < 3.2:
        time.sleep(rem + 0.3)
    return totp.now()


class LoginFlowError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def update_job(job_id: str, **fields):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return
        job.update(fields)


def get_job_flag(job_id: str, key: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        return job.get(key) if job else None


def prune_jobs():
    cutoff = time.time() - JOB_TTL_SEC
    with JOBS_LOCK:
        stale = [jid for jid, j in JOBS.items() if j.get("finishedAt") and j["finishedAt"] < cutoff]
        for jid in stale:
            JOBS.pop(jid, None)


def to_editor_cookies(raw_cookies):
    out = []
    for c in raw_cookies or []:
        dom = str(c.get("domain") or "")
        if "google.com" not in dom:
            continue
        item = {
            "domain": dom,
            "name": str(c.get("name") or ""),
            "value": str(c.get("value") or ""),
            "path": str(c.get("path") or "/"),
            "httpOnly": bool(c.get("httpOnly")),
            "secure": bool(c.get("secure")),
        }
        if c.get("sameSite"):
            item["sameSite"] = str(c.get("sameSite")).lower()
        exp = c.get("expires")
        if isinstance(exp, (int, float)) and exp > 0:
            item["expirationDate"] = exp
        if item["name"] and item["value"]:
            out.append(item)
    return out


class VirtualDisplaySession:
    """为单槽浏览器任务管理 Xvfb 虚拟屏、按需拉起 x11vnc + websockify/noVNC 供人工点验证码。"""

    def __init__(self, slot: int):
        self.slot = slot
        self.display_num = 99 + slot
        self.display = f":{self.display_num}"
        self.rfb_port = 5900 + slot
        self.ws_port = 6080 + slot
        self.xvfb = None
        self.wm = None
        self.vnc = None
        self.ws = None

    def start_xvfb(self) -> bool:
        if not HAS_DISPLAY_STACK:
            return False
        lock_file = f"/tmp/.X{self.display_num}-lock"
        sock_file = f"/tmp/.X11-unix/X{self.display_num}"
        for p in (lock_file, sock_file):
            try:
                if os.path.exists(p):
                    os.unlink(p)
            except Exception:
                pass
        self.xvfb = subprocess.Popen(
            ["Xvfb", self.display, "-screen", "0", "1280x800x24", "-nolisten", "tcp"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(25):
            if os.path.exists(sock_file):
                break
            time.sleep(0.15)
        if shutil.which("matchbox-window-manager"):
            env = dict(os.environ, DISPLAY=self.display)
            self.wm = subprocess.Popen(
                ["matchbox-window-manager", "-use_titlebar", "no"],
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        return True

    def start_vnc_bridge(self):
        if self.vnc is not None:
            return
        env = dict(os.environ, DISPLAY=self.display)
        self.vnc = subprocess.Popen(
            [
                "x11vnc", "-display", self.display, "-forever", "-shared",
                "-nopw", "-localhost", "-rfbport", str(self.rfb_port), "-quiet",
            ],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.4)
        web_dir = "/usr/share/novnc"
        cmd = ["websockify", "--heartbeat=15"]
        if os.path.isdir(web_dir):
            cmd += ["--web", web_dir]
        cmd += [f"127.0.0.1:{self.ws_port}", f"127.0.0.1:{self.rfb_port}"]
        self.ws = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.4)

    def stop_all(self):
        for proc in (self.ws, self.vnc, self.wm, self.xvfb):
            if proc is not None:
                try:
                    proc.terminate()
                    proc.wait(timeout=3)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
        self.ws = self.vnc = self.wm = self.xvfb = None


async def visible_text(page) -> str:
    try:
        return (await page.inner_text("body"))[:4000].lower()
    except Exception:
        return ""


async def click_first(page, selectors, timeout=2500) -> bool:
    click_timeout = max(1200, min(3500, int(timeout or 2500)))
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            if await loc.is_visible(timeout=timeout):
                if (await loc.get_attribute("aria-disabled")) == "true":
                    continue
                await loc.click(timeout=click_timeout)
                return True
        except Exception:
            continue
    return False


async def fill_first(page, selectors, value: str, timeout=5000) -> bool:
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            if await loc.is_visible(timeout=timeout):
                await loc.click()
                await loc.fill("")
                await loc.type(value, delay=35)
                return True
        except Exception:
            continue
    return False


async def has_visible_recaptcha(page) -> bool:
    try:
        frames = page.locator('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]')
        cnt = await frames.count()
        for i in range(cnt):
            if await frames.nth(i).is_visible():
                return True
        ca = page.locator('input[name="ca"], img[src*="Captcha"], #captchaimg')
        cnt2 = await ca.count()
        for i in range(cnt2):
            if await ca.nth(i).is_visible():
                return True
    except Exception:
        pass
    return False


async def wait_for_human_intervention(
    job_id: str,
    page,
    vdisp: VirtualDisplaySession,
    reason_code: str,
    reason_msg: str,
    stop_check_fn,
    wait_sec: int = HUMAN_WAIT_SEC,
):
    """触发需要人工介入的验证（如人机验证码/短信/官网账号验证），拉起 noVNC 并阻塞等待用户操作或页面推进。"""
    if not vdisp.xvfb:
        raise LoginFlowError(reason_code, reason_msg)

    vdisp.start_vnc_bridge()
    human_deadline = time.time() + max(60, int(wait_sec or HUMAN_WAIT_SEC))
    update_job(
        job_id,
        status="need_human",
        stage="need_human",
        errorCode=reason_code,
        detail=reason_msg,
        vncPort=vdisp.ws_port,
        humanExpiresAt=human_deadline,
    )
    log("need_human", job_id, reason_code, f"ws_port={vdisp.ws_port}")

    while time.time() < human_deadline:
        if get_job_flag(job_id, "cancelled"):
            raise LoginFlowError("cancelled", "用户已取消本次自动登录")
        if await stop_check_fn():
            update_job(job_id, status="running", errorCode=None, vncPort=vdisp.ws_port if vdisp.ws else None, humanExpiresAt=None)
            return
        if get_job_flag(job_id, "resumeRequested"):
            update_job(job_id, resumeRequested=False, status="running", errorCode=None, vncPort=vdisp.ws_port if vdisp.ws else None, humanExpiresAt=None)
            return
        await page.wait_for_timeout(1000)

    raise LoginFlowError("human_timeout", "人工验证等待超时，请重试")


async def accept_aistudio_tos(page):
    """首次进入 AI Studio 时自动识别并确认服务条款弹窗。"""
    for _ in range(4):
        try:
            checks = page.locator('input[type="checkbox"], [role="checkbox"]')
            cnt = await checks.count()
            for i in range(min(cnt, 4)):
                cb = checks.nth(i)
                if await cb.is_visible():
                    checked = await cb.get_attribute("aria-checked")
                    if checked != "true":
                        await cb.click()
                        await page.wait_for_timeout(300)
        except Exception:
            pass
        clicked = await click_first(
            page,
            [
                'button:has-text("I accept")',
                'button:has-text("Accept")',
                'button:has-text("Continue")',
                'button:has-text("Get started")',
                'button:has-text("Got it")',
                'button:has-text("我接受")',
                'button:has-text("继续")',
                'button:has-text("同意")',
            ],
            timeout=1500,
        )
        if not clicked:
            break
        await page.wait_for_timeout(1200)


ALLOWED_APPEAL_HOSTS = ("google.com", "googleapis.com", "forms.gle", "goo.gl")


def safe_appeal_url(raw: str) -> str:
    if not raw or not isinstance(raw, str) or len(raw) > 2048:
        return ""
    u = urllib.parse.urlsplit(raw.strip())
    h = (u.hostname or "").lower()
    if u.scheme != "https" or u.username or u.password or u.port not in (None, 443):
        return ""
    if any(h == d or h.endswith("." + d) for d in ALLOWED_APPEAL_HOSTS):
        return raw.strip()
    return ""


async def submit_appeal_form(job_id: str, page, vdisp: VirtualDisplaySession, email: str, appeal_url: str, deadline: float):
    """在已登录对应 Google 账号的浏览器里自动勾选并提交 403 申诉/认罪表单或跟进验证页面。"""
    vnc_port = vdisp.ws_port if vdisp.ws else None
    update_job(job_id, stage="submitting_appeal", detail="正在打开 403 申诉 / 验证页面…", vncPort=vnc_port)
    await page.goto(appeal_url, wait_until="domcontentloaded", timeout=35000)
    await page.wait_for_timeout(1400)
    try:
        await page.wait_for_load_state("networkidle", timeout=4500)
    except Exception:
        pass

    last_diag_url = ""
    tried_modal_signin = False
    other_host_since = 0.0

    def is_done_state(url: str, txt: str) -> tuple[bool, bool]:
        u = url.lower()
        if "/formresponse" in u or "auth_success" in u:
            return True, False
        if "your response has been recorded" in txt or "您的回复已记录" in txt or "response has been recorded" in txt:
            return True, False
        if "you've already responded" in txt or "you have already responded" in txt or "already responded" in txt or "您已经回复" in txt or "您已回复" in txt or "您只能填写一次" in txt:
            return True, True
        return False, False

    while time.time() < deadline:
        if get_job_flag(job_id, "cancelled"):
            raise LoginFlowError("cancelled", "用户已取消本次申诉")

        curr_url = page.url or ""
        body = await visible_text(page)

        done_ok, already_resp = is_done_state(curr_url, body)
        if done_ok:
            log("appeal_submitted", job_id, mask_email(email), f"already={already_resp}")
            return {"submitted": True, "kind": "form" if ("forms" in curr_url.lower() or already_resp) else "verify", "alreadyResponded": already_resp}

        # 若跳去账号二次身份/手机验证或弹出人机验证 -> 立即弹出 noVNC 窗口让用户点过
        if is_login_host(curr_url) or is_interstitial_host(curr_url) or await has_visible_recaptcha(page):
            snap_url = curr_url
            async def appeal_human_done():
                u = page.url or ""
                b = await visible_text(page)
                ok, _ = is_done_state(u, b)
                if ok:
                    return True
                if "docs.google.com/forms" in u.lower() and not await has_visible_recaptcha(page):
                    return True
                return u != snap_url and not is_login_host(u) and not is_interstitial_host(u)

            await wait_for_human_intervention(
                job_id, page, vdisp,
                "appeal_manual",
                "需要人工点击验证或确认登录，完成后系统将继续提交",
                appeal_human_done,
            )
            deadline = max(deadline, time.time() + 90)
            update_job(job_id, stage="submitting_appeal", detail="人工操作完成，正在继续处理申诉页面…", vncPort=vdisp.ws_port if vdisp.ws else None)
            continue

        if "docs.google.com/forms" in curr_url.lower():
            other_host_since = 0.0
            try:
                overlays = await page.eval_on_selector_all(
                    ".llhEMd.iWO5td, [role='dialog'], [aria-modal='true']",
                    "els => els.filter(e => e.offsetParent !== null).map(e => (e.innerText||'').replace(/\\s+/g,' ').trim().slice(0,120))",
                )
                cbs_cnt = await page.locator('[role="checkbox"]').count()
                rds_cnt = await page.locator('[role="radio"]').count()
                rd_dis = await page.locator('[role="radio"]').first.get_attribute("aria-disabled") if rds_cnt > 0 else None
                sub_dis = await page.locator('div[jsname="M2UYVd"]').first.get_attribute("aria-disabled") if await page.locator('div[jsname="M2UYVd"]').count() > 0 else None
            except Exception:
                overlays, cbs_cnt, rds_cnt, rd_dis, sub_dis = [], 0, 0, None, None

            if curr_url != last_diag_url:
                last_diag_url = curr_url
                u_parts = urllib.parse.urlsplit(curr_url)
                log("appeal_page", job_id, f"host={u_parts.netloc}", f"path={u_parts.path[:44]}", f"ov={len(overlays)}", f"cbs={cbs_cnt}", f"rds={rds_cnt}", f"rd_dis={rd_dis}", f"sub_dis={sub_dis}")

            # 遇到未登录遮罩 / Sign in 弹窗 / 表单控件被禁用时，先尝试点弹窗登录按钮一次，否则立即弹 VNC
            if overlays or rd_dis == "true" or ("sign in to google" in body and "sign in" in body) or "you need permission" in body:
                if not tried_modal_signin and (overlays or "sign in" in body):
                    tried_modal_signin = True
                    if await click_first(page, ['.llhEMd [role="button"]:has-text("Sign in")', '.llhEMd a:has-text("Sign in")', '[role="dialog"] button:has-text("Sign in")', '[role="dialog"] a:has-text("Sign in")', 'a:has-text("Sign in to continue")'], timeout=1800):
                        log("appeal_clicked_signin_modal", job_id)
                        await page.wait_for_timeout(2500)
                        continue
                async def form_signed_in():
                    u = page.url or ""
                    b = await visible_text(page)
                    ok, _ = is_done_state(u, b)
                    if ok:
                        return True
                    try:
                        ov = await page.eval_on_selector_all(".llhEMd.iWO5td, [role='dialog']", "els => els.filter(e => e.offsetParent !== null).length")
                        if ov == 0 and await page.locator('[role="radio"]').count() > 0:
                            return (await page.locator('[role="radio"]').first.get_attribute("aria-disabled")) != "true"
                    except Exception:
                        pass
                    return False

                await wait_for_human_intervention(
                    job_id, page, vdisp,
                    "appeal_signin",
                    "表单显示需要确认登录状态或弹窗确认，请在 VNC 窗口操作后自动继续",
                    form_signed_in,
                )
                deadline = max(deadline, time.time() + 90)
                update_job(job_id, stage="submitting_appeal", detail="已确认页面，正在继续填写表单…", vncPort=vdisp.ws_port if vdisp.ws else None)
                continue

            update_job(job_id, stage="submitting_appeal", detail="已打开认罪表单，正在勾选选项…", vncPort=vnc_port)

            async def click_toggle_checked(loc, warn_tag: str) -> bool:
                try:
                    if (await loc.get_attribute("aria-checked")) == "true":
                        return True
                except Exception:
                    return False
                try:
                    await loc.scroll_into_view_if_needed(timeout=4000)
                except Exception:
                    pass
                try:
                    await loc.click(timeout=5500)
                    await page.wait_for_timeout(300)
                    if (await loc.get_attribute("aria-checked")) == "true":
                        return True
                except Exception as e:
                    log(warn_tag, job_id, str(e).replace("\n", " | ")[:240])
                # 兜底：Google Forms 波纹层或 humanize 鼠标动画阻断时，改点外层 <label> 或强制点击
                for fallback in ("label", "force", "dom"):
                    try:
                        if fallback == "label":
                            lbl = loc.locator("xpath=ancestor::label[1]").first
                            if await lbl.count() > 0:
                                await lbl.click(timeout=3500)
                        elif fallback == "force":
                            await loc.click(force=True, timeout=3000)
                        else:
                            await loc.evaluate("el => el.click()")
                        await page.wait_for_timeout(350)
                        if (await loc.get_attribute("aria-checked")) == "true":
                            log(warn_tag + "_fallback_ok", job_id, fallback)
                            return True
                    except Exception as fe:
                        log(warn_tag + "_fallback_err", job_id, fallback, str(fe).splitlines()[0][:100])
                return False

            # 1) 勾选顶部 Verified Email 复选框（含当前邮箱或 Record 文案）
            try:
                cbs = page.locator('[role="checkbox"]')
                cnt = await cbs.count()
                for i in range(cnt):
                    cb = cbs.nth(i)
                    if not await cb.is_visible() or (await cb.get_attribute("aria-disabled")) == "true":
                        continue
                    label = ((await cb.get_attribute("aria-label")) or "") + " " + ((await cb.inner_text(timeout=1500)) or "")
                    parent_txt = ""
                    try:
                        parent_txt = await cb.locator("xpath=ancestor::*[self::div or self::label][1]").inner_text(timeout=1500)
                    except Exception:
                        pass
                    full_txt = (label + " " + parent_txt).lower()
                    if "@" in full_txt or "record" in full_txt or "记录" in full_txt or "understand" in full_txt or "yes" in full_txt or "同意" in full_txt:
                        await click_toggle_checked(cb, "appeal_cb_warn")
            except Exception as e:
                log("appeal_cb_err", job_id, str(e).replace("\n", " | ")[:200])

            # 2) 选中“Yes, I understand”单选按钮（认罪确认项）
            try:
                radios = page.locator('[role="radio"]')
                rcnt = await radios.count()
                for i in range(rcnt):
                    rd = radios.nth(i)
                    if not await rd.is_visible() or (await rd.get_attribute("aria-disabled")) == "true":
                        continue
                    txt = (((await rd.get_attribute("aria-label")) or "") + " " + ((await rd.inner_text(timeout=1500)) or "")).lower()
                    if "yes" in txt or "understand" in txt or "是" in txt or rcnt == 1:
                        await click_toggle_checked(rd, "appeal_rd_warn")
                        await page.wait_for_timeout(350)
            except Exception as e:
                log("appeal_rd_err", job_id, str(e).replace("\n", " | ")[:200])

            # 3) 点击提交按钮（先短暂等 Submit 解除 aria-disabled，再滚动后稳健点击）
            for _ in range(6):
                try:
                    sub_loc = page.locator('div[jsname="M2UYVd"]').first
                    if await sub_loc.count() == 0 or (await sub_loc.get_attribute("aria-disabled")) != "true":
                        break
                except Exception:
                    break
                await page.wait_for_timeout(300)

            update_job(job_id, stage="submitting_appeal", detail="已勾选认罪选项，正在点击提交…", vncPort=vnc_port)
            submitted = False
            for sub_sel in ('div[jsname="M2UYVd"]', '[role="button"]:has-text("Submit")', 'button:has-text("Submit")', '[role="button"]:has-text("提交")', 'button:has-text("提交")'):
                try:
                    sloc = page.locator(sub_sel).first
                    if await sloc.count() == 0 or not await sloc.is_visible(timeout=1200):
                        continue
                    if (await sloc.get_attribute("aria-disabled")) == "true":
                        continue
                    try:
                        await sloc.scroll_into_view_if_needed(timeout=4000)
                    except Exception:
                        pass
                    try:
                        await sloc.click(timeout=5500)
                        submitted = True
                        break
                    except Exception as se:
                        log("appeal_sub_warn", job_id, sub_sel, str(se).replace("\n", " | ")[:200])
                        try:
                            await sloc.click(force=True, timeout=3000)
                            submitted = True
                            break
                        except Exception:
                            await sloc.evaluate("el => el.click()")
                            submitted = True
                            break
                except Exception:
                    continue
            if submitted:
                for _ in range(16):
                    await page.wait_for_timeout(500)
                    now_u = page.url or ""
                    now_b = await visible_text(page)
                    done_ok, already_resp = is_done_state(now_u, now_b)
                    if done_ok:
                        log("appeal_submitted", job_id, mask_email(email), f"already={already_resp}")
                        return {"submitted": True, "kind": "form", "alreadyResponded": already_resp}
                    if await has_visible_recaptcha(page):
                        break

            # 未跳转成功页或按钮仍受阻 -> 立即弹 noVNC 让用户直接看/点，绝不干等到超时！
            async def manual_form_done():
                u = page.url or ""
                b = await visible_text(page)
                ok, _ = is_done_state(u, b)
                return ok

            log("appeal_need_human", job_id, f"submitted={submitted}", f"path={urllib.parse.urlsplit(page.url or '').path[:40]}")
            await wait_for_human_intervention(
                job_id, page, vdisp,
                "appeal_manual",
                "请在 VNC 窗口确认勾选并点「Submit / 提交」完成认罪",
                manual_form_done,
            )
            return {"submitted": True, "kind": "form"}

        if not other_host_since:
            other_host_since = time.time()
            u_parts = urllib.parse.urlsplit(curr_url)
            log("appeal_other_page", job_id, f"host={u_parts.netloc}", f"path={u_parts.path[:44]}")
        elif time.time() - other_host_since > 6 and vdisp.xvfb:
            async def other_page_done():
                u = page.url or ""
                b = await visible_text(page)
                ok, _ = is_done_state(u, b)
                return ok or "docs.google.com/forms" in u.lower()

            await wait_for_human_intervention(
                job_id, page, vdisp,
                "appeal_manual",
                "页面未自动跳转表单，请在 VNC 窗口检查并完成提交",
                other_page_done,
            )
            deadline = max(deadline, time.time() + 90)
            other_host_since = 0.0
            continue

        await page.wait_for_timeout(1200)

    raise LoginFlowError("appeal_timeout", "403 申诉页面提交超时，请重试或打开 VNC / 内置浏览器手动提交")


async def perform_login(job_id: str, payload: dict, slot: int, vdisp: VirtualDisplaySession):
    if AsyncCamoufox is None:
        raise LoginFlowError("engine_missing", "容器内尚未安装 Camoufox 浏览器引擎")

    mode = payload.get("mode") or "aistudio"
    appeal_url = payload.get("appealUrl") or ""
    verify_url = payload.get("verifyUrl") or AISTUDIO_VERIFY_URL
    email = payload["email"]
    password = payload.get("password") or ""
    totp_secret = payload.get("totpSecret") or ""
    recovery_email = payload.get("recoveryEmail") or ""
    proxy_cfg = parse_proxy(payload.get("proxyUrl") or "")
    timeout_sec = max(45, min(360, int(payload.get("timeoutSec") or (180 if mode == "verify_aistudio" else 110))))
    deadline = time.time() + timeout_sec

    if mode == "appeal":
        start_url = GOOGLE_APPEAL_LOGIN_URL
    elif mode == "verify_aistudio":
        start_url = "https://accounts.google.com/ServiceLogin?hl=en&continue=" + urllib.parse.quote(verify_url, safe="")
    else:
        start_url = GOOGLE_LOGIN_URL

    use_xvfb = vdisp.start_xvfb()
    if use_xvfb:
        vdisp.start_vnc_bridge()
    vnc_port = vdisp.ws_port if use_xvfb and vdisp.ws else None
    update_job(job_id, stage="launching", detail="正在启动隔离 Camoufox 浏览器…", vncPort=vnc_port)
    fox_kwargs = {
        "headless": not use_xvfb,
        "humanize": True,
        "window": (1280, 800),
    }
    if use_xvfb:
        fox_kwargs["env"] = dict(os.environ, DISPLAY=vdisp.display)
    if proxy_cfg:
        fox_kwargs["proxy"] = proxy_cfg
        fox_kwargs["geoip"] = True

    async with AsyncCamoufox(**fox_kwargs) as browser:
        context = await browser.new_context(
            locale="en-US",
            viewport={"width": 1280, "height": 800},
            ignore_https_errors=bool(proxy_cfg),
        )
        page = await context.new_page()
        page.set_default_timeout(15000)

        try:
            update_job(job_id, stage="logging_in", detail="正在打开 Google 登录页并填写邮箱…")
            await page.goto(start_url, wait_until="domcontentloaded", timeout=35000)
            await page.wait_for_timeout(1200)
            log("navigated", job_id, mask_email(email), urllib.parse.urlsplit(page.url or "").netloc)

            # 若已经携带登录态直接跳过 accounts.google.com 落在目标页
            manual_verify_done_by_user = False
            if is_login_host(page.url or ""):
                email_loc = page.locator('input[type="email"], #identifierId')
                if not await fill_first(page, ['input[type="email"]', '#identifierId'], email, timeout=12000):
                    raise LoginFlowError("page_unexpected", "未找到 Google 邮箱输入框，可能网络无法连接")
                clicked_email = await click_first(page, ['#identifierNext button', '#identifierNext', 'button:has-text("Next")', 'button:has-text("下一步")'], timeout=3000)
                if not clicked_email:
                    try:
                        await email_loc.first.press("Enter")
                    except Exception:
                        pass

                # 主动等待页面从邮箱页切换到密码框 / 验证码 / 报错，避免固定 2 秒不够导致漏填密码
                for _ in range(25):
                    await page.wait_for_timeout(400)
                    u_now = page.url or ""
                    if not is_login_host(u_now):
                        break
                    pwd_probe = page.locator('input[type="password"], input[name="Passwd"]')
                    if await pwd_probe.count() > 0 and await pwd_probe.first.is_visible():
                        break
                    if await has_visible_recaptcha(page):
                        break
                    b_now = await visible_text(page)
                    if "couldn't find your google account" in b_now or "找不到您的 google 账号" in b_now:
                        raise LoginFlowError("account_not_found", "Google 提示找不到该邮箱账号")

                body = await visible_text(page)
                if "couldn't find your google account" in body or "找不到您的 google 账号" in body:
                    raise LoginFlowError("account_not_found", "Google 提示找不到该邮箱账号")

                manual_verify_done_by_user = False
                # 0) 若 verify_aistudio 未提供密码，帮用户填完邮箱后直接弹 VNC 让其自行完成登录与验证
                if mode == "verify_aistudio" and not password:
                    async def manual_login_done():
                        u = (page.url or "").lower()
                        return "aistudio.google.com" in u and ("/prompts/" in u or "/app/prompts" in u) and "verify-account" not in u and not is_login_host(u)

                    await wait_for_human_intervention(
                        job_id,
                        page,
                        vdisp,
                        "verify_aistudio_manual",
                        "已自动填入邮箱，请在内置浏览器窗口完成 Google 登录与验证，完成后点击右上角「我已完成」",
                        manual_login_done,
                        wait_sec=VERIFY_WAIT_SEC,
                    )
                    manual_verify_done_by_user = True
                    deadline = max(deadline, time.time() + 120)
                else:
                    # 多轮登录与验证挑战状态机（统一覆盖：人机 -> 密码 -> 安全校验 -> 2FA -> 过渡页）
                    update_job(job_id, stage="verifying_2fa", detail="正在处理密码、2FA 与安全校验…", vncPort=vnc_port)
                    pwd_attempts = 0
                    totp_attempts = 0
                    tried_switch = False
                    last_progress_at = time.time()
                    last_seen_url = page.url or ""
                    while time.time() < deadline:
                        if get_job_flag(job_id, "cancelled"):
                            raise LoginFlowError("cancelled", "用户已取消本次自动登录")
                        curr_url = page.url or ""
                        if curr_url != last_seen_url:
                            last_seen_url = curr_url
                            last_progress_at = time.time()
                        if not is_login_host(curr_url) and not is_interstitial_host(curr_url) and "consent.google.com" not in curr_url:
                            break
                        if "auth_success" in curr_url.lower():
                            break

                        url_path = urllib.parse.urlsplit(curr_url).path.lower()
                        body = await visible_text(page)

                        if "wrong password" in body or "密码错误" in body:
                            raise LoginFlowError("wrong_password", "Google 提示密码错误")

                        if "consent.google.com" in curr_url or is_interstitial_host(curr_url):
                            if await click_first(page, ['button:has-text("Not now")', 'button:has-text("Skip")', 'button:has-text("No thanks")', 'button:has-text("Cancel")', 'button:has-text("Accept all")', 'button:has-text("I agree")', 'form button[type="submit"]'], timeout=1500):
                                last_progress_at = time.time()
                                await page.wait_for_timeout(1500)
                                continue
                            if is_interstitial_host(curr_url) and time.time() - last_progress_at > 15 and vdisp.xvfb:
                                snap_gds = curr_url
                                async def gds_done():
                                    return (page.url or "") != snap_gds and not is_interstitial_host(page.url or "")
                                await wait_for_human_intervention(job_id, page, vdisp, "challenge_manual", "Google 显示账号确认提示页，请在 VNC 窗口操作后继续", gds_done)
                                deadline = max(deadline, time.time() + 90)
                                last_progress_at = time.time()
                                continue
                            await page.wait_for_timeout(1200)
                            continue

                        # 0) 密码输入框（无论初次跳转较慢还是过完人机/切换方式后弹出，均自动输入）
                        pwd_loc = page.locator('input[type="password"], input[name="Passwd"]')
                        if await pwd_loc.count() > 0 and await pwd_loc.first.is_visible() and not await has_visible_recaptcha(page):
                            if pwd_attempts < 2:
                                pwd_attempts += 1
                                last_progress_at = time.time()
                                update_job(job_id, stage="logging_in", detail="正在自动输入登录密码…", vncPort=vnc_port)
                                log("pwd_submit", job_id, f"attempt={pwd_attempts}")
                                await page.wait_for_timeout(300)
                                await fill_first(page, ['input[type="password"]', 'input[name="Passwd"]'], password, timeout=10000)
                                clicked_pwd = await click_first(page, ['#passwordNext button', '#passwordNext', 'button:has-text("Next")', 'button:has-text("下一步")'], timeout=3000)
                                if not clicked_pwd:
                                    try:
                                        await pwd_loc.first.press("Enter")
                                    except Exception:
                                        pass
                                for _ in range(20):
                                    await page.wait_for_timeout(450)
                                    b_after = await visible_text(page)
                                    if "wrong password" in b_after or "密码错误" in b_after:
                                        raise LoginFlowError("wrong_password", "Google 提示密码错误")
                                    if not is_login_host(page.url or ""):
                                        break
                                    if await pwd_loc.count() == 0 or not await pwd_loc.first.is_visible():
                                        break
                                update_job(job_id, stage="verifying_2fa", detail="正在处理 2FA 与安全校验…", vncPort=vnc_port)
                                last_progress_at = time.time()
                                continue

                        if "wrong code" in body or "验证码有误" in body or "invalid code" in body:
                            raise LoginFlowError("invalid_2fa", "2FA 动态验证码被 Google 拒绝，请核对密钥是否正确")

                        # 1) 真正的 TOTP 身份验证器输入框（challenge/totp 或 #totpPin）
                        totp_input = page.locator('#totpPin, input[name="totpPin"], input[autocomplete="one-time-code"]')
                        if await totp_input.count() > 0 and await totp_input.first.is_visible():
                            if "too many failed attempts" in body or "尝试次数过多" in body:
                                raise LoginFlowError("too_many_attempts", "Google 提示 2FA 尝试次数过多，请稍后再试")
                            if not totp_secret:
                                async def totp_done():
                                    u = page.url or ""
                                    return "/challenge/totp" not in u.lower()
                                await wait_for_human_intervention(
                                    job_id, page, vdisp,
                                    "need_totp",
                                    "账号开启了 2FA 且 JSON 未提供密钥，请在弹窗中输入验证码",
                                    totp_done,
                                )
                                deadline = max(deadline, time.time() + 60)
                                continue
                            if totp_attempts >= 2:
                                raise LoginFlowError("invalid_2fa", "2FA 校验多次未通过")
                            totp_attempts += 1
                            log("totp_submit", job_id, f"attempt={totp_attempts}")
                            code = compute_totp(totp_secret)
                            try:
                                await totp_input.first.fill("", timeout=4000)
                                await totp_input.first.type(code, delay=35)
                                clicked = await click_first(page, ['#totpNext button', 'button:has-text("Next")', 'button:has-text("下一步")'], timeout=2500)
                                if not clicked:
                                    await totp_input.first.press("Enter")
                            except Exception:
                                await page.wait_for_timeout(1500)
                                continue
                            for _ in range(16):
                                await page.wait_for_timeout(500)
                                now_url = page.url or ""
                                if "/challenge/totp" not in now_url.lower():
                                    break
                                err_txt = await visible_text(page)
                                if "wrong code" in err_txt or "验证码有误" in err_txt or "invalid code" in err_txt or "too many failed attempts" in err_txt:
                                    break
                            continue

                        # 2) 验证方式选择列表页（challenge/selection）：优先选 Google Authenticator (data-challengetype="6")
                        if "/challenge/selection" in url_path or "choose how you want to sign in" in body or "选择登录方式" in body:
                            if totp_secret:
                                switched = await click_first(
                                    page,
                                    [
                                        '[data-challengetype="6"]',
                                        'li:has-text("Authenticator")',
                                        'div[role="link"]:has-text("Authenticator")',
                                        'button:has-text("Authenticator")',
                                        'div[role="link"]:has-text("身份验证器")',
                                    ],
                                    timeout=1800,
                                )
                                if switched:
                                    log("selected_totp_option", job_id)
                                    await page.wait_for_timeout(1800)
                                    continue
                            if recovery_email:
                                rec_opt = await click_first(page, ['[data-challengetype="12"]', 'li:has-text("Confirm your recovery email")', 'div[role="link"]:has-text("Confirm your recovery email")'], timeout=1200)
                                if rec_opt:
                                    await page.wait_for_timeout(1500)
                                    continue

                        # 3) 默认进入安全码/设备弹窗等非 TOTP 挑战页时，先点 Try another way 切换
                        if not tried_switch and ("/challenge/" in url_path) and "/challenge/totp" not in url_path and "/challenge/kpe" not in url_path:
                            if await click_first(page, ['button:has-text("Try another way")', 'a:has-text("Try another way")', 'button:has-text("尝试其他方式")', '[jsname="Cuz2Ue"]'], timeout=1500):
                                tried_switch = True
                                log("clicked_try_another_way", job_id, f"from={url_path}")
                                await page.wait_for_timeout(1800)
                                continue

                        # 4) 仅要求完整确认辅助邮箱地址（无需收邮件）
                        rec_input = page.locator('input[name="knowledgePreregisteredEmailResponse"]')
                        if await rec_input.count() > 0 and await rec_input.first.is_visible() and recovery_email:
                            await rec_input.first.fill(recovery_email)
                            await click_first(page, ['button:has-text("Next")', 'button:has-text("下一步")'])
                            await page.wait_for_timeout(2000)
                            continue

                        # 5) 跳过可选安全提示弹窗
                        if "protect your account" in body or "add a phone" in body or "passkey" in body or "simplify your sign-in" in body:
                            if await click_first(page, ['button:has-text("Not now")', 'button:has-text("Skip")', 'button:has-text("Cancel")', 'button:has-text("Done")'], timeout=1200):
                                await page.wait_for_timeout(1500)
                                continue

                        # 6) 检测触发人机验证 / 短信接码 / 设备确认 / 辅助邮箱发验证码 -> 弹窗给用户自己操作！
                        human_reason = None
                        if await has_visible_recaptcha(page):
                            human_reason = ("captcha_blocked", "Google 触发了人机图形验证码，请在弹窗中完成验证")
                        elif "enter a phone number" in body or "get a verification code at" in body or "输入电话号码" in body:
                            human_reason = ("need_phone_verify", "Google 要求手机短信验证，请在弹窗中完成验证")
                        elif "verification code to" in body or "sent a verification code" in body or "发送了验证码" in body:
                            human_reason = ("need_recovery_code", "Google 发送了一次性验证码，请在弹窗中输入验证")
                        elif ("check your" in body or "tap yes" in body or "open the gmail" in body or "在手机上点击" in body) and tried_switch:
                            human_reason = ("need_device_prompt", "Google 要求手机设备确认，请在弹窗中处理")
                        elif tried_switch and ("/challenge/" in url_path) and "too many failed attempts" not in body:
                            human_reason = ("challenge_manual", "Google 需要额外人工确认，请在弹窗中完成后继续")
                        elif time.time() - last_progress_at > 25 and vdisp.xvfb and "too many failed attempts" not in body:
                            human_reason = ("challenge_manual", "登录需要人工确认或人机验证，请在弹窗中操作后自动继续")

                        if human_reason:
                            snap_url = page.url or ""
                            async def human_progressed():
                                u = page.url or ""
                                if not is_login_host(u) and "consent.google.com" not in u:
                                    return True
                                if "auth_success" in u.lower():
                                    return True
                                if u != snap_url and not await has_visible_recaptcha(page):
                                    return True
                                return False
                            await wait_for_human_intervention(job_id, page, vdisp, human_reason[0], human_reason[1], human_progressed)
                            deadline = max(deadline, time.time() + 90)
                            last_progress_at = time.time()
                            update_job(job_id, stage="verifying_2fa", detail="人工验证已过，继续完成登录…", vncPort=vnc_port)
                            continue

                        if "too many failed attempts" in body or "尝试次数过多" in body:
                            raise LoginFlowError("too_many_attempts", "Google 提示验证尝试次数过多，请稍后再试")

                        await page.wait_for_timeout(1200)

            curr_url = page.url or ""
            if is_login_host(curr_url) and "auth_success" not in curr_url.lower():
                try:
                    u = urllib.parse.urlsplit(curr_url)
                    h1 = await page.locator("h1, h2").all_inner_texts()
                    inputs = await page.eval_on_selector_all(
                        "input",
                        "els => els.map(e => ({type:e.type,name:e.name,id:e.id,ac:e.autocomplete,vis:e.offsetParent!==null}))",
                    )
                    btns = await page.eval_on_selector_all(
                        "button, [role='button'], [role='link']",
                        "els => els.filter(e=>e.offsetParent!==null).map(e=>(e.innerText||'').replace(/\\s+/g,' ').trim()).filter(Boolean).slice(0,15)",
                    )
                    safe_h1 = [t.replace(email, "***") for t in h1[:4]]
                    safe_btns = [t.replace(email, "***") for t in btns]
                    log("stalled_diag", job_id, f"path={u.netloc}{u.path}", f"h={safe_h1}", f"inputs={inputs}", f"btns={safe_btns}")
                except Exception as de:
                    log("stalled_diag_err", job_id, str(de)[:120])
                raise LoginFlowError("login_stalled", "登录流程未完成，请检查密码/2FA 或稍后重试")

            if mode == "appeal":
                # 确认 .google.com 核心会话 Cookie 已落稳，再跳入认罪表单页面
                for _ in range(8):
                    cks = await context.cookies(["https://www.google.com/", "https://docs.google.com/"])
                    ck_names = {c.get("name") for c in cks}
                    if "SAPISID" in ck_names or "__Secure-3PAPISID" in ck_names or "SID" in ck_names:
                        break
                    await page.wait_for_timeout(500)
                return await submit_appeal_form(job_id, page, vdisp, email, appeal_url, deadline)

            if mode == "verify_aistudio":
                if not manual_verify_done_by_user:
                    update_job(job_id, stage="verifying_account", detail="已登录成功，正在打开 AI Studio 验证页…", vncPort=vnc_port)
                    curr_url = page.url or ""
                    if "verify-account" not in curr_url.lower() and verify_url.lower() not in curr_url.lower():
                        try:
                            await page.goto(verify_url, wait_until="domcontentloaded", timeout=35000)
                        except Exception:
                            pass
                    await page.wait_for_timeout(2500)
                    curr_url = page.url or ""
                    log("verify_page", job_id, mask_email(email), urllib.parse.urlsplit(curr_url).netloc + urllib.parse.urlsplit(curr_url).path)
                    if "available-regions" in curr_url:
                        raise LoginFlowError("region_unsupported", "当前出口地区不支持 Google AI Studio，请更换美国出口节点重试")
                    if "accounts.google.com" in curr_url:
                        raise LoginFlowError("session_lost", "跳转验证页后登录态未生效，请重试")

                    # 仅当页面停留在验证页（或外部验证页）时拉起内置 VNC 让用户完成验证；若已自动跳回聊天页则直接提 Cookie
                    in_prompts = "aistudio.google.com" in curr_url.lower() and ("/prompts/" in curr_url.lower() or "/app/prompts" in curr_url.lower())
                    if not in_prompts:
                        async def verify_done():
                            u = (page.url or "").lower()
                            return "aistudio.google.com" in u and ("/prompts/" in u or "/app/prompts" in u) and "verify-account" not in u

                        await wait_for_human_intervention(
                            job_id,
                            page,
                            vdisp,
                            "verify_aistudio",
                            "已自动登录并打开验证页，请在画面中完成 Google 验证；完成后点击右上角「我已完成」自动重新导入",
                            verify_done,
                            wait_sec=VERIFY_WAIT_SEC,
                        )
                        deadline = max(deadline, time.time() + 120)
                update_job(job_id, stage="entering_aistudio", detail="验证步骤已完成，正在返回 AI Studio 提取最新 Cookie…", vncPort=vnc_port)
                try:
                    await page.goto(AISTUDIO_HOME, wait_until="domcontentloaded", timeout=35000)
                except Exception:
                    pass
                await page.wait_for_timeout(2500)

            update_job(job_id, stage="entering_aistudio", detail="正在进入 AI Studio 工作台并同意条款…")
            curr_url = page.url or ""
            log("entered_post_login", job_id, urllib.parse.urlsplit(curr_url).netloc + urllib.parse.urlsplit(curr_url).path)
            if "aistudio.google.com" not in curr_url:
                await page.goto(AISTUDIO_HOME, wait_until="domcontentloaded", timeout=35000)
            await page.wait_for_timeout(3000)

            curr_url = page.url or ""
            if "available-regions" in curr_url:
                raise LoginFlowError("region_unsupported", "当前出口地区不支持 Google AI Studio，请更换美国出口节点重试")
            if "accounts.google.com" in curr_url:
                raise LoginFlowError("session_lost", "跳转 AI Studio 后会话未生效，请重试")

            await accept_aistudio_tos(page)
            await page.wait_for_timeout(1800)

            body = await visible_text(page)
            if "account has been restricted" in body or "not eligible for google ai studio" in body:
                raise LoginFlowError("account_restricted", "该账号已被 Google 限制使用 AI Studio")

            raw_cookies = await context.cookies([
                "https://aistudio.google.com/",
                "https://accounts.google.com/",
                "https://console.cloud.google.com/",
                "https://www.google.com/",
            ])
            cookies = to_editor_cookies(raw_cookies)
            names = {c["name"] for c in cookies}
            if "SAPISID" not in names and "__Secure-3PAPISID" not in names:
                raise LoginFlowError("cookie_incomplete", "未提取到核心 Google 登录 Cookie，请重试或改用手动导入")

            return cookies
        finally:
            await context.close()


def run_job_sync(job_id: str, payload: dict):
    masked = mask_email(payload.get("email", ""))
    slot = acquire_slot()
    vdisp = VirtualDisplaySession(slot)
    try:
        res = asyncio.run(perform_login(job_id, payload, slot, vdisp))
        if payload.get("mode") == "appeal":
            update_job(job_id, status="done", stage="done", detail="403 申诉表单已提交", appealResult=res, vncPort=None, finishedAt=time.time())
            log("appeal_done", job_id, masked)
        else:
            update_job(job_id, status="done", stage="done", detail="已提取完整 Cookie", cookies=res, vncPort=None, finishedAt=time.time())
            log("done", job_id, masked, f"cookies={len(res)}")
    except LoginFlowError as e:
        update_job(job_id, status="failed", stage="failed", errorCode=e.code, message=e.message, vncPort=None, finishedAt=time.time())
        log("failed", job_id, masked, e.code)
    except Exception as e:
        update_job(job_id, status="failed", stage="failed", errorCode="internal_error", message=f"自动登录异常：{str(e)[:120]}", vncPort=None, finishedAt=time.time())
        log("error", job_id, masked, str(e)[:120])
    finally:
        vdisp.stop_all()
        release_slot(slot)
        for k in ("password", "totpSecret", "recoveryEmail", "proxyUrl"):
            payload[k] = ""


class Handler(BaseHTTPRequestHandler):
    server_version = "agy-autologin"

    def reply(self, code: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authed(self) -> bool:
        got = self.headers.get("Authorization", "")
        if TOKEN and hmac.compare_digest(got.encode("utf-8"), ("Bearer " + TOKEN).encode("utf-8")):
            return True
        self.reply(401, {"errorCode": "unauthorized", "message": "unauthorized"})
        return False

    def do_GET(self):
        if self.path == "/health":
            with JOBS_LOCK:
                running = sum(1 for j in JOBS.values() if j.get("status") in ("running", "need_human"))
            return self.reply(200, {"ok": True, "engineReady": AsyncCamoufox is not None, "displayReady": HAS_DISPLAY_STACK, "running": running})
        if not self.authed():
            return
        if self.path.startswith("/jobs/"):
            prune_jobs()
            jid = urllib.parse.unquote(self.path[len("/jobs/"):])
            with JOBS_LOCK:
                job = JOBS.get(jid)
                if not job:
                    return self.reply(404, {"errorCode": "not_found", "message": "任务不存在或已清理"})
                snap = dict(job)
                if snap.get("status") == "done":
                    JOBS.pop(jid, None)
            return self.reply(200, snap)
        self.reply(404, {"errorCode": "not_found", "message": "not_found"})

    def do_POST(self):
        if not self.authed():
            return
        if self.path.startswith("/jobs/") and self.path.endswith("/resume"):
            jid = urllib.parse.unquote(self.path[len("/jobs/"):-len("/resume")])
            update_job(jid, resumeRequested=True)
            return self.reply(200, {"ok": True})
        if self.path.startswith("/jobs/") and self.path.endswith("/cancel"):
            jid = urllib.parse.unquote(self.path[len("/jobs/"):-len("/cancel")])
            update_job(jid, cancelled=True)
            return self.reply(200, {"ok": True})
        if self.path != "/jobs":
            return self.reply(404, {"errorCode": "not_found", "message": "not_found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 65536:
                return self.reply(400, {"errorCode": "bad_request", "message": "请求大小无效"})
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self.reply(400, {"errorCode": "bad_json", "message": "JSON 无效"})

        email = str(body.get("email") or "").strip()
        password = str(body.get("password") or "")
        mode = str(body.get("mode") or "aistudio").strip().lower()
        if mode not in ("aistudio", "appeal", "verify_aistudio"):
            return self.reply(400, {"errorCode": "invalid_mode", "message": "不支持的任务模式"})
        if not email or (mode != "verify_aistudio" and not password):
            return self.reply(400, {"errorCode": "missing_credentials", "message": "缺少邮箱或密码"})
        appeal_url = ""
        verify_url = ""
        if mode == "appeal":
            appeal_url = safe_appeal_url(str(body.get("appealUrl") or ""))
            if not appeal_url:
                return self.reply(400, {"errorCode": "invalid_appeal_url", "message": "申诉表单链接无效或非 Google 域名"})
        elif mode == "verify_aistudio":
            raw_vurl = str(body.get("verifyUrl") or AISTUDIO_VERIFY_URL).strip()
            verify_url = safe_appeal_url(raw_vurl) or ""
            if not verify_url:
                return self.reply(400, {"errorCode": "invalid_verify_url", "message": "验证链接无效或非 Google 域名"})
        proxy_url = str(body.get("proxyUrl") or "").strip()
        if proxy_url:
            try:
                parse_proxy(proxy_url)
            except ValueError as e:
                return self.reply(400, {"errorCode": "invalid_proxy", "message": str(e)})

        prune_jobs()
        jid = "w_" + secrets.token_hex(8)
        payload = {
            "mode": mode,
            "appealUrl": appeal_url,
            "verifyUrl": verify_url,
            "email": email,
            "password": password,
            "totpSecret": str(body.get("totpSecret") or "").strip(),
            "recoveryEmail": str(body.get("recoveryEmail") or "").strip(),
            "proxyUrl": proxy_url,
            "timeoutSec": body.get("timeoutSec") or (180 if mode == "verify_aistudio" else 110),
        }
        with JOBS_LOCK:
            JOBS[jid] = {
                "jobId": jid,
                "status": "running",
                "stage": "queued",
                "detail": "等待隔离浏览器空位…",
                "createdAt": time.time(),
                "finishedAt": None,
            }
        EXECUTOR.submit(run_job_sync, jid, payload)
        log("queued", jid, mask_email(email))
        self.reply(202, {"jobId": jid})

    def log_message(self, _fmt, *_args):
        return


def main():
    if len(TOKEN) < 16:
        log("AUTOLOGIN_TOKEN 缺失或不足 16 位")
        sys.exit(1)
    log(f"listening on {HOST}:{PORT}, workers={MAX_WORKERS}, camoufox={'yes' if AsyncCamoufox else 'missing'}, display={'yes' if HAS_DISPLAY_STACK else 'no'}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
