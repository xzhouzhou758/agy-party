# 隔离自动登录引擎部署指南

`agy-autologin` 是一个独立隔离容器（基于 Python 3.11 + `Camoufox` + `Playwright` + `pyotp`），仅监听 `127.0.0.1:8335` 供 `AGY Party` 门户内部调用，负责将买号 JSON 内的账号密码与 2FA 密钥在隔离 Firefox 反指纹环境中登录 Google、确认 AI Studio 条款后提取完整 Cookie。

## 部署步骤

1. 在宿主机准备环境变量 `/opt/agy-party/autologin/autologin.env`：
   ```env
   AUTOLOGIN_TOKEN=<至少32位随机密钥>
   ```
2. 构建并启动容器：
   ```bash
   cd /opt/agy-party/autologin
   docker compose up -d --build
   ```
3. 在 `/opt/agy-party/.env` 中追加同一密钥：
   ```env
   AUTOLOGIN_URL=http://127.0.0.1:8335
   AUTOLOGIN_TOKEN=<同上32位随机密钥>
   ```
4. 重建并重启 `agy-party` 即可生效。
