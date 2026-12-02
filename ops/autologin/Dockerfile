FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Asia/Shanghai \
    XDG_CACHE_HOME=/app/.cache \
    PATH="/app/.venv/bin:$PATH"

# 安装 Camoufox / Firefox 运行所需系统图形与字体依赖
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdbus-glib-1-2 \
    libdrm2 \
    libgbm1 \
    libgdk-pixbuf-2.0-0 \
    libglib2.0-0 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libx11-xcb1 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
    libxt6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN useradd -m -u 1000 autologin && \
    mkdir -p /app/.cache && \
    chown -R autologin:autologin /app

USER autologin
RUN python -m venv /app/.venv
COPY --chown=autologin:autologin requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && \
    python -m camoufox fetch

# 在 Camoufox 缓存层之后追加轻量 Xvfb / VNC / noVNC 依赖，不触发重下 1.3GB 浏览器包
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    matchbox-window-manager \
    && rm -rf /var/lib/apt/lists/*

USER autologin
COPY --chown=autologin:autologin server.py ./

EXPOSE 8335
CMD ["python", "server.py"]
