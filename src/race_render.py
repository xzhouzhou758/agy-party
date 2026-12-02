#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""赛狗豪华赛马场图像与实况动图渲染器（去 Embed 满幅原图附件版）。

专为 Discord 原图附件 550×350px 上限比例定制：
- lobby：880×420 候场起跑闸门海报（JPEG，~30ms）
- start：880×560 发车起跑线定格图（JPEG，~35ms）
- gif  ：720×458 整场 20~24s 满幅高清实况动图（全局优化 256 色调色板 GIF，~1.3~2.0s）
- done ：880×560 颁奖盛典领奖台 / 作废退费海报（JPEG，~40ms）

运行模式：
- 常驻 stdio JSON-RPC（默认无参数启动）：逐行读取 JSON 请求，返回 {"ok":true,"mime":...,"b64":...}
- 命令行调试模式：python3 race_render.py --demo /tmp/out_dir
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
import re
import sys
from functools import lru_cache
from typing import Any, Dict, List, Optional, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFont, ImageOps

# 限制单图最大像素，防止畸形解压炸弹耗尽容器内存
Image.MAX_IMAGE_PIXELS = 25_000_000

# —— 路径定位 ——
_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
_APP_DIR = os.path.abspath(os.path.join(_THIS_DIR, ".."))
_SPRITES_DIR = os.path.join(_APP_DIR, "public", "race-sprites")
_AVATAR_NAME_RE = re.compile(r"^p_\d+_[a-f0-9]{8,20}\.png$")
_TRAIT_NAMES = {
    "sprint": "暴走冲锋",
    "steady": "佛系稳健",
    "trickster": "整活戏精",
    "glutton": "干饭吃货",
    "lucky": "锦鲤欧皇",
    "boss": "霸道拆家",
}
_TRAIT_SKILLS = {
    "sprint": "氮气过载",
    "steady": "禅定金钟",
    "trickster": "顺手牵羊",
    "glutton": "暴食反吃",
    "lucky": "欧皇附体",
    "boss": "霸王震波",
}
_TRAIT_ICONS = {
    "sprint": "ic_bolt",
    "steady": "ic_turtle",
    "trickster": "ic_mask",
    "glutton": "ic_meat",
    "lucky": "ic_clover",
    "boss": "ic_fire",
}
_RULESET_META = {
    "classic": ("经典赛", "ic_flag", (34, 148, 92, 235), (142, 236, 182, 180), "6大随机天气 · 群戏连环反转 · 私宠觉醒"),
    "item": ("道具赛", "ic_gift", (126, 78, 236, 235), (236, 210, 255, 190), "24种疯狂神装 · 黄金盲盒 · 赛道实体陷阱"),
    "royale": ("大逃杀", "ic_skull", (206, 36, 52, 238), (255, 178, 168, 200), "血红死神线末位处决 · 吃鸡独吞100%奖池"),
    "bomb": ("炸弹传花", "ic_bomb", (222, 102, 18, 238), (255, 224, 134, 200), "定时炸弹读秒甩锅 · 擦肩传染极限爆破"),
}
_WEATHER_META = {
    "sunny": ("晴空高速", "ic_sun", (214, 146, 20, 235)),
    "ice": ("极地冰面", "ic_icemine", (38, 144, 232, 235)),
    "storm": ("雷暴泥泞", "ic_bolt", (84, 96, 152, 235)),
    "wind": ("妖风峡谷", "ic_tornado", (184, 126, 38, 235)),
    "lava": ("熔岩裂谷", "ic_lava", (216, 62, 34, 235)),
    "neon": ("暗夜霓虹", "ic_moon", (134, 62, 238, 235)),
}


def _avatar_dir() -> str:
    data_dir = os.environ.get("DATA_DIR") or os.path.join(_APP_DIR, "data")
    return os.path.join(data_dir, "pet-avatars")
_FONT_CANDIDATES = (
    os.path.join(_APP_DIR, "public", "fonts", "maple-cn.ttf"),
    "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
)

# 精确 550:350 黄金宽比，铺满 Discord 附件展示窗口
LOBBY_W, LOBBY_H = 880, 420
POSTER_W, POSTER_H = 880, 560
GIF_W, GIF_H = 660, 420

DOG_NAMES = ["闪电", "卷毛", "金毛", "黑背", "野狼", "铁爪", "金刚", "獠牙", "玄甲", "疾风"]
# 与网页端 games.css .b0..b9 完全一致的 10 色系
DOG_COLORS: List[Tuple[int, int, int]] = [
    (229, 72, 77),   # 0 闪电 红
    (47, 124, 246),  # 1 卷毛 蓝
    (112, 98, 214),  # 2 金毛 靛紫（暗底更清晰）
    (232, 150, 17),  # 3 黑背 琥珀
    (24, 163, 94),   # 4 野狼 翠绿
    (214, 51, 108),  # 5 铁爪 玫红
    (168, 125, 68),  # 6 金刚 棕金
    (156, 54, 181),  # 7 獠牙 紫
    (16, 152, 173),  # 8 玄甲 青
    (217, 165, 16),  # 9 疾风 金
]

# 道具 / 事件 / 天气 / 性格图标映射 -> race-sprites 文件名
EMOJI_TO_ICON = {
    "🚀": "ic_rocket",
    "🛡️": "ic_shield",
    "🛡": "ic_shield",
    "🍌": "ic_banana",
    "💣": "ic_bomb",
    "⚡": "ic_bolt",
    "🌀": "ic_portal",
    "🧊": "ic_freeze",
    "🧲": "ic_magnet",
    "🍄": "ic_mushroom",
    "🕳️": "ic_blackhole",
    "🕳": "ic_blackhole",
    "🧨": "ic_blueshell",
    "🎲": "ic_roulette",
    "🪞": "ic_mirror",
    "⏱️": "ic_rewind",
    "⏱": "ic_rewind",
    "🔗": "ic_chain",
    "👻": "ic_ghost",
    "🌈": "ic_star",
    "❄️": "ic_icemine",
    "❄": "ic_icemine",
    "🌪️": "ic_tornado",
    "🌪": "ic_tornado",
    "🩸": "ic_vampire",
    "🎭": "ic_mask",
    "🛸": "ic_ufo",
    "⚖️": "ic_scale",
    "⚖": "ic_scale",
    "💎": "ic_diamond",
    "☀️": "ic_sun",
    "☀": "ic_sun",
    "🌋": "ic_lava",
    "🌙": "ic_moon",
    "☠️": "ic_skull",
    "☠": "ic_skull",
    "⚠️": "ic_warn",
    "⚠": "ic_warn",
    "🐢": "ic_turtle",
    "🍖": "ic_meat",
    "🍀": "ic_clover",
    "🤝": "ic_clash",
    "🚧": "ic_barrier",
    "❓": "ic_box",
    "✨": "ic_sparkle",
    "🏆": "ic_trophy",
    "🥇": "ic_m1",
    "🥈": "ic_m2",
    "🥉": "ic_m3",
    "🦴": "ic_bone",
    "🏁": "ic_flag",
    "🔥": "ic_fire",
    "🚨": "ic_siren",
    "💨": "ic_puff",
    "🎁": "ic_gift",
    "📸": "ic_camera",
    "🔄": "ic_cycle",
    "↩️": "ic_reverse",
    "💫": "ic_dizzy",
    "🎟️": "ic_ticket",
    "👑": "ic_crown",
}

# 剔除文字中的彩色 Emoji，避免 Linux 无彩色 Emoji 字体渲染成方框豆腐块
_EMOJI_RE = re.compile(
    "["
    "\U0001F1E0-\U0001F1FF"
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0000FE00-\U0000FE0F"
    "\U0000200D"
    "]+",
    flags=re.UNICODE,
)


def clean_text(s: Any, fallback: str = "") -> str:
    t = _EMOJI_RE.sub("", str(s or "")).replace("\n", " ").replace("\r", " ")
    t = re.sub(r"\s{2,}", " ", t).strip()
    return t or fallback


def is_out_ev(e: Dict[str, Any]) -> bool:
    return bool(e.get("out") or e.get("kind") in ("ko", "sweep", "vanish"))


def sample_pos(
    tr: Optional[Sequence[Sequence[float]]],
    cp: Optional[Sequence[float]],
    t: float,
) -> float:
    if tr and len(tr) > 0:
        if t <= tr[0][0]:
            return float(tr[0][1])
        if t >= tr[-1][0]:
            return float(tr[-1][1])
        lo, hi = 0, len(tr) - 1
        while lo + 1 < hi:
            mid = (lo + hi) // 2
            if tr[mid][0] <= t:
                lo = mid
            else:
                hi = mid
        t0, p0 = float(tr[lo][0]), float(tr[lo][1])
        t1, p1 = float(tr[hi][0]), float(tr[hi][1])
        if t1 <= t0:
            return p1
        return p0 + ((t - t0) / (t1 - t0)) * (p1 - p0)
    if not cp or t <= 0:
        return 0.0
    k_len = len(cp)
    if t >= cp[-1]:
        return 1.0
    k = 0
    while k < k_len and cp[k] <= t:
        k += 1
    if k >= k_len:
        return 1.0
    a = float(cp[k - 1]) if k > 0 else 0.0
    return (k + (t - a) / max(1.0, float(cp[k]) - a)) / k_len


@lru_cache(maxsize=1)
def _find_font_path() -> Optional[str]:
    for p in _FONT_CANDIDATES:
        if os.path.isfile(p):
            return p
    return None


@lru_cache(maxsize=32)
def get_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    p = _find_font_path()
    if p:
        try:
            return ImageFont.truetype(p, size=size)
        except Exception:
            pass
    return ImageFont.load_default()


@lru_cache(maxsize=256)
def get_sprite(name: str, size: int, flip: bool = False) -> Optional[Image.Image]:
    path = os.path.join(_SPRITES_DIR, f"{name}.png")
    if not os.path.isfile(path):
        return None
    try:
        im = Image.open(path).convert("RGBA")
        if flip:
            im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if im.size != (size, size):
            im = im.resize((size, size), Image.Resampling.LANCZOS)
        return im
    except Exception:
        return None


def get_dog_sprite(dog: int, size: int, facing_right: bool = True) -> Optional[Image.Image]:
    idx = dog if 0 <= dog < 10 else 0
    # 苹果原版动物默认朝左，向右奔跑时水平翻转
    return get_sprite(f"dog_{idx}", size, flip=facing_right)


@lru_cache(maxsize=128)
def get_pet_avatar(filename: str, size: int) -> Optional[Image.Image]:
    if not filename or not _AVATAR_NAME_RE.match(filename):
        return None
    path = os.path.join(_avatar_dir(), filename)
    if not os.path.isfile(path):
        return None
    try:
        im = Image.open(path).convert("RGBA")
        if im.size != (size, size):
            im = im.resize((size, size), Image.Resampling.LANCZOS)
        return im
    except Exception:
        return None


def get_seat_sprite(seat: Dict[str, Any], size: int, facing_right: bool = True) -> Optional[Image.Image]:
    """优先取玩家自定义宠物圆形头像（不水平翻转避免人像/文字倒置），否则取预设精灵或公共动物。"""
    avatar = str(seat.get("petAvatar") or "").strip()
    if avatar:
        av = get_pet_avatar(avatar, size)
        if av is not None:
            return av
    sp_name = str(seat.get("petSprite") or "").strip()
    if re.match(r"^dog_[0-9]$", sp_name):
        sp = get_sprite(sp_name, size, flip=facing_right)
        if sp is not None:
            return sp
    return get_dog_sprite(int(seat.get("dog", 0)), size, facing_right=facing_right)


def seat_dog_name(seat: Dict[str, Any]) -> str:
    pet_name = clean_text(seat.get("petName"))
    if pet_name:
        return pet_name
    return DOG_NAMES[int(seat.get("dog", 0)) % 10]


def process_pet_avatar(data_b64: str, out_path: str) -> None:
    """解码上传原图，纠正方向并居中裁剪为 128×128 带描边抗锯齿圆形徽章 PNG，原子落盘。"""
    raw = base64.b64decode(data_b64, validate=True)
    if len(raw) == 0 or len(raw) > 3 * 1024 * 1024:
        raise ValueError("图片体积须在 3MB 以内")
    im = Image.open(io.BytesIO(raw))
    # 动图只取首帧
    if getattr(im, "is_animated", False):
        im.seek(0)
    im = ImageOps.exif_transpose(im).convert("RGBA")
    # 2x 超采样（256 -> 128）获得丝滑无锯齿圆角边缘与白描边
    hi = 256
    pad = 8
    inner = hi - pad * 2
    cropped = ImageOps.fit(im, (inner, inner), method=Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    cd = ImageDraw.Draw(canvas, "RGBA")
    # 柔和白外圈 + 细暗内衬
    cd.ellipse((2, 2, hi - 3, hi - 3), fill=(255, 255, 255, 245))
    cd.ellipse((pad - 2, pad - 2, hi - pad + 1, hi - pad + 1), fill=(24, 30, 44, 255))

    mask = Image.new("L", (inner, inner), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, inner - 1, inner - 1), fill=255)
    canvas.paste(cropped, (pad, pad), mask)

    out_img = canvas.resize((128, 128), Image.Resampling.LANCZOS)
    parent = os.path.dirname(os.path.abspath(out_path))
    os.makedirs(parent, exist_ok=True)
    tmp_path = f"{out_path}.tmp.{os.getpid()}"
    out_img.save(tmp_path, format="PNG", optimize=True)
    os.replace(tmp_path, out_path)
    get_pet_avatar.cache_clear()


def get_event_icon_name(ev: Dict[str, Any]) -> str:
    trait = str(ev.get("trait") or "")
    if trait in _TRAIT_ICONS:
        return _TRAIT_ICONS[trait]
    item = str(ev.get("item") or "")
    if item in EMOJI_TO_ICON:
        return EMOJI_TO_ICON[item]
    icon = str(ev.get("icon") or "")
    if icon in EMOJI_TO_ICON:
        return EMOJI_TO_ICON[icon]
    fx = str(ev.get("fx") or "")
    kind = str(ev.get("kind") or "")
    if kind == "void":
        return "ic_siren"
    if kind == "sweep":
        return "ic_fire"
    if kind == "royale":
        return "ic_skull"
    if kind == "bomb" or fx == "hotpotato":
        return "ic_bomb"
    if fx == "mirror":
        return "ic_mirror"
    if fx == "rewind":
        return "ic_rewind"
    if fx == "chain":
        return "ic_chain"
    if fx == "ghost":
        return "ic_ghost"
    if fx == "star":
        return "ic_star"
    if fx == "tornado":
        return "ic_tornado"
    if fx == "vampire":
        return "ic_vampire"
    if fx == "ufo":
        return "ic_ufo"
    if fx == "equalize":
        return "ic_scale"
    if fx == "shield":
        return "ic_shield"
    if fx == "freeze":
        return "ic_freeze"
    if fx == "bomb":
        return "ic_bomb"
    if fx == "bolt":
        return "ic_bolt"
    if fx == "swap":
        return "ic_portal"
    if fx == "shuffle":
        return "ic_roulette"
    if fx == "reverse" or kind == "reverse":
        return "ic_reverse"
    if fx == "magnet":
        return "ic_magnet"
    if fx == "boost" or kind == "boost":
        return "ic_rocket"
    if fx in ("drop", "eaten", "flee", "fly") or is_out_ev(ev):
        return "ic_puff"
    return "ic_dizzy"


def text_size(draw: ImageDraw.ImageDraw, text: str, font) -> Tuple[int, int]:
    bbox = draw.textbbox((0, 0), text, font=font)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def fit_text(draw: ImageDraw.ImageDraw, text: str, font, max_w: int) -> str:
    if not text:
        return ""
    if text_size(draw, text, font)[0] <= max_w:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if text_size(draw, text[:mid] + "…", font)[0] <= max_w:
            lo = mid
        else:
            hi = mid - 1
    return (text[:lo] + "…") if lo > 0 else ""


def draw_wrapped_centered(
    draw: ImageDraw.ImageDraw,
    box: Tuple[int, int, int, int],
    text: str,
    font,
    fill: Tuple[int, int, int, int],
    max_lines: int = 2,
    line_gap: int = 6,
) -> None:
    x0, y0, x1, y1 = box
    max_w = max(40, x1 - x0)
    lines: List[str] = []
    cur = ""
    for ch in text:
        cand = cur + ch
        if text_size(draw, cand, font)[0] <= max_w:
            cur = cand
        else:
            if cur:
                lines.append(cur)
            cur = ch
            if len(lines) >= max_lines - 1:
                break
    rest_start = sum(len(l) for l in lines)
    rem = text[rest_start:]
    if rem:
        lines.append(fit_text(draw, rem, font, max_w))
    if not lines:
        return
    hs = [text_size(draw, l, font)[1] for l in lines]
    total_h = sum(hs) + line_gap * (len(lines) - 1)
    cy = y0 + (y1 - y0 - total_h) // 2
    for l, lh in zip(lines, hs):
        draw_centered_text(draw, (x0, cy, x1, cy + lh), l, font, fill)
        cy += lh + line_gap


def draw_centered_text(
    draw: ImageDraw.ImageDraw,
    box: Tuple[int, int, int, int],
    text: str,
    font,
    fill: Tuple[int, int, int, int],
) -> None:
    x0, y0, x1, y1 = box
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = x0 + (x1 - x0 - tw) // 2 - bbox[0]
    ty = y0 + (y1 - y0 - th) // 2 - bbox[1]
    draw.text((tx, ty), text, font=font, fill=fill)


def draw_alpha_ellipse(
    img: Image.Image,
    bbox: Tuple[int, int, int, int],
    fill: Tuple[int, int, int, int],
    outline: Optional[Tuple[int, int, int, int]] = None,
    width: int = 2,
) -> None:
    """在 RGBA 画布上做真正的半透明椭圆叠加（避免 Pillow Draw 直接覆写 alpha 变白）。"""
    x0, y0, x1, y1 = bbox
    pad = width + 2
    ox, oy = max(0, x0 - pad), max(0, y0 - pad)
    bw, bh = max(1, x1 - x0 + pad * 2), max(1, y1 - y0 + pad * 2)
    layer = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse((x0 - ox, y0 - oy, x1 - ox, y1 - oy), fill=fill, outline=outline, width=width)
    img.alpha_composite(layer, (ox, oy))


def draw_alpha_rrect(
    img: Image.Image,
    bbox: Tuple[int, int, int, int],
    radius: int,
    fill: Tuple[int, int, int, int],
    outline: Optional[Tuple[int, int, int, int]] = None,
    width: int = 2,
) -> None:
    """在 RGBA 画布上做真正的半透明圆角矩形叠加。"""
    x0, y0, x1, y1 = bbox
    pad = width + 2
    ox, oy = max(0, x0 - pad), max(0, y0 - pad)
    bw, bh = max(1, x1 - x0 + pad * 2), max(1, y1 - y0 + pad * 2)
    layer = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
    ImageDraw.Draw(layer).rounded_rectangle((x0 - ox, y0 - oy, x1 - ox, y1 - oy), radius=radius, fill=fill, outline=outline, width=width)
    img.alpha_composite(layer, (ox, oy))


def draw_pill(
    img: Image.Image,
    draw: ImageDraw.ImageDraw,
    x: int,
    y: int,
    text: str,
    font,
    *,
    bg: Tuple[int, int, int, int],
    fg: Tuple[int, int, int, int] = (255, 255, 255, 255),
    outline: Optional[Tuple[int, int, int, int]] = None,
    icon: Optional[str] = None,
    icon_img: Optional[Image.Image] = None,
    icon_sz: int = 16,
    pad_x: int = 11,
    pad_y: int = 5,
) -> int:
    tw, th = text_size(draw, text, font)
    ic_img = icon_img if icon_img is not None else (get_sprite(icon, icon_sz) if icon else None)
    if ic_img is not None and ic_img.size != (icon_sz, icon_sz):
        ic_img = ic_img.resize((icon_sz, icon_sz), Image.Resampling.LANCZOS)
    ic_gap = (icon_sz + 5) if ic_img else 0
    w = pad_x * 2 + ic_gap + tw
    h = max(th + pad_y * 2, (icon_sz + 6) if ic_img else 0)
    r = h // 2
    draw.rounded_rectangle(
        (x, y, x + w, y + h),
        radius=r,
        fill=bg,
        outline=outline,
        width=2 if outline else 0,
    )
    cx = x + pad_x
    if ic_img:
        img.alpha_composite(ic_img, (cx, y + (h - icon_sz) // 2))
        cx += ic_gap
    bbox = draw.textbbox((0, 0), text, font=font)
    ty = y + (h - (bbox[3] - bbox[1])) // 2 - bbox[1]
    draw.text((cx - bbox[0], ty), text, font=font, fill=fg)
    return x + w


# —— 豪华外框聚光底图（6 套主题：经典/道具/大逃杀/炸弹传花/清场/作废） ——
_THEMES = {
    "classic": (
        (40, 25, 16, 255),     # 木底
        (106, 70, 42, 255),    # 木边
        (20, 52, 38),          # 暗底 RGB
        (46, 102, 74),         # 亮心 RGB
        (12, 30, 22, 240),     # 内槽
        (216, 178, 66, 145),   # 金线
    ),
    "item": (
        (32, 20, 48, 255),
        (134, 88, 226, 255),
        (26, 22, 58),
        (68, 48, 128),
        (16, 13, 38, 240),
        (234, 184, 72, 165),
    ),
    "royale": (
        (42, 12, 18, 255),
        (214, 48, 62, 255),
        (44, 14, 22),
        (98, 28, 38),
        (24, 8, 12, 245),
        (248, 166, 62, 180),
    ),
    "bomb": (
        (44, 24, 12, 255),
        (232, 114, 26, 255),
        (46, 24, 14),
        (106, 54, 24),
        (26, 14, 8, 245),
        (255, 202, 72, 180),
    ),
    "sweep": (
        (46, 14, 16, 255),
        (218, 64, 52, 255),
        (52, 16, 20),
        (116, 36, 32),
        (30, 8, 10, 245),
        (250, 176, 56, 185),
    ),
    "void": (
        (16, 26, 48, 255),
        (64, 132, 246, 255),
        (18, 30, 58),
        (38, 68, 128),
        (10, 18, 36, 245),
        (116, 176, 255, 175),
    ),
}


@lru_cache(maxsize=16)
def build_frame_bg(width: int, height: int, theme: str = "classic") -> Image.Image:
    wood, wood_out, dark_rgb, light_rgb, inner_dark, gold = _THEMES.get(theme, _THEMES["classic"])
    img = Image.new("RGBA", (width, height), (14, 16, 22, 255))
    draw = ImageDraw.Draw(img, "RGBA")
    draw.rounded_rectangle((0, 0, width - 1, height - 1), radius=18, fill=wood, outline=wood_out, width=3)

    inset = 8
    fw, fh = width - inset * 2, height - inset * 2
    felt = Image.new("RGBA", (fw, fh), (*dark_rgb, 255))
    fdraw = ImageDraw.Draw(felt, "RGBA")
    cx, cy = fw // 2, int(fh * 0.44)
    steps = 16
    for i in range(steps, 0, -1):
        t = i / steps
        rx, ry = int(fw * 0.78 * t), int(fh * 0.85 * t)
        r = int(dark_rgb[0] + (light_rgb[0] - dark_rgb[0]) * (1 - t))
        g = int(dark_rgb[1] + (light_rgb[1] - dark_rgb[1]) * (1 - t))
        b = int(dark_rgb[2] + (light_rgb[2] - dark_rgb[2]) * (1 - t))
        fdraw.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=(r, g, b, 255))

    mask = Image.new("L", (fw, fh), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, fw - 1, fh - 1), radius=12, fill=255)
    img.paste(felt, (inset, inset), mask)

    draw.rounded_rectangle((inset, inset, width - inset - 1, height - inset - 1), radius=12, outline=inner_dark, width=3)
    gin = inset + 4
    draw.rounded_rectangle((gin, gin, width - gin - 1, height - gin - 1), radius=9, outline=gold, width=2)
    return img


def encode_jpeg(img: Image.Image, quality: int = 90) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


# —— 1) 候场开房海报（880×420） ——
def render_lobby(v: Dict[str, Any]) -> bytes:
    rs = str(v.get("ruleset") or "classic")
    if rs not in _RULESET_META:
        rs = "classic"
    rs_name, rs_icon, rs_bg, rs_out, rs_hint = _RULESET_META[rs]
    img = build_frame_bg(LOBBY_W, LOBBY_H, rs).copy()
    draw = ImageDraw.Draw(img, "RGBA")

    f_title = get_font(30)
    f_badge = get_font(15)
    f_pot = get_font(22)
    f_dog = get_font(18)
    f_name = get_font(15)
    f_sub = get_font(13)

    # 顶栏
    top_ic = get_sprite(rs_icon if rs != "classic" else "ic_trophy", 34)
    if top_ic:
        img.alpha_composite(top_ic, (28, 24))
    title_x = 70 if top_ic else 30
    title_txt = f"赛狗 #{v.get('id', 0)}"
    draw.text((title_x, 24), title_txt, font=f_title, fill=(255, 248, 224, 255))
    tw = text_size(draw, title_txt, f_title)[0]

    px = title_x + tw + 14
    px = draw_pill(
        img, draw, px, 28,
        rs_name, f_badge,
        bg=rs_bg, outline=rs_out,
        icon=rs_icon, icon_sz=15,
    ) + 8
    mode_txt = "全员准备" if v.get("mode") == "ready" else "人齐就跑"
    draw_pill(
        img, draw, px, 28, mode_txt, f_badge,
        bg=(44, 48, 78, 255) if rs == "item" else (34, 68, 56, 255) if rs == "classic" else (58, 28, 36, 255),
        fg=(228, 236, 250, 255),
        outline=(116, 126, 174, 255) if rs == "item" else (86, 148, 120, 255) if rs == "classic" else (168, 92, 102, 255),
    )

    # 右上：入场费 + 奖池 + 人数
    seats = sorted(v.get("seats") or [], key=lambda s: int(s.get("dog", 0)))
    size = max(2, int(v.get("size") or 3))
    cnt_txt = f"{len(seats)}/{size} 人"
    pot_txt = f"奖池 {int(v.get('pot') or 0)}"
    fee_txt = f"入场 {int(v.get('fee') or 0)}"

    cnt_w = text_size(draw, cnt_txt, f_pot)[0] + 24
    pot_w = text_size(draw, pot_txt, f_pot)[0] + 44
    fee_w = text_size(draw, fee_txt, f_badge)[0] + 38
    rx = LOBBY_W - 28
    draw_pill(img, draw, rx - cnt_w, 24, cnt_txt, f_pot, bg=(20, 26, 40, 255), fg=(255, 238, 168, 255), outline=(245, 200, 76, 255), pad_x=12, pad_y=6)
    rx -= cnt_w + 10
    draw_pill(img, draw, rx - pot_w, 24, pot_txt, f_pot, bg=(214, 148, 16, 255), fg=(255, 252, 235, 255), outline=(255, 234, 140, 255), icon="ic_bone", icon_sz=18, pad_x=11, pad_y=6)
    rx -= pot_w + 10
    draw_pill(img, draw, rx - fee_w, 28, fee_txt, f_badge, bg=(42, 46, 74, 255), fg=(244, 236, 210, 255), outline=(122, 130, 178, 255), icon="ic_ticket", icon_sz=15, pad_x=10, pad_y=5)

    # 中间起跑闸门卡区（2~5 槽）
    area_x, area_y, area_w, area_h = 28, 82, LOBBY_W - 56, 246
    draw.rounded_rectangle((area_x, area_y, area_x + area_w, area_y + area_h), radius=14, fill=(14, 19, 30, 255), outline=(72, 82, 114, 255), width=1)

    gap = 14
    card_w = (area_w - 28 - gap * (size - 1)) // size
    card_h = area_h - 28
    cy = area_y + 14

    for idx in range(size):
        cx = area_x + 14 + idx * (card_w + gap)
        if idx < len(seats):
            s = seats[idx]
            dog = int(s.get("dog", 0))
            dc = DOG_COLORS[dog % len(DOG_COLORS)]
            tr_id = str(s.get("petTrait") or "")
            has_pet = bool(clean_text(s.get("petName")))
            # 卡片主体（私宠加醒目金框质感）
            draw.rounded_rectangle(
                (cx, cy, cx + card_w, cy + card_h),
                radius=12,
                fill=(26, 36, 46, 235),
                outline=(248, 196, 68, 245) if has_pet else (*dc, 235),
                width=2,
            )
            # 顶部动物色带
            draw.rounded_rectangle((cx + 2, cy + 2, cx + card_w - 2, cy + 32), radius=10, fill=(*dc, 225))
            draw.rectangle((cx + 2, cy + 20, cx + card_w - 2, cy + 32), fill=(*dc, 225))
            pet_nm = clean_text(s.get("petName"))
            skill_nm = _TRAIT_SKILLS.get(tr_id, "")
            if pet_nm:
                gate_lbl = f"{pet_nm}·{skill_nm}" if skill_nm else pet_nm
            else:
                gate_lbl = f"{dog + 1}号 · {DOG_NAMES[dog % 10]}"
            gate_lbl = fit_text(draw, gate_lbl, f_badge, card_w - 14)
            draw_centered_text(draw, (cx + 4, cy + 2, cx + card_w - 4, cy + 32), gate_lbl, f_badge, (255, 255, 255, 255))

            # 萌宠高清贴图
            sp_sz = 82 if size <= 4 else 70
            sp = get_seat_sprite(s, sp_sz, facing_right=True)
            if sp:
                sx = cx + (card_w - sp_sz) // 2
                sy = cy + 42
                draw.ellipse((sx + 10, sy + sp_sz - 12, sx + sp_sz - 10, sy + sp_sz + 2), fill=(0, 0, 0, 90))
                img.alpha_composite(sp, (sx, sy))

            # 玩家名
            pname = fit_text(draw, clean_text(s.get("name"), "玩家"), f_dog if size <= 3 else f_name, card_w - 16)
            draw_centered_text(draw, (cx + 6, cy + 132, cx + card_w - 6, cy + 162), pname, f_dog if size <= 3 else f_name, (255, 250, 236, 255))

            # 底部状态 / 私宠特性大招胶囊
            if v.get("mode") == "ready":
                rd = bool(s.get("ready"))
                pill_txt = "已准备" if rd else "待准备"
                pw = text_size(draw, pill_txt, f_sub)[0] + 22
                draw_pill(
                    img, draw, cx + (card_w - pw) // 2, cy + card_h - 36,
                    pill_txt, f_sub,
                    bg=(24, 168, 96, 255) if rd else (46, 56, 74, 255),
                    fg=(255, 255, 255, 255) if rd else (188, 200, 218, 255),
                    outline=(68, 212, 134, 255) if rd else (86, 98, 122, 255),
                    pad_x=11, pad_y=4,
                )
            elif skill_nm:
                t_ic = _TRAIT_ICONS.get(tr_id)
                tag_txt = fit_text(draw, f"特性·{skill_nm}", f_sub, card_w - 36)
                pw = text_size(draw, tag_txt, f_sub)[0] + (36 if t_ic else 20)
                draw_pill(
                    img, draw, cx + (card_w - pw) // 2, cy + card_h - 36,
                    tag_txt, f_sub,
                    bg=(54, 40, 14, 255), fg=(255, 226, 118, 255), outline=(242, 184, 48, 255),
                    icon=t_ic, icon_sz=14, pad_x=9, pad_y=4,
                )
            else:
                tag_txt = "已就位"
                pw = text_size(draw, tag_txt, f_sub)[0] + 22
                draw_pill(img, draw, cx + (card_w - pw) // 2, cy + card_h - 36, tag_txt, f_sub, bg=(38, 52, 68, 255), fg=(232, 240, 250, 255), outline=(*dc, 255), pad_x=11, pad_y=4)
        else:
            draw.rounded_rectangle(
                (cx, cy, cx + card_w, cy + card_h),
                radius=12,
                fill=(20, 26, 38, 255),
                outline=(84, 96, 124, 255),
                width=2,
            )
            pcx, pcy = cx + card_w // 2, cy + 84
            draw.ellipse((pcx - 24, pcy - 24, pcx + 24, pcy + 24), fill=(32, 42, 60, 255), outline=(92, 108, 138, 255), width=2)
            draw.rounded_rectangle((pcx - 11, pcy - 2, pcx + 11, pcy + 2), radius=2, fill=(180, 194, 214, 255))
            draw.rounded_rectangle((pcx - 2, pcy - 11, pcx + 2, pcy + 11), radius=2, fill=(180, 194, 214, 255))
            draw_centered_text(draw, (cx, cy + 126, cx + card_w, cy + 158), "等待入座", f_name, (198, 210, 226, 255))
            draw_centered_text(draw, (cx, cy + 158, cx + card_w, cy + 184), f"闸门 #{idx + 1}", f_sub, (132, 146, 168, 255))

    # 底部奖金分配与玩法说明条
    fy = 342
    draw.rounded_rectangle((28, fy, LOBBY_W - 28, fy + 52), radius=12, fill=(14, 20, 32, 255), outline=(66, 78, 106, 255), width=1)
    bx = 44
    draw.text((bx, fy + 16), "奖金分配", font=f_badge, fill=(224, 214, 184, 255))
    bx += text_size(draw, "奖金分配", f_badge)[0] + 14

    full_pot = int(v.get("fee") or 0) * size
    if rs == "royale":
        lbl = f"吃鸡独吞 {full_pot}骨头 (100%)" if full_pot > 0 else "吃鸡独吞 100%"
        bx = draw_pill(
            img, draw, bx, fy + 11, lbl, f_sub,
            bg=(128, 26, 36, 255), fg=(255, 232, 148, 255), outline=(248, 178, 66, 255),
            icon="ic_skull", icon_sz=15, pad_x=10, pad_y=4,
        ) + 8
    else:
        prizes_map = {2: [100], 3: [70, 30], 4: [60, 30, 10], 5: [50, 30, 20]}
        pcts = prizes_map.get(size, [100])
        amts = [int(full_pot * p // 100) for p in pcts]
        if amts:
            amts[0] += full_pot - sum(amts)
        m_icons = ["ic_m1", "ic_m2", "ic_m3"]
        for k, (pct, amt) in enumerate(zip(pcts, amts)):
            lbl = f"{amt}骨头 ({pct}%)" if full_pot > 0 else f"{pct}%"
            bx = draw_pill(
                img, draw, bx, fy + 11, lbl, f_sub,
                bg=(78, 60, 20, 255) if k == 0 else (34, 42, 60, 255),
                fg=(255, 232, 142, 255) if k == 0 else (222, 230, 242, 255),
                outline=(192, 152, 48, 255) if k == 0 else (76, 88, 118, 255),
                icon=m_icons[k] if k < 3 else None, icon_sz=15, pad_x=9, pad_y=4,
            ) + 8

    hw = text_size(draw, rs_hint, f_sub)[0]
    draw.text((LOBBY_W - 44 - hw, fy + 18), rs_hint, font=f_sub, fill=(196, 210, 224, 215))

    return encode_jpeg(img, quality=91)


# —— 2) 赛场舞台静态背景构建（支持 6 大赛场天气视觉皮肤！） ——
class TrackLayout:
    def __init__(self, w: int, h: int, n_lanes: int):
        self.w = w
        self.h = h
        self.n_lanes = max(2, n_lanes)
        self.hud_y = 10
        self.hud_h = int(h * 0.125)
        self.track_x = 16
        self.track_w = w - 32
        self.track_y = self.hud_y + self.hud_h + 8
        self.track_h = int(h * 0.635)
        self.grass_h = 12
        self.inner_y = self.track_y + self.grass_h
        self.inner_h = self.track_h - self.grass_h * 2
        self.lane_h = self.inner_h / self.n_lanes
        self.gate_w = int(w * 0.145)
        self.fin_w = 12
        self.fin_x = self.track_x + self.track_w - 22
        self.run_x0 = self.track_x + self.gate_w + 18
        self.run_x1 = self.fin_x - 16
        self.feed_y = self.track_y + self.track_h + 8
        self.feed_h = h - self.feed_y - 10


_WEATHER_TRACK_COLORS = {
    # (跑道暗条, 跑道亮条, 草皮/边缘1, 草皮/边缘2, 护栏色, 分道线色)
    "sunny": ((196, 134, 76, 255), (204, 141, 82, 255), (62, 166, 98, 255), (52, 148, 86, 255), (248, 250, 252, 255), (255, 255, 255, 130)),
    "ice":   ((126, 178, 216, 255), (144, 194, 228, 255), (206, 232, 248, 255), (186, 218, 240, 255), (240, 250, 255, 255), (255, 255, 255, 168)),
    "storm": ((104, 84, 68, 255), (114, 92, 74, 255), (34, 72, 66, 255), (28, 60, 56, 255), (176, 192, 214, 255), (210, 224, 242, 118)),
    "wind":  ((194, 152, 92, 255), (206, 164, 102, 255), (146, 122, 68, 255), (132, 108, 58, 255), (244, 234, 204, 255), (255, 246, 220, 128)),
    "lava":  ((74, 46, 48, 255), (86, 52, 54, 255), (228, 82, 28, 255), (196, 52, 18, 255), (255, 176, 62, 255), (255, 160, 88, 126)),
    "neon":  ((32, 26, 66, 255), (40, 32, 82, 255), (86, 42, 164, 255), (62, 28, 128, 255), (72, 232, 255, 255), (138, 220, 255, 148)),
}


def build_track_backdrop(v: Dict[str, Any], w: int, h: int) -> Tuple[Image.Image, TrackLayout, List[Dict[str, Any]]]:
    seats = sorted(v.get("seats") or [], key=lambda s: int(s.get("dog", 0)))
    lay = TrackLayout(w, h, len(seats))
    rs = str(v.get("ruleset") or "classic")
    weather = str(v.get("weather") or "sunny")
    if weather not in _WEATHER_TRACK_COLORS:
        weather = "sunny"
    c_t1, c_t2, c_g1, c_g2, c_rail, c_lane = _WEATHER_TRACK_COLORS[weather]

    # 深色体育场外底
    outer_fill = (
        (28, 22, 48, 255) if rs == "item"
        else (38, 16, 22, 255) if rs == "royale"
        else (40, 24, 14, 255) if rs == "bomb"
        else (24, 28, 42, 255)
    )
    outer_line = (
        (142, 98, 232, 230) if rs == "item"
        else (218, 56, 70, 235) if rs == "royale"
        else (236, 124, 34, 235) if rs == "bomb"
        else (92, 110, 148, 220)
    )
    img = Image.new("RGBA", (w, h), (18, 22, 32, 255))
    draw = ImageDraw.Draw(img, "RGBA")
    draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=16, fill=outer_fill, outline=outer_line, width=2)

    # 赛场主体（按天气换皮）
    tf = Image.new("RGBA", (lay.track_w, lay.track_h), c_t1)
    td = ImageDraw.Draw(tf, "RGBA")
    stripe = max(24, lay.track_w // 14)
    for sx in range(0, lay.track_w, stripe * 2):
        td.rectangle((sx, lay.grass_h, sx + stripe, lay.track_h - lay.grass_h), fill=c_t2)
    g_st = 22
    for sx in range(0, lay.track_w, g_st * 2):
        td.rectangle((sx, 0, sx + g_st, lay.grass_h), fill=c_g1)
        td.rectangle((sx + g_st, 0, sx + g_st * 2, lay.grass_h), fill=c_g2)
        td.rectangle((sx, lay.track_h - lay.grass_h, sx + g_st, lay.track_h), fill=c_g1)
        td.rectangle((sx + g_st, lay.track_h - lay.grass_h, sx + g_st * 2, lay.track_h), fill=c_g2)
    # 上下护栏
    td.rectangle((0, lay.grass_h - 3, lay.track_w, lay.grass_h + 1), fill=c_rail)
    td.rectangle((0, lay.track_h - lay.grass_h - 1, lay.track_w, lay.track_h - lay.grass_h + 3), fill=c_rail)

    # 25% / 50% / 75% 里程虚线刻度（极地冰面用深冰蓝提升对比度）
    f_mk = get_font(max(10, int(w * 0.015)))
    mk_line = (24, 62, 108, 128) if weather == "ice" else (255, 255, 255, 92)
    mk_txt = (20, 54, 96, 210) if weather == "ice" else (255, 255, 255, 165)
    for pct in (0.25, 0.50, 0.75):
        mx = int((lay.run_x0 - lay.track_x) + (lay.run_x1 - lay.run_x0) * pct)
        for dy in range(lay.grass_h + 4, lay.track_h - lay.grass_h - 4, 10):
            td.line((mx, dy, mx, min(dy + 5, lay.track_h - lay.grass_h - 4)), fill=mk_line, width=1)
        td.text((mx + 3, lay.grass_h + 3), f"{int(pct * 100)}%", font=f_mk, fill=mk_txt)

    # 分道白/霓虹虚线
    for i in range(1, len(seats)):
        ly = int(lay.grass_h + i * lay.lane_h)
        for dx in range(lay.gate_w, lay.track_w - 10, 16):
            td.line((dx, ly, min(dx + 8, lay.track_w - 10), ly), fill=c_lane, width=2)

    # 黑白格子终点线
    fx = lay.fin_x - lay.track_x
    sq = 6
    for row_y in range(lay.grass_h + 2, lay.track_h - lay.grass_h - 2, sq):
        alt = ((row_y - lay.grass_h) // sq) % 2
        for col in range(2):
            c = (255, 255, 255, 240) if (alt + col) % 2 == 0 else (24, 24, 28, 240)
            td.rectangle((fx + col * sq, row_y, fx + (col + 1) * sq, min(row_y + sq, lay.track_h - lay.grass_h - 2)), fill=c)

    # 左侧起跑闸门 + 编号 + 玩家名 + 私宠名与特性简称
    f_no = get_font(max(12, int(w * 0.018)))
    f_gate = get_font(max(12, int(w * 0.0185)))
    for i, s in enumerate(seats):
        dog = int(s.get("dog", 0))
        dc = DOG_COLORS[dog % len(DOG_COLORS)]
        y0 = int(lay.grass_h + i * lay.lane_h)
        y1 = int(lay.grass_h + (i + 1) * lay.lane_h)
        td.rectangle((0, y0, lay.gate_w, y1), fill=(20, 22, 34, 196))
        td.rectangle((lay.gate_w - 4, y0, lay.gate_w, y1), fill=(*dc, 255))
        if i > 0:
            td.line((0, y0, lay.gate_w, y0), fill=(255, 255, 255, 50), width=1)
        bx, by = 7, (y0 + y1) // 2 - 11
        td.rounded_rectangle((bx, by, bx + 22, by + 22), radius=5, fill=(*dc, 255))
        draw_centered_text(td, (bx, by, bx + 22, by + 22), str(dog + 1), f_no, (255, 255, 255, 255))
        pname = fit_text(td, clean_text(s.get("name"), "玩家"), f_gate, lay.gate_w - 38)
        pet_nm = clean_text(s.get("petName"))
        if pet_nm and (y1 - y0) >= 42:
            f_pet = get_font(max(10, int(w * 0.0135)))
            pet_fit = fit_text(td, pet_nm, f_pet, lay.gate_w - 38)
            bb1 = td.textbbox((0, 0), pname, font=f_gate)
            bb2 = td.textbbox((0, 0), pet_fit, font=f_pet)
            h1, h2 = bb1[3] - bb1[1], bb2[3] - bb2[1]
            top_y = (y0 + y1 - (h1 + h2 + 4)) // 2
            td.text((34 - bb1[0], top_y - bb1[1]), pname, font=f_gate, fill=(255, 255, 255, 245))
            td.text((34 - bb2[0], top_y + h1 + 4 - bb2[1]), pet_fit, font=f_pet, fill=(255, 224, 118, 245))
        else:
            bbox = td.textbbox((0, 0), pname, font=f_gate)
            ty = (y0 + y1 - (bbox[3] - bbox[1])) // 2 - bbox[1]
            td.text((34 - bbox[0], ty), pname, font=f_gate, fill=(255, 255, 255, 245))

    mask = Image.new("L", (lay.track_w, lay.track_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, lay.track_w - 1, lay.track_h - 1), radius=14, fill=255)
    img.paste(tf, (lay.track_x, lay.track_y), mask)
    draw.rounded_rectangle((lay.track_x, lay.track_y, lay.track_x + lay.track_w, lay.track_y + lay.track_h), radius=14, outline=(255, 255, 255, 58), width=2)

    return img, lay, seats


def _event_palette(ev: Dict[str, Any]) -> Tuple[Tuple[int, int, int, int], Tuple[int, int, int, int]]:
    """返回 (快讯条背景色, 标题胶囊色)。"""
    kind = str(ev.get("kind") or "")
    fx = str(ev.get("fx") or "")
    if kind == "trait" or ev.get("trait"):
        return (44, 32, 10, 246), (232, 166, 20, 255)
    if kind == "weather":
        return (22, 46, 76, 242), (46, 142, 232, 255)
    if kind == "void":
        return (28, 52, 108, 238), (47, 124, 246, 255)
    if is_out_ev(ev) or fx in ("bomb", "hotpotato") or kind in ("royale", "bomb"):
        return (94, 24, 34, 242), (220, 44, 58, 255)
    if fx == "mirror":
        return (54, 28, 86, 242), (168, 92, 246, 255)
    if fx == "star":
        return (76, 36, 98, 242), (236, 94, 162, 255)
    if fx in ("rewind", "equalize"):
        return (18, 62, 82, 242), (22, 174, 206, 255)
    if fx == "shield" or ev.get("shielded"):
        return (18, 72, 62, 238), (18, 178, 128, 255)
    if fx == "freeze":
        return (20, 62, 102, 238), (34, 148, 236, 255)
    if fx in ("swap", "shuffle", "ufo", "chain"):
        return (58, 32, 108, 238), (132, 84, 244, 255)
    if fx == "reverse" or kind == "reverse":
        return (86, 26, 68, 238), (214, 51, 108, 255)
    if fx in ("boost", "magnet", "vampire", "ghost") or kind == "boost":
        return (84, 56, 16, 238), (238, 144, 14, 255)
    return (74, 52, 20, 238), (214, 126, 18, 255)


def _has_active_shield(active: Sequence[Dict[str, Any]], dog: int, t: float) -> bool:
    until = 0.0
    for e in active:
        if int(e.get("actor", -1)) == dog and e.get("fx") == "shield":
            if e.get("shielded"):
                until = 0.0
            else:
                until = max(until, float(e.get("at", 0)) + 6800.0)
    return t < until


def _has_active_mirror(active: Sequence[Dict[str, Any]], dog: int, t: float) -> bool:
    until = 0.0
    for e in active:
        if int(e.get("actor", -1)) == dog and e.get("fx") == "mirror":
            if e.get("shielded"):
                until = 0.0
            else:
                until = max(until, float(e.get("at", 0)) + 7200.0)
    return t < until


def _draw_weather_particles(draw: ImageDraw.ImageDraw, lay: TrackLayout, weather: str, frame_idx: int) -> None:
    """绘制轻量级动态天气粒子（雨丝/飘雪/疾风/火星/霓虹扫线），不拖慢 GIF 且氛围感极强。"""
    x0, y0 = lay.track_x + lay.gate_w + 6, lay.inner_y + 4
    x1, y1 = lay.fin_x - 6, lay.inner_y + lay.inner_h - 4
    span_x, span_y = max(40, x1 - x0), max(40, y1 - y0)
    if weather == "storm":
        for k in range(18):
            rx = x0 + ((k * 47 + frame_idx * 19) % span_x)
            ry = y0 + ((k * 31 + frame_idx * 23) % span_y)
            draw.line((rx, ry, rx - 8, ry + 14), fill=(190, 220, 255, 130), width=1)
    elif weather == "ice":
        for k in range(16):
            sx = x0 + ((k * 53 + frame_idx * 11) % span_x)
            sy = y0 + ((k * 29 + frame_idx * 7) % span_y)
            draw.ellipse((sx - 2, sy - 2, sx + 2, sy + 2), fill=(255, 255, 255, 190))
    elif weather == "wind":
        for k in range(9):
            wx = x0 + ((k * 71 + frame_idx * 34) % span_x)
            wy = y0 + int(((k + 0.5) / 9.0) * span_y)
            draw.line((wx, wy, min(x1, wx + 28), wy), fill=(255, 248, 218, 128), width=2)
    elif weather == "lava":
        for k in range(12):
            lx = x0 + ((k * 61 + frame_idx * 9) % span_x)
            ly = y1 - ((k * 23 + frame_idx * 11) % span_y)
            draw.ellipse((lx - 2, ly - 2, lx + 2, ly + 2), fill=(255, 152, 42, 200))
    elif weather == "neon":
        sx = x0 + ((frame_idx * 26) % span_x)
        draw.line((sx, y0, sx, y1), fill=(92, 232, 255, 76), width=2)


def render_race_frame(
    backdrop: Image.Image,
    lay: TrackLayout,
    seats: Sequence[Dict[str, Any]],
    v: Dict[str, Any],
    t_ms: float,
    frame_idx: int = 0,
    banner_text: Optional[str] = None,
    slowmo: bool = False,
) -> Image.Image:
    """绘制比赛任一时刻 t_ms 的单帧满幅实况画面。"""
    w, h = lay.w, lay.h
    rs = str(v.get("ruleset") or "classic")
    if rs not in _RULESET_META:
        rs = "classic"
    rs_name, rs_icon, rs_bg, _, rs_hint = _RULESET_META[rs]
    is_item = rs == "item"
    weather = str(v.get("weather") or "sunny")
    events: List[Dict[str, Any]] = v.get("events") or []
    boxes: List[Dict[str, Any]] = v.get("boxes") or []
    traps: List[Dict[str, Any]] = v.get("traps") or []
    gates: List[Dict[str, Any]] = v.get("gates") or []
    lava_tr: List[List[float]] = v.get("lava") or []
    bomb_log: List[Dict[str, Any]] = v.get("bombLog") or []
    plan: Dict[str, List[float]] = v.get("plan") or {}
    tracks: Dict[str, List[List[float]]] = v.get("tracks") or {}
    order: List[int] = v.get("order") or []
    end_ms = max(3000.0, float((v.get("endAt") or 0) - (v.get("startAt") or 0)))

    active = [e for e in events if t_ms >= float(e.get("at", 0))]
    void_ev = next((e for e in active if e.get("kind") == "void"), None)

    shake_x = 0
    for e in reversed(active):
        age = t_ms - float(e.get("at", 0))
        if 0 <= age < 450 and (is_out_ev(e) or e.get("kind") == "void" or e.get("fx") in ("bomb", "shuffle", "drop", "rewind", "ufo", "tornado")):
            shake_x = 5 if (frame_idx % 2 == 0) else -5
            break

    img = backdrop.copy()
    if shake_x != 0:
        shifted = Image.new("RGBA", (w, h), (18, 22, 32, 255))
        shifted.paste(img, (shake_x, 0))
        img = shifted
    draw = ImageDraw.Draw(img, "RGBA")

    # 天气动态粒子
    if not banner_text:
        _draw_weather_particles(draw, lay, weather, frame_idx)

    # 计算每只动物的位置与状态
    pos_list: List[Dict[str, Any]] = []
    pos_by_dog: Dict[int, Dict[str, Any]] = {}
    for i, s in enumerate(seats):
        dog = int(s.get("dog", 0))
        dk = str(dog)
        tr = tracks.get(dk) or tracks.get(dog)  # type: ignore[arg-type]
        cp = plan.get(dk) or plan.get(dog)      # type: ignore[arg-type]
        ko_ev = next((e for e in active if is_out_ev(e) and dog in (e.get("targets") or [])), None)
        eff_t = min(t_ms, float(void_ev["at"])) if void_ev else (min(t_ms, float(ko_ev["at"])) if ko_ev else t_ms)
        p = sample_pos(tr, cp, max(0.0, eff_t))
        prev_p = sample_pos(tr, cp, max(0.0, eff_t - 150.0)) if eff_t > 150 else 0.0
        fin_at = float(tr[-1][0]) if tr else (float(cp[-1]) if cp else end_ms)
        dx = int(lay.run_x0 + (lay.run_x1 - lay.run_x0) * p)
        dy = int(lay.inner_y + (i + 0.5) * lay.lane_h)
        rec = {
            "lane": i, "seat": s, "dog": dog, "p": p, "prev_p": prev_p,
            "eff_t": eff_t, "fin_at": fin_at, "ko_ev": ko_ev, "dx": dx, "dy": dy,
        }
        pos_list.append(rec)
        pos_by_dog[dog] = rec

    alive_pos = sorted([x for x in pos_list if not x["ko_ev"]], key=lambda x: (-x["p"], x["fin_at"]))
    lead_p = alive_pos[0]["p"] if alive_pos else 0.0
    close_battle = len(alive_pos) >= 2 and lead_p >= 0.72 and (alive_pos[0]["p"] - alive_pos[1]["p"]) < 0.08
    last_alive_dog = alive_pos[-1]["dog"] if len(alive_pos) >= 2 else -1

    # —— 大逃杀 2 人局：滚烫死神岩浆激光墙 ——
    if rs == "royale" and lava_tr and t_ms > 1800:
        lp = sample_pos(lava_tr, None, t_ms)
        if lp > 0.01:
            lx = int(lay.run_x0 + (lay.run_x1 - lay.run_x0) * lp)
            x_start = lay.track_x + lay.gate_w
            if lx > x_start + 4:
                draw_alpha_rrect(
                    img, (x_start, lay.inner_y, lx, lay.inner_y + lay.inner_h),
                    radius=4, fill=(232, 48, 28, 128), outline=(255, 168, 52, 235), width=2,
                )
                draw.line((lx, lay.inner_y, lx, lay.inner_y + lay.inner_h), fill=(255, 224, 96, 255), width=3)

    # —— 大逃杀 3~5 人局：血红死神处决警戒线 ——
    royale_warn_active = False
    if rs == "royale" and gates:
        for g in gates:
            gp = float(g.get("p", 0.5))
            gx = int(lay.run_x0 + (lay.run_x1 - lay.run_x0) * gp)
            warn_at = float(g.get("warnAt") or 0)
            kill_at = float(g.get("at") or 0)
            done_g = kill_at > 0 and t_ms >= kill_at
            warning = (not done_g) and warn_at > 0 and t_ms >= warn_at
            if warning:
                royale_warn_active = True
            line_col = (130, 52, 58, 130) if done_g else ((255, 236, 92, 245) if (warning and frame_idx % 2 == 0) else (238, 38, 54, 245))
            draw.line((gx, lay.inner_y, gx, lay.inner_y + lay.inner_h), fill=line_col, width=3 if warning else 2)
            sk = get_sprite("ic_skull", 18)
            if sk:
                img.alpha_composite(sk, (gx - 9, lay.inner_y + 2))

    # 终盘冲刺 / 慢镜绝杀光框
    if slowmo and not void_ev:
        glow = (255, 220, 72, 250) if frame_idx % 2 == 0 else (255, 58, 86, 250)
        draw.rounded_rectangle((lay.track_x, lay.track_y, lay.track_x + lay.track_w, lay.track_y + lay.track_h), radius=14, outline=glow, width=4)
    elif not void_ev and t_ms > 0 and 0.76 <= lead_p < 1.0:
        glow = (255, 86, 68, 240) if frame_idx % 2 == 0 else (255, 168, 52, 225)
        draw.rounded_rectangle((lay.track_x, lay.track_y, lay.track_x + lay.track_w, lay.track_y + lay.track_h), radius=14, outline=glow, width=3)
    elif void_ev:
        draw.rounded_rectangle((lay.track_x, lay.track_y, lay.track_x + lay.track_w, lay.track_y + lay.track_h), radius=14, outline=(72, 142, 255, 240), width=3)

    # —— 顶部直播计分板 ——
    f_hud = get_font(max(14, int(w * 0.021)))
    f_sm = get_font(max(12, int(w * 0.0165)))
    f_xs = get_font(max(11, int(w * 0.0145)))

    draw.rounded_rectangle((lay.track_x, lay.hud_y, lay.track_x + lay.track_w, lay.hud_y + lay.hud_h), radius=12, fill=(14, 18, 28, 225), outline=(255, 255, 255, 42), width=1)
    hx = lay.track_x + 10
    hy = lay.hud_y + (lay.hud_h - 28) // 2
    title_str = f"#{v.get('id', 0)} {rs_name}"
    hx = draw_pill(img, draw, hx, hy, title_str, f_sm, bg=rs_bg, icon=rs_icon, icon_sz=14, pad_x=8, pad_y=4) + 6

    # 本局天气胶囊
    if weather in _WEATHER_META:
        w_nm, w_ic, w_bg = _WEATHER_META[weather]
        hx = draw_pill(img, draw, hx, hy, w_nm, f_xs, bg=w_bg, icon=w_ic, icon_sz=13, pad_x=7, pad_y=4) + 6

    # 赛段状态胶囊
    if banner_text:
        stage_txt, stage_bg = "准备发车", (54, 124, 236, 230)
    elif void_ev:
        stage_txt, stage_bg = "比赛中止", (47, 124, 246, 235)
    elif slowmo:
        stage_txt, stage_bg = "慢镜绝杀!", (224, 42, 62, 250)
    elif lead_p >= 1.0:
        stage_txt, stage_bg = "冲线定格!", (226, 152, 16, 240)
    elif royale_warn_active:
        stage_txt, stage_bg = "死神警报!", (226, 36, 52, 245)
    elif lead_p >= 0.72:
        stage_txt, stage_bg = ("贴身肉搏!" if close_battle else "终极冲刺!"), (224, 54, 68, 240)
    elif lead_p >= 0.28:
        stage_txt, stage_bg = ("24神装乱斗" if is_item else "大逃杀厮杀" if rs == "royale" else "炸弹狂飙" if rs == "bomb" else "中盘群戏"), (218, 128, 18, 235)
    else:
        stage_txt, stage_bg = "起步抢位", (48, 118, 214, 225)
    hx = draw_pill(img, draw, hx, hy, stage_txt, f_sm, bg=stage_bg, pad_x=8, pad_y=4) + 6

    # 右侧计时器
    clock_str = f"{max(0.0, min(end_ms, t_ms)) / 1000.0:.1f}s"
    clk_w = text_size(draw, clock_str, f_hud)[0] + 38
    clk_x = lay.track_x + lay.track_w - 10 - clk_w
    draw_pill(
        img, draw, clk_x, lay.hud_y + (lay.hud_h - 30) // 2, clock_str, f_hud,
        bg=(32, 40, 58, 255), fg=(255, 232, 134, 255), outline=(88, 102, 138, 255), icon="ic_clock", icon_sz=15, pad_x=8, pad_y=4,
    )

    if not banner_text:
        for rank_i, item in enumerate(alive_pos[:3]):
            if hx > clk_x - 96:
                break
            nm = fit_text(draw, clean_text(item["seat"].get("name"), "玩家"), f_xs, 52)
            r_bg = (224, 166, 24, 255) if rank_i == 0 else (38, 46, 66, 255)
            r_fg = (32, 20, 4, 255) if rank_i == 0 else (232, 238, 248, 255)
            r_ic = get_seat_sprite(item["seat"], 15, facing_right=True)
            hx = draw_pill(
                img, draw, hx, hy + 1, f"{rank_i + 1}.{nm}", f_xs,
                bg=r_bg, fg=r_fg, outline=(255, 224, 108, 255) if rank_i == 0 else (84, 96, 128, 255),
                icon_img=r_ic, icon_sz=15, pad_x=6, pad_y=3,
            ) + 4

    lane_by_dog = {int(s["dog"]): idx for idx, s in enumerate(seats)}
    out_dogs = {x["dog"] for x in pos_list if x["ko_ev"] and not void_ev and (t_ms - float(x["ko_ev"].get("at", 0))) >= 360}

    # —— 道具赛 4 排发光问号箱 & 紫金超级盲盒 ——
    if is_item and boxes:
        box_sz = max(20, min(26, int(lay.lane_h * 0.44)))
        bob = 2 if (frame_idx % 4) < 2 else -2
        for b in boxes:
            bdog = int(b.get("dog", -1))
            if bdog not in lane_by_dog or bdog in out_dogs:
                continue
            li = lane_by_dog[bdog]
            bx = int(lay.run_x0 + (lay.run_x1 - lay.run_x0) * float(b.get("p", 0)))
            by = int(lay.inner_y + (li + 0.5) * lay.lane_h)
            bat = float(b.get("at", 0))
            is_gold = bool(b.get("golden"))
            if bat > 0 and t_ms >= bat:
                age = t_ms - bat
                if age < 560:
                    prog = age / 560.0
                    pop_sz = int(box_sz * (1.08 + 0.48 * math.sin(prog * math.pi)))
                    ic_name = EMOJI_TO_ICON.get(str(b.get("item") or ""), "ic_sparkle")
                    pop_sp = get_sprite(ic_name, pop_sz)
                    if pop_sp:
                        img.alpha_composite(pop_sp, (bx - pop_sz // 2, int(by - pop_sz // 2 - prog * 22)))
            else:
                half = box_sz // 2
                if is_gold:
                    bg_b = (154, 62, 238, 248) if frame_idx % 2 == 0 else (218, 146, 22, 248)
                    draw.rounded_rectangle((bx - half - 1, by - half - 1 + bob, bx + half + 1, by + half + 1 + bob), radius=7, fill=bg_b, outline=(255, 238, 128, 255), width=2)
                    q_sp = get_sprite("ic_diamond", max(14, box_sz - 6))
                else:
                    draw.rounded_rectangle((bx - half, by - half + bob, bx + half, by + half + bob), radius=6, fill=(248, 186, 24, 245), outline=(255, 244, 186, 255), width=2)
                    q_sp = get_sprite("ic_box", max(12, box_sz - 8))
                if q_sp:
                    img.alpha_composite(q_sp, (bx - q_sp.width // 2, by - q_sp.height // 2 + bob))

    # —— 赛道实体陷阱（地上香蕉皮 / 冰霜地雷） ——
    if traps and not void_ev:
        tr_sz = max(18, min(24, int(lay.lane_h * 0.40)))
        for tr in traps:
            tdog = int(tr.get("dog", -1))
            if tdog not in lane_by_dog or tdog in out_dogs:
                continue
            tat = float(tr.get("at", 0))
            hit_at = float(tr.get("hitAt") or 0)
            if t_ms < tat or (hit_at > 0 and t_ms >= hit_at):
                continue
            li = lane_by_dog[tdog]
            tx = int(lay.run_x0 + (lay.run_x1 - lay.run_x0) * float(tr.get("p", 0)))
            ty = int(lay.inner_y + (li + 0.5) * lay.lane_h)
            is_ice_tr = tr.get("kind") == "icemine"
            ring_c = (86, 204, 255, 220) if is_ice_tr else (255, 224, 62, 220)
            draw_alpha_ellipse(img, (tx - tr_sz // 2 - 2, ty - tr_sz // 2 + 2, tx + tr_sz // 2 + 2, ty + tr_sz // 2 + 2), fill=(*ring_c[:3], 64), outline=ring_c, width=2)
            tr_sp = get_sprite("ic_icemine" if is_ice_tr else "ic_banana", tr_sz)
            if tr_sp:
                img.alpha_composite(tr_sp, (tx - tr_sz // 2, ty - tr_sz // 2))

    # —— 命运锁链红光连线（连接施法者与绑定头名） ——
    for e in active:
        if e.get("fx") == "chain" and 0 <= t_ms - float(e.get("at", 0)) < 2500:
            a_rec = pos_by_dog.get(int(e.get("actor", -1)))
            tgts = e.get("targets") or []
            t_rec = pos_by_dog.get(int(tgts[0])) if tgts else None
            if a_rec and t_rec and not a_rec["ko_ev"] and not t_rec["ko_ev"]:
                draw.line((a_rec["dx"], a_rec["dy"], t_rec["dx"], t_rec["dy"]), fill=(255, 72, 118, 225), width=4)
                draw.line((a_rec["dx"], a_rec["dy"], t_rec["dx"], t_rec["dy"]), fill=(255, 224, 152, 240), width=1)

    # —— 查找当前炸弹持有人与剩余读秒（炸弹传花赛 / 定时热山芋通用） ——
    active_bomb: Optional[Dict[str, Any]] = None
    for b in bomb_log:
        if float(b.get("from", 0)) <= t_ms < float(b.get("to", 0)):
            active_bomb = b
            break

    # —— 参赛动物与全特效渲染 ——
    dog_base_sz = max(32, min(46, int(lay.lane_h * 0.72)))
    f_tag = get_font(max(10, int(w * 0.0145)))
    rainbow_cols = [
        (255, 72, 72, 245), (255, 156, 36, 245), (255, 226, 56, 245),
        (56, 222, 122, 245), (56, 178, 255, 245), (178, 92, 255, 245),
    ]

    for x in pos_list:
        dog = x["dog"]
        p = x["p"]
        ko_ev = x["ko_ev"]
        dx = x["dx"]
        dy = x["dy"]

        # 淘汰真消失演出
        if ko_ev and not void_ev:
            age = t_ms - float(ko_ev.get("at", 0))
            fx = str(ko_ev.get("fx") or "eaten")
            badge = clean_text(ko_ev.get("badge"), "淘汰")
            if age < 650:
                prog = max(0.0, min(1.0, age / 650.0))
                scale = max(0.18, 1.0 - prog * 0.85)
                sp_sz = max(10, int(dog_base_sz * scale))
                sp = get_seat_sprite(x["seat"], sp_sz, facing_right=(fx != "flee"))
                if sp:
                    ox, oy = 0, 0
                    if fx == "fly":
                        ox, oy = int(prog * 44), -int(prog * 38)
                        sp = sp.rotate(int(prog * 360), expand=False)
                    elif fx == "drop":
                        sp = sp.rotate(-int(prog * 420), expand=False)
                        bh_r = max(4, int(20 * (1.0 - prog * 0.3)))
                        draw.ellipse((dx - bh_r, dy - bh_r // 2, dx + bh_r, dy + bh_r // 2), fill=(18, 10, 32, 235), outline=(146, 98, 255, 230), width=2)
                    elif fx == "flee":
                        ox, oy = -int(prog * 34), -int(prog * 22)
                    else:
                        draw.ellipse((dx - 22, dy - 22, dx + 22, dy + 22), fill=(224, 48, 56, int(190 * (1 - prog))))
                    img.alpha_composite(sp, (dx + ox - sp.width // 2, dy + oy - sp.height // 2))
            else:
                mark_ic = get_sprite("ic_blackhole" if fx == "drop" else "ic_skull" if ko_ev.get("kind") == "royale" else "ic_puff", 22)
                if mark_ic:
                    img.alpha_composite(mark_ic, (dx - 11, dy - 11))
            tag_str = f"已消失·{badge}"
            tw_t = text_size(draw, tag_str, f_tag)[0] + 12
            tx = max(lay.track_x + lay.gate_w + 4, min(lay.fin_x - tw_t - 4, dx - tw_t // 2))
            ty = max(lay.inner_y + 2, dy - dog_base_sz // 2 - 14)
            draw.rounded_rectangle((tx, ty, tx + tw_t, ty + 18), radius=9, fill=(182, 24, 40, 235))
            draw_centered_text(draw, (tx, ty, tx + tw_t, ty + 18), tag_str, f_tag, (255, 255, 255, 255))
            continue

        running = (t_ms > 0) and (p < 0.999) and (not void_ev) and (not banner_text)
        reversing = running and (x["eff_t"] > 180) and (p < x["prev_p"] - 0.002)
        frenzy_ev = next((e for e in active if e.get("kind") == "sweep" and int(e.get("actor", -1)) == dog), None)
        trait_ev = next((e for e in reversed(active) if (e.get("kind") == "trait" or e.get("trait")) and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 2400), None)
        star_on = any(e.get("fx") == "star" and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 2700 for e in active)
        ghost_on = any(e.get("fx") == "ghost" and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 3000 for e in active)
        boost_on = any((e.get("kind") == "boost" or e.get("fx") in ("boost", "magnet", "vampire", "chain")) and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 2200 for e in active)
        freeze_on = any(e.get("fx") == "freeze" and dog in (e.get("targets") or []) and t_ms - float(e["at"]) < 2000 for e in active)
        bomb_on = any(e.get("fx") in ("bomb", "tornado", "ufo") and dog in (e.get("targets") or []) and t_ms - float(e["at"]) < 1850 for e in active)
        shrunk_on = any(e.get("fx") == "bolt" and dog in (e.get("targets") or []) and t_ms - float(e["at"]) < 2300 for e in active)
        swap_on = any(e.get("fx") in ("swap", "shuffle", "rewind", "equalize") and (int(e.get("actor", -1)) == dog or dog in (e.get("targets") or [])) and t_ms - float(e["at"]) < 1400 for e in active)
        mirror_hit = any(e.get("fx") == "mirror" and e.get("shielded") and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 1600 for e in active)
        mirror_on = _has_active_mirror(active, dog, x["eff_t"])
        shield_hit = any(e.get("fx") == "shield" and e.get("shielded") and int(e.get("actor", -1)) == dog and t_ms - float(e["at"]) < 1600 for e in active)
        shield_on = _has_active_shield(active, dog, x["eff_t"])
        stumb_on = any(((e.get("kind") == "stumble" and int(e.get("actor", -1)) == dog) or ((e.get("kind") == "clash" or e.get("fx") == "stumble") and dog in (e.get("targets") or []))) and t_ms - float(e["at"]) < 1750 for e in active)
        holding_bomb = active_bomb is not None and int(active_bomb.get("holder", -1)) == dog
        in_royale_danger = royale_warn_active and dog == last_alive_dog

        sz = dog_base_sz
        if frenzy_ev or star_on:
            sz = int(dog_base_sz * 1.22)
        elif shrunk_on:
            sz = max(20, int(dog_base_sz * 0.62))

        bob_y = 0
        if running and not freeze_on:
            bob_y = -3 if ((frame_idx + x["lane"]) % 2 == 0) else 2
        if freeze_on:
            dx += 2 if (frame_idx % 2 == 0) else -2

        # 尾迹尘土 / 彩虹 / 氮气火焰线条
        if running and not reversing and not freeze_on and not stumb_on:
            if star_on:
                for k in range(3):
                    rc = rainbow_cols[(frame_idx + k) % len(rainbow_cols)]
                    draw.line((dx - sz // 2 - 10 - k * 8, dy - 6 + k * 6, dx - sz // 2 + 2, dy - 6 + k * 6), fill=rc, width=3)
            elif frenzy_ev or holding_bomb:
                for k in range(3):
                    draw.line((dx - sz // 2 - 6 - k * 9, dy - 6 + k * 5, dx - sz // 2 + 2, dy - 6 + k * 5), fill=(255, 72, 52, 235), width=3)
            elif trait_ev or boost_on:
                col_t = (255, 224, 72, 245) if trait_ev else (255, 196, 52, 230)
                for k in range(3):
                    draw.line((dx - sz // 2 - 8 - k * 8, dy - 5 + k * 5, dx - sz // 2 + 2, dy - 5 + k * 5), fill=col_t, width=2)
            else:
                draw.ellipse((dx - sz // 2 - 8, dy + sz // 4, dx - sz // 2 - 2, dy + sz // 4 + 5), fill=(246, 224, 192, 145))

        # 特效底环（黑金特性觉醒环 / 彩虹星 / 炸弹脉冲 / 传送 / 核弹）
        rad = sz // 2 + 4
        if holding_bomb:
            rem_s = max(0.0, (float(active_bomb["explodeAt"]) - t_ms) / 1000.0) if active_bomb else 1.0
            pulse = 6 if (frame_idx % 2 == 0 or rem_s < 1.2) else 2
            draw_alpha_ellipse(img, (dx - rad - pulse, dy - rad - pulse, dx + rad + pulse, dy + rad + pulse), fill=(246, 48, 36, 128), outline=(255, 224, 76, 255), width=3)
        elif trait_ev:
            pulse = 6 if frame_idx % 2 == 0 else 3
            draw_alpha_ellipse(img, (dx - rad - pulse, dy - rad - pulse, dx + rad + pulse, dy + rad + pulse), fill=(248, 188, 32, 92), outline=(255, 234, 118, 255), width=3)
        elif star_on:
            rc = rainbow_cols[frame_idx % len(rainbow_cols)]
            draw_alpha_ellipse(img, (dx - rad - 4, dy - rad - 4, dx + rad + 4, dy + rad + 4), fill=(*rc[:3], 88), outline=rc, width=3)
        elif swap_on:
            draw_alpha_ellipse(img, (dx - rad - 3, dy - rad - 3, dx + rad + 3, dy + rad + 3), fill=(136, 86, 248, 96), outline=(196, 166, 255, 245), width=3)
        elif bomb_on:
            draw_alpha_ellipse(img, (dx - rad - 4, dy - rad - 4, dx + rad + 4, dy + rad + 4), fill=(240, 62, 46, 118), outline=(255, 194, 52, 250), width=3)
        elif frenzy_ev:
            draw_alpha_ellipse(img, (dx - rad - 2, dy - rad - 2, dx + rad + 2, dy + rad + 2), fill=(224, 42, 54, 84), outline=(255, 92, 72, 245), width=3)

        # 脚底柔影
        draw_alpha_ellipse(img, (dx - sz // 3, dy + sz // 2 - 6, dx + sz // 3, dy + sz // 2 + 2), fill=(0, 0, 0, 88), width=0)

        # 绘制动物贴图（幽灵状态半透明）
        sp = get_seat_sprite(x["seat"], sz, facing_right=(not reversing))
        if sp:
            if stumb_on and not freeze_on:
                sp = sp.rotate(14 if frame_idx % 2 == 0 else -14, expand=False)
            elif reversing and x["seat"].get("petAvatar"):
                sp = sp.rotate(-12, expand=False)
            if ghost_on:
                sp = sp.copy()
                alpha_ch = sp.split()[3].point(lambda a: int(a * 0.48))
                sp.putalpha(alpha_ch)
            img.alpha_composite(sp, (dx - sp.width // 2, dy - sp.height // 2 + bob_y))

        # 覆盖层（冰冻蓝块 / 反射魔镜银紫环 / 无敌铁锅盾环）
        if freeze_on:
            draw_alpha_rrect(
                img, (dx - sz // 2 - 3, dy - sz // 2 - 3, dx + sz // 2 + 3, dy + sz // 2 + 3),
                radius=8, fill=(104, 196, 255, 118), outline=(186, 232, 255, 245), width=2,
            )
        if mirror_hit:
            draw_alpha_ellipse(img, (dx - rad - 4, dy - rad - 4, dx + rad + 4, dy + rad + 4), fill=(196, 134, 255, 110), outline=(242, 212, 255, 255), width=3)
        elif mirror_on:
            draw_alpha_ellipse(img, (dx - rad - 1, dy - rad - 1, dx + rad + 1, dy + rad + 1), fill=(168, 108, 255, 62), outline=(218, 186, 255, 248), width=2)
        if shield_hit:
            draw_alpha_ellipse(img, (dx - rad - 4, dy - rad - 4, dx + rad + 4, dy + rad + 4), fill=(255, 224, 88, 86), outline=(255, 224, 88, 255), width=3)
        elif shield_on:
            draw_alpha_ellipse(img, (dx - rad, dy - rad, dx + rad, dy + rad), fill=(52, 214, 168, 62), outline=(72, 236, 188, 240), width=2)

        # 头顶状态标签 / 实时读秒炸弹 / 冲线名次徽章
        fin_rank = order.index(dog) if (not void_ev and p >= 0.999 and t_ms >= x["fin_at"] - 40 and dog in order) else -1
        if 0 <= fin_rank < 3:
            m_bg = [(245, 192, 34, 255), (192, 202, 216, 255), (214, 134, 68, 255)][fin_rank]
            m_fg = (58, 34, 0, 255) if fin_rank == 0 else (28, 32, 42, 255)
            bx_r = min(lay.fin_x + 4, dx + sz // 2 - 2)
            by_r = dy - sz // 2 - 4
            draw.ellipse((bx_r - 11, by_r - 11, bx_r + 11, by_r + 11), fill=m_bg, outline=(255, 255, 255, 240), width=2)
            draw_centered_text(draw, (bx_r - 11, by_r - 11, bx_r + 11, by_r + 11), str(fin_rank + 1), f_sm, m_fg)
        elif holding_bomb and active_bomb:
            rem_s = max(0.1, (float(active_bomb["explodeAt"]) - t_ms) / 1000.0)
            b_txt = f"{rem_s:.1f}s!"
            b_bg = (232, 30, 44, 252) if (rem_s < 1.3 and frame_idx % 2 == 0) else (206, 52, 24, 248)
            tw_b = text_size(draw, b_txt, f_tag)[0] + 28
            tx = max(lay.track_x + lay.gate_w + 4, min(lay.fin_x - tw_b - 2, dx - tw_b // 2))
            ty = max(lay.inner_y + 1, dy - sz // 2 - 20)
            draw_pill(img, draw, tx, ty, b_txt, f_tag, bg=b_bg, fg=(255, 244, 178, 255), outline=(255, 216, 78, 255), icon="ic_bomb", icon_sz=13, pad_x=6, pad_y=2)
        else:
            tag_txt, tag_bg, tag_fg = "", (24, 26, 36, 220), (255, 255, 255, 255)
            if in_royale_danger:
                tag_txt, tag_bg = "危险!", (228, 28, 44, 250) if frame_idx % 2 == 0 else (150, 20, 32, 240)
            elif trait_ev:
                sk = _TRAIT_SKILLS.get(str(trait_ev.get("trait") or ""), clean_text(trait_ev.get("badge"), "觉醒"))
                tag_txt, tag_bg, tag_fg = f"特性·{sk}", (42, 30, 8, 248), (255, 224, 96, 255)
            elif frenzy_ev:
                tag_txt, tag_bg = "狂暴!", (214, 38, 48, 240)
            elif star_on:
                tag_txt, tag_bg = "无敌星!", (222, 68, 152, 245)
            elif ghost_on:
                tag_txt, tag_bg = "幽灵", (112, 92, 198, 235)
            elif mirror_hit:
                tag_txt, tag_bg = "弹反!", (158, 72, 244, 248)
            elif shield_hit:
                tag_txt, tag_bg = "挡下!", (18, 174, 124, 240)
            elif freeze_on:
                tag_txt, tag_bg = "冰冻", (30, 138, 228, 240)
            elif bomb_on:
                tag_txt, tag_bg = "挨炸", (228, 54, 46, 240)
            elif reversing:
                tag_txt, tag_bg = "倒跑", (206, 48, 112, 240)
            elif swap_on:
                tag_txt, tag_bg = "换位", (126, 78, 242, 240)
            elif shrunk_on:
                tag_txt, tag_bg = "缩小", (184, 122, 16, 235)
            elif boost_on:
                tag_txt, tag_bg = "加速", (234, 138, 12, 240)
            elif stumb_on:
                tag_txt, tag_bg = "打滑", (156, 98, 20, 235)
            elif mirror_on:
                tag_txt, tag_bg = "魔镜", (138, 76, 224, 235)
            elif shield_on:
                tag_txt, tag_bg = "护盾", (18, 152, 118, 235)
            if tag_txt:
                tw_t = text_size(draw, tag_txt, f_tag)[0] + 12
                tx = max(lay.track_x + lay.gate_w + 4, min(lay.fin_x - tw_t - 2, dx - tw_t // 2))
                ty = max(lay.inner_y + 1, dy - sz // 2 - 18)
                draw.rounded_rectangle((tx, ty, tx + tw_t, ty + 18), radius=8, fill=tag_bg, outline=(255, 214, 72, 245) if trait_ev else None, width=1 if trait_ev else 0)
                draw_centered_text(draw, (tx, ty, tx + tw_t, ty + 18), tag_txt, f_tag, tag_fg)

    # 起跑发令大横幅（仅 start 定格图使用）
    if banner_text:
        bw, bh = int(w * 0.56), 68
        bx0, by0 = (w - bw) // 2, lay.track_y + (lay.track_h - bh) // 2
        draw.rounded_rectangle((bx0, by0, bx0 + bw, by0 + bh), radius=18, fill=(16, 22, 34, 232), outline=(255, 214, 78, 245), width=3)
        draw_centered_text(draw, (bx0, by0, bx0 + bw, by0 + bh), banner_text, get_font(26), (255, 238, 156, 255))

    # —— 底部双层直播战报栏 ——
    fy = lay.feed_y
    fh = lay.feed_h
    f_news = get_font(max(12, int(w * 0.0175)))
    f_prev = get_font(max(11, int(w * 0.0145)))
    if active:
        latest = active[-1]
        bg_c, badge_c = _event_palette(latest)
        main_h = int(fh * 0.56) if len(active) >= 2 else fh
        draw.rounded_rectangle((lay.track_x, fy, lay.track_x + lay.track_w, fy + main_h), radius=10, fill=bg_c, outline=(*badge_c[:3], 215), width=2)

        nx = lay.track_x + 10
        ic_sp = get_sprite(get_event_icon_name(latest), 24)
        if ic_sp:
            img.alpha_composite(ic_sp, (nx, fy + (main_h - 24) // 2))
            nx += 30
        ev_title = clean_text(latest.get("title"), "突发事件")
        nx = draw_pill(img, draw, nx, fy + (main_h - 24) // 2, ev_title, f_sm, bg=badge_c, pad_x=8, pad_y=3) + 10
        ev_txt = fit_text(draw, clean_text(latest.get("text"), ""), f_news, lay.track_x + lay.track_w - nx - 12)
        bbox = draw.textbbox((0, 0), ev_txt, font=f_news)
        ty = fy + (main_h - (bbox[3] - bbox[1])) // 2 - bbox[1]
        draw.text((nx - bbox[0], ty), ev_txt, font=f_news, fill=(255, 252, 244, 255))

        if len(active) >= 2 and fh - main_h >= 24:
            prev = active[-2]
            py0 = fy + main_h + 4
            ph = fh - main_h - 4
            draw.rounded_rectangle((lay.track_x, py0, lay.track_x + lay.track_w, py0 + ph), radius=8, fill=(14, 18, 28, 195), outline=(255, 255, 255, 28), width=1)
            px = lay.track_x + 10
            t_tag = f"{float(prev.get('at', 0)) / 1000.0:.1f}s"
            px = draw_pill(img, draw, px, py0 + (ph - 20) // 2, t_tag, f_xs, bg=(38, 46, 66, 255), fg=(214, 224, 240, 255), pad_x=7, pad_y=2) + 8
            p_line = f"{clean_text(prev.get('title'))}  {clean_text(prev.get('text'))}"
            p_fit = fit_text(draw, p_line, f_prev, lay.track_x + lay.track_w - px - 10)
            bbox2 = draw.textbbox((0, 0), p_fit, font=f_prev)
            ty2 = py0 + (ph - (bbox2[3] - bbox2[1])) // 2 - bbox2[1]
            draw.text((px - bbox2[0], ty2), p_fit, font=f_prev, fill=(192, 204, 220, 225))
    else:
        draw.rounded_rectangle((lay.track_x, fy, lay.track_x + lay.track_w, fy + fh), radius=10, fill=(14, 18, 28, 200), outline=(255, 255, 255, 36), width=1)
        w_nm = _WEATHER_META.get(weather, ("晴空高速",))[0]
        idle_msg = (
            f"本局赛场【{w_nm}】！全员就位即将发车，{rs_hint}…" if banner_text
            else f"【{w_nm}】全员冲出起跑线，正在激烈争夺领跑位置…"
        )
        draw_centered_text(draw, (lay.track_x, fy, lay.track_x + lay.track_w, fy + fh), idle_msg, f_news, (214, 224, 236, 225))

    return img


def render_start(v: Dict[str, Any]) -> bytes:
    backdrop, lay, seats = build_track_backdrop(v, POSTER_W, POSTER_H)
    weather = str(v.get("weather") or "sunny")
    w_nm = _WEATHER_META.get(weather, ("晴空高速",))[0]
    frame = render_race_frame(backdrop, lay, seats, v, t_ms=0.0, frame_idx=0, banner_text=f"3 · 2 · 1 【{w_nm}】发车！")
    return encode_jpeg(frame, quality=90)


# —— 3) 整场 20s 满幅实况动图 GIF（660×420，贴身绝杀自动触发 0.5x 电影慢动作压线特写！） ——
def render_gif(v: Dict[str, Any]) -> bytes:
    backdrop, lay, seats = build_track_backdrop(v, GIF_W, GIF_H)
    end_ms = max(4000.0, float((v.get("endAt") or 0) - (v.get("startAt") or 0)))
    stats = v.get("stats") or {}
    gap_ms = stats.get("closeGapMs")
    want_slowmo = (not v.get("voided")) and (not v.get("swept")) and (gap_ms is not None) and (int(gap_ms) < 480) and (end_ms > 4000)

    # 抽样 3 个时刻（前/中/终点）拼合构造全局 256 色调色板，覆盖全部新道具/天气/黑金特性色彩
    sw, sh = GIF_W // 2, GIF_H // 2
    sample_strip = Image.new("RGB", (sw, sh * 3))
    for idx, st in enumerate((end_ms * 0.25, end_ms * 0.60, end_ms)):
        fr = render_race_frame(backdrop, lay, seats, v, t_ms=st, frame_idx=idx).convert("RGB")
        sample_strip.paste(fr.resize((sw, sh), Image.Resampling.BILINEAR), (0, idx * sh))
    pal_img = sample_strip.quantize(colors=256, method=Image.Quantize.MEDIANCUT)

    dt = 180.0
    slow_start = max(0.0, end_ms - 850.0) if want_slowmo else (end_ms + 9999.0)
    times: List[Tuple[float, bool]] = []
    t = 0.0
    while t < end_ms and len(times) < 175:
        in_slow = want_slowmo and t >= slow_start
        times.append((t, in_slow))
        t += (90.0 if in_slow else dt)
    times.append((end_ms, want_slowmo))

    frames: List[Image.Image] = []
    durations: List[int] = []
    for k, (t_ms, in_slow) in enumerate(times):
        fr = render_race_frame(backdrop, lay, seats, v, t_ms=t_ms, frame_idx=k, slowmo=in_slow)
        frames.append(fr.convert("RGB").quantize(palette=pal_img, dither=Image.Dither.NONE))
        durations.append(int(dt))

    if durations:
        durations[-1] = 2600

    buf = io.BytesIO()
    frames[0].save(
        buf,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    return buf.getvalue()


# —— 4) 赛后豪华颁奖台 / 作废海报（880×560） ——
def render_done(v: Dict[str, Any]) -> bytes:
    rs = str(v.get("ruleset") or "classic")
    if rs not in _RULESET_META:
        rs = "classic"
    rs_name, rs_icon, rs_bg, _, rs_hint = _RULESET_META[rs]
    is_item = rs == "item"
    weather = str(v.get("weather") or "")
    voided = bool(v.get("voided"))
    swept = bool(v.get("swept"))
    theme = "void" if voided else ("sweep" if swept else rs)
    img = build_frame_bg(POSTER_W, POSTER_H, theme).copy()
    draw = ImageDraw.Draw(img, "RGBA")

    f_title = get_font(30)
    f_sub = get_font(15)
    f_pot = get_font(22)
    f_name = get_font(18)
    f_win = get_font(22)
    f_sm = get_font(14)

    events: List[Dict[str, Any]] = v.get("events") or []
    seats: List[Dict[str, Any]] = v.get("seats") or []
    order: List[int] = v.get("order") or []
    stats: Dict[str, Any] = v.get("stats") or {}

    # 顶栏
    top_ic = get_sprite("ic_siren" if voided else ("ic_skull" if rs == "royale" else ("ic_fire" if swept else "ic_trophy")), 36)
    if top_ic:
        img.alpha_composite(top_ic, (28, 22))
    tx = 72 if top_ic else 30
    head_title = f"赛狗 #{v.get('id', 0)} · {'比赛作废' if voided else ('吃鸡盛典' if rs == 'royale' else '颁奖盛典')}"
    draw.text((tx, 23), head_title, font=f_title, fill=(255, 248, 224, 255))
    tw = text_size(draw, head_title, f_title)[0]
    px = tx + tw + 12
    px = draw_pill(img, draw, px, 27, rs_name, f_sub, bg=rs_bg, icon=rs_icon, icon_sz=15) + 8
    if weather in _WEATHER_META:
        w_nm, w_ic, w_bg = _WEATHER_META[weather]
        draw_pill(img, draw, px, 27, w_nm, f_sub, bg=w_bg, icon=w_ic, icon_sz=14)

    # 右上奖池
    pot_lbl = f"全员退费 {int(v.get('fee') or 0)}" if voided else f"总奖池 {int(v.get('pot') or 0)}"
    pw = text_size(draw, pot_lbl, f_pot)[0] + 44
    draw_pill(
        img, draw, POSTER_W - 28 - pw, 22, pot_lbl, f_pot,
        bg=(47, 124, 246, 225) if voided else (218, 148, 16, 235),
        fg=(255, 252, 238, 255), outline=(255, 236, 152, 220),
        icon="ic_bone", icon_sz=18, pad_x=11, pad_y=6,
    )

    # 高光勋章条（居中）
    hl_items: List[Tuple[str, str, bool]] = []
    dur_ms = int(stats.get("durationMs") or 0)
    if dur_ms > 0:
        hl_items.append(("ic_clock", f"耗时 {dur_ms / 1000.0:.1f}s", False))
    lc = int(stats.get("leadChanges") or 0)
    if lc >= 2:
        hl_items.append(("ic_cycle", f"易主 {lc} 次", False))
    tc = int(stats.get("traitCount") or 0)
    if tc > 0:
        hl_items.append(("ic_sparkle", f"特性觉醒 {tc} 次", False))
    ec = int(stats.get("eventCount") or len(events))
    if ec > 0:
        ev_lbl = f"{ec} 波神装乱斗" if is_item else (f"{ec} 波爆破传花" if rs == "bomb" else f"{ec} 波高能反转")
        hl_items.append((rs_icon, ev_lbl, False))
    gap_ms = stats.get("closeGapMs")
    if not voided and gap_ms is not None and int(gap_ms) < 480:
        hl_items.append(("ic_camera", f"{int(gap_ms) / 1000.0:.2f}s 慢镜绝杀!", True))
    elif not voided and rs == "royale":
        hl_items.append(("ic_skull", "大逃杀吃鸡独吞!", True))
    elif not voided and not swept and stats.get("comeback"):
        hl_items.append(("ic_fire", "绝地大逆转!", True))
    elif swept:
        sw_ev = next((e for e in events if e.get("kind") == "sweep" or is_out_ev(e)), None)
        sw_t = clean_text(sw_ev.get("title") if sw_ev else "清场独吞", "清场独吞").rstrip("!！")
        hl_items.append(("ic_fire", f"{sw_t} · 独吞全池!", True))

    if hl_items:
        # 最多保留 5 个勋章防溢出宽度
        hl_items = hl_items[:5]
        total_w = sum(text_size(draw, t, f_sm)[0] + 38 for _, t, _ in hl_items) + (len(hl_items) - 1) * 8
        hx = max(24, (POSTER_W - total_w) // 2)
        for ic_n, lbl, hot in hl_items:
            if hx > POSTER_W - 90:
                break
            hx = draw_pill(
                img, draw, hx, 74, lbl, f_sm,
                bg=(226, 68, 42, 235) if hot else (14, 20, 30, 175),
                fg=(255, 250, 232, 255) if hot else (228, 234, 244, 240),
                outline=(255, 214, 96, 225) if hot else (255, 255, 255, 55),
                icon=ic_n, icon_sz=15, pad_x=9, pad_y=4,
            ) + 8

    # —— 分支 A：比赛作废警示大海报 ——
    if voided:
        ve = next((e for e in events if e.get("kind") == "void"), None)
        box_x, box_y, box_w, box_h = 48, 124, POSTER_W - 96, 278
        draw.rounded_rectangle((box_x, box_y, box_x + box_w, box_y + box_h), radius=18, fill=(10, 18, 34, 185), outline=(104, 168, 255, 195), width=2)
        siren = get_sprite("ic_siren", 76)
        if siren:
            img.alpha_composite(siren, (POSTER_W // 2 - 38, box_y + 24))
        vtitle = clean_text(ve.get("title") if ve else "比赛意外中止", "比赛意外中止")
        draw_centered_text(draw, (box_x + 20, box_y + 104, box_x + box_w - 20, box_y + 144), vtitle, get_font(30), (255, 232, 148, 255))
        vtext = clean_text(ve.get("text") if ve else "本场比赛作废，入场费已原路退回")
        draw_wrapped_centered(draw, (box_x + 32, box_y + 148, box_x + box_w - 32, box_y + 206), vtext, get_font(16), (226, 236, 250, 255), max_lines=2)
        rf_txt = f"全员入场费 {int(v.get('fee') or 0)} 骨头已原路退回"
        rf_w = text_size(draw, rf_txt, f_name)[0] + 44
        draw_pill(img, draw, (POSTER_W - rf_w) // 2, box_y + 220, rf_txt, f_name, bg=(24, 158, 96, 255), icon="ic_bone", icon_sz=18, pad_x=12, pad_y=6)

        # 底部参战名单条
        sy = 424
        draw.rounded_rectangle((48, sy, POSTER_W - 48, sy + 94), radius=14, fill=(14, 22, 38, 255), outline=(72, 92, 134, 255), width=1)
        sx = 66
        for s in sorted(seats, key=lambda x: int(x.get("dog", 0))):
            if sx > POSTER_W - 180:
                break
            nm = fit_text(draw, clean_text(s.get("name"), "玩家"), f_sm, 100)
            s_ic = get_seat_sprite(s, 18, facing_right=True)
            sx = draw_pill(img, draw, sx, sy + 30, f"{nm} 退{int(v.get('fee') or 0)}", f_sm, bg=(32, 46, 76, 255), fg=(236, 242, 252, 255), outline=(88, 118, 174, 255), icon_img=s_ic, icon_sz=18, pad_x=10, pad_y=6) + 10
        return encode_jpeg(img, quality=91)

    # —— 分支 B：2-1-3 豪华金银铜立体领奖台 ——
    by_dog = {int(s.get("dog", 0)): s for s in seats}
    alive = [by_dog[d] for d in order if d in by_dog and not by_dog[d].get("out")]
    fallen = [s for s in seats if s.get("out")]

    stage_x, stage_y, stage_w, stage_h = 34, 118, POSTER_W - 68, 336
    draw.rounded_rectangle((stage_x, stage_y, stage_x + stage_w, stage_y + stage_h), radius=16, fill=(10, 14, 22, 138), outline=(255, 255, 255, 42), width=1)

    # 领奖台 3 席精确居中分布（间隔 18px，永不重叠）：左亚军(1)、中冠军(0)、右季军(2)
    pod_specs = [
        (1, 116, 196, 104, (148, 160, 178, 255), (218, 228, 240, 255), 64, "ic_m2"),
        (0, 330, 220, 138, (218, 158, 18, 255), (255, 224, 92, 255), 78, "ic_m1"),
        (2, 568, 196, 88, (176, 100, 44, 255), (238, 168, 108, 255), 60, "ic_m3"),
    ]
    base_y = stage_y + stage_h - 14

    for rank_idx, col_x, col_w, block_h, b_fill, b_top, sp_sz, m_ic in pod_specs:
        if rank_idx >= len(alive):
            continue
        s = alive[rank_idx]
        dog = int(s.get("dog", 0))
        by0 = base_y - block_h
        # 立体领奖台台阶
        draw.rounded_rectangle((col_x, by0, col_x + col_w, base_y), radius=12, fill=b_fill, outline=b_top, width=2)
        draw.rounded_rectangle((col_x + 2, by0 + 2, col_x + col_w - 2, by0 + 13), radius=10, fill=b_top)
        # 台阶内名次大字 + 奖金（垂直错开绝不重叠）
        num_h = 44 if rank_idx == 0 else 36
        draw_centered_text(draw, (col_x, by0 + 14, col_x + col_w, by0 + 14 + num_h), str(rank_idx + 1), get_font(34 if rank_idx == 0 else 28), (255, 255, 255, 250))
        win_n = int(s.get("win") or 0)
        win_str = f"+{win_n} 骨头" if win_n > 0 else "无奖金"
        draw_centered_text(draw, (col_x + 6, base_y - 32, col_x + col_w - 6, base_y - 6), win_str, f_win if rank_idx == 0 else f_name, (255, 252, 222, 255) if win_n > 0 else (238, 242, 248, 200))

        # 动物站台上方：冠军真半透明光环 + 皇冠 + 萌宠 + 玩家名
        sp_y = by0 - sp_sz - 34
        cx = col_x + col_w // 2
        if rank_idx == 0:
            draw_alpha_ellipse(img, (cx - 50, sp_y - 6, cx + 50, sp_y + sp_sz + 8), fill=(255, 214, 72, 48), outline=(255, 224, 108, 175), width=2)
            crown = get_sprite("ic_crown", 32)
            if crown:
                img.alpha_composite(crown, (cx - 16, sp_y - 26))
        sp = get_seat_sprite(s, sp_sz, facing_right=True)
        if sp:
            img.alpha_composite(sp, (cx - sp_sz // 2, sp_y))

        # 玩家名 + 宠物名/动物名
        f_lbl = f_name if rank_idx == 0 else f_sub
        full_lbl = fit_text(draw, f"{clean_text(s.get('name'), '玩家')}·{seat_dog_name(s)}", f_lbl, col_w - 10)
        draw_centered_text(draw, (col_x, by0 - 30, col_x + col_w, by0 - 4), full_lbl, f_lbl, (255, 248, 224, 255))

    # 底部：4/5 名完赛者 + 淘汰/消失名单 + 关键名场面
    foot_y = 468
    draw.rounded_rectangle((34, foot_y, POSTER_W - 34, POSTER_H - 22), radius=12, fill=(14, 20, 32, 255), outline=(68, 78, 106, 255), width=1)
    fx = 48
    fy_mid = foot_y + (POSTER_H - 22 - foot_y - 28) // 2

    rest_chips: List[Tuple[Optional[str], Optional[Image.Image], str, Tuple[int, int, int, int]]] = []
    for k, s in enumerate(alive[3:], start=4):
        nm = fit_text(draw, clean_text(s.get("name"), "玩家"), f_sm, 76)
        rest_chips.append((None, get_seat_sprite(s, 18, facing_right=True), f"第{k} {nm}", (36, 46, 66, 255)))
    for s in fallen:
        out = s.get("out") or {}
        nm = fit_text(draw, clean_text(s.get("name"), "玩家"), f_sm, 72)
        bg_badge = clean_text(out.get("badge"), "淘汰")
        ic = "ic_blackhole" if out.get("fx") == "drop" else "ic_puff"
        rest_chips.append((ic, None, f"{nm}({bg_badge})", (168, 32, 46, 255)))

    if rest_chips:
        for ic_n, ic_im, lbl, bg_c in rest_chips:
            w_est = text_size(draw, lbl, f_sm)[0] + 40
            if fx + w_est > POSTER_W - 44:
                break
            fx = draw_pill(img, draw, fx, fy_mid, lbl, f_sm, bg=bg_c, icon=ic_n, icon_img=ic_im, icon_sz=16, pad_x=9, pad_y=4) + 8
    elif events:
        last_ev = events[-1]
        summary = f"决胜瞬间：{clean_text(last_ev.get('title'))} — {clean_text(last_ev.get('text'))}"
        summary_fit = fit_text(draw, summary, f_sm, POSTER_W - 108)
        ic_sp = get_sprite(get_event_icon_name(last_ev), 20)
        if ic_sp:
            img.alpha_composite(ic_sp, (fx, foot_y + (POSTER_H - 22 - foot_y - 20) // 2))
            fx += 28
        bbox = draw.textbbox((0, 0), summary_fit, font=f_sm)
        ty = foot_y + (POSTER_H - 22 - foot_y - (bbox[3] - bbox[1])) // 2 - bbox[1]
        draw.text((fx - bbox[0], ty), summary_fit, font=f_sm, fill=(230, 236, 246, 235))
    else:
        draw_centered_text(draw, (34, foot_y, POSTER_W - 34, POSTER_H - 22), "一场纯血硬碰硬的贴身竞速对决！", f_sm, (212, 224, 238, 220))

    return encode_jpeg(img, quality=91)


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    kind = str(req.get("kind") or "")
    if kind == "avatar":
        data_b64 = str(req.get("data_b64") or "")
        out_path = str(req.get("out_path") or "")
        if not data_b64 or not out_path:
            return {"ok": False, "error": "missing data_b64 or out_path"}
        process_pet_avatar(data_b64, out_path)
        return {"ok": True}
    view = req.get("view") or {}
    if kind == "lobby":
        raw = render_lobby(view)
        return {"ok": True, "mime": "image/jpeg", "filename": f"race-lobby-{view.get('id', 0)}.jpg", "b64": base64.b64encode(raw).decode("ascii")}
    if kind == "start":
        raw = render_start(view)
        return {"ok": True, "mime": "image/jpeg", "filename": f"race-start-{view.get('id', 0)}.jpg", "b64": base64.b64encode(raw).decode("ascii")}
    if kind == "gif":
        raw = render_gif(view)
        return {"ok": True, "mime": "image/gif", "filename": f"race-live-{view.get('id', 0)}.gif", "b64": base64.b64encode(raw).decode("ascii")}
    if kind == "done":
        raw = render_done(view)
        return {"ok": True, "mime": "image/jpeg", "filename": f"race-done-{view.get('id', 0)}.jpg", "b64": base64.b64encode(raw).decode("ascii")}
    return {"ok": False, "error": f"unknown kind: {kind}"}


def main() -> None:
    if len(sys.argv) >= 3 and sys.argv[1] == "--render-file":
        # 一次性文件调试模式：--render-file <json_path> <kind> <out_path>
        with open(sys.argv[2], "r", encoding="utf-8") as f:
            v = json.load(f)
        k = sys.argv[3]
        out_p = sys.argv[4]
        res = handle_request({"kind": k, "view": v})
        if not res.get("ok"):
            print(res, file=sys.stderr)
            sys.exit(1)
        with open(out_p, "wb") as f:
            f.write(base64.b64decode(res["b64"]))
        print(f"WROTE {out_p} ({os.path.getsize(out_p) / 1024:.1f}KB)")
        return

    # 常驻 stdio JSON-RPC 模式
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            res = handle_request(req)
            if req_id is not None:
                res["id"] = req_id
        except Exception as e:
            res = {"id": req_id, "ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
