# AGY Party

基于 **Node 24（原生 TypeScript + 内置 `node:sqlite`，运行时零 npm 依赖）** 构建的多池 AI 聚合门户、养号自动化底座与 Discord 社群游乐场（原 `agy-together` 全面演进升级版）。

```text
                       ┌──▶ Antigravity Manager (AGM)（小锅饭 / 大锅饭多租户池）
客户端 / 浏览器        ├──▶ AIStudio2API（Gemini Cookie 池 + 出口分流）
   ──▶ AGY Party ──────┼──▶ CLIProxyAPI v8（Vertex AI 赠金物理隔离池）
   (:8320 / 网关+门户)  ├──▶ ops/autologin（Camoufox 自动登录 & 403 自动申诉）
                       ├──▶ ops/browserd.py（共享远程浏览器验证环境）
                       └──▶ Discord Bot（AI 群聊问答 / 运维巡检 / 赛狗宠物游乐场）
```

> 若你在寻找早期 **CLIProxyAPI + `agy-scheduler.so`** 架构的老版本，请继续使用原仓库 [`xzhouzhou758/agy-together`](https://github.com/xzhouzhou758/agy-together)。

---

## 核心特性

### 1. 多池聚合网关与精细隔离
- **Antigravity Manager（AGM）多租户池**：支持「小锅饭（个人凭证独占）」与「大锅饭（共享池轮询、基础+贡献加成额度、自用保留线）」两种模式，内置 15s SSE 延迟预心跳防超时与按账号/模型冷却熔断。
- **AI Studio 2 凭证池（可选）**：对接 `AIStudio2API`，自带 Tampermonkey Cookie 一键抓取脚本（`/aistudio-cookie-grabber.user.js`）、个人精简模型白名单、配额巡检与独立出口节点绑定。
- **Vertex AI 赠金池（可选）**：复用 `CLIProxyAPI v8` 的 `force-model-prefix` 物理隔离，支持用户绑定 GCP 服务账号或 Express Key 并设定美元日限额/总限额。
- **OpenAI / Gemini / Claude 统一入口**：通过 `/v1/*` 与 `/v1beta/*` 兼容 SillyTavern（酒馆）、Luker 等常见客户端，支持分组与指定模型路由。

### 2. 自动化养号与远程验证
- **403 自动认罪探测（`appealprobe`）**：自动识别停用/封禁原因与申诉链接，支持阶梯低频探狱恢复并自动通知号主。
- **Camoufox 隔离自动登录容器（`ops/autologin`）**：支持买号 JSON（账密 + TOTP 2FA）在反指纹浏览器内自动登录并回填完整凭证，内置 noVNC 实时接管人机验证。
- **共享远程浏览器（`ops/browserd.py`）**：一键为需要人工过验证的账号分配隔离的容器化 Chromium 会话，用完即焚。

### 3. Discord 社群机器人与赛狗/宠物游乐场
- **AI 群聊与运维巡检**：基于 Discord WebSocket Gateway，支持检索群内上下文与内置酒馆知识库，回答报错排查、实时看板健康、个人号状态（`/我的号`、`/巡检`）及补货订阅。
- **网页 & Discord 满幅游乐场**：内置大转盘抽奖、彩票、骨头钱包与 **经典/道具赛狗**：
  - Python Pillow 渲染无 Embed 满幅海报与 20 秒整场实况动图 GIF（含 `🎬 重看实况` / `🏆 返回颁奖台` 回放交互）；
  - **自定义赛宠系统（`/宠物`）**：每人免费领养最多 3 只专属赛宠，支持自定义上传头像 / 同步 Discord 头像与 6 大性格特性剧本。

---

## 一键部署与无损升级

要求：Linux 服务器（推荐 Debian / Ubuntu），具备 `root`（或 `sudo`）权限，未装 Docker 时脚本会自动安装。

### 全新安装（交互向导）

```bash
curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash
```

向导会引导你完成：
1. **访问方式**：**IP 直接访问**（明文 HTTP + 账密管理员，无需域名）或 **域名反代模式**（仅监听 `127.0.0.1`，支持 Discord OAuth 登录与可选一键生成 Nginx 配置）；
2. **核心 AGM 后端**：随同拉起内置 AGM 容器，或连接机器上已运行的 AGM；
3. **按需启用可选模块**：AIStudio2API（自动拉取离线 GeoIP 库）、Vertex AI（CLIProxyAPI v8）、Camoufox 自动登录容器、共享远程浏览器及每日 `04:17` SQLite 在线自动备份。

### 非交互常用命令

```bash
# IP 直连模式（无需域名，自动生成随机管理员密码）
curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash -s -- --ip --admin-user admin

# 域名模式 + 自动写 Nginx 配置 + 带上 AI Studio 2
curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash -s -- --domain party.example.com --nginx --with-aistudio2
```

### 老用户平滑升级（保留全部数据与密钥）

```bash
# 方式 A：重跑同一条命令，交互选 1（默认）
curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash

# 方式 B：全自动无交互升级
curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash -s -- --upgrade
```

> **关于多租户 AGM 隔离的说明**：`install.sh` 默认拉取公开上游镜像 `lbjlaq/antigravity-manager:latest`，适合单人或信任好友共用；若要在同一个 AGM 容器内开启请求级 `X-AGM-Allowed-Accounts` 强白名单隔离并放宽长工具调用超时，请通过 `--agm-image <你的定制AGM镜像>` 或 `.env` 搭配支持该请求头的 AGM 构建版使用。

---

## 目录结构

```text
agy-party/
├── src/                    # 后端 TypeScript 源码 + Pillow 赛狗渲染器 (race_render.py)
├── public/                 # 纯原生前端静态资源（无打包步骤，内置 41 张高清赛狗贴图）
├── test/                   # Node 原生单元测试与端到端测试
├── deploy/                 # docker-compose.yml、party.env.example 与 Vertex CPA 配置模板
├── ops/
│   ├── autologin/          # Camoufox 隔离自动登录 / 申诉服务
│   ├── browserd.py         # 宿主机共享远程浏览器守护进程
│   ├── agy-browserd.service
│   └── backup.sh           # 每日 SQLite 在线一致性备份脚本
├── Dockerfile
├── install.sh              # 一键安装与升级主脚本
└── deploy.sh               # 兼容入口脚本
```

---

## 手动部署

```bash
git clone https://github.com/xzhouzhou758/agy-party.git /opt/agy-party/app
cd /opt/agy-party
cp app/deploy/docker-compose.yml docker-compose.yml
cp app/deploy/party.env.example .env && chmod 600 .env
mkdir -p data sf && chown -R 1000:1000 data sf
# 编辑 .env 填入 AGM 地址与密钥后按需带上 profile 启动：
docker compose --profile agm up -d --build
```

---

## 本地开发与测试

需要 Node.js >= 24（开发类型检查需 `npm install` 安装 `typescript` 与 `@types/node`；运行时零外部依赖）：

```bash
npm install
npm run check   # TypeScript 严格模式静态检查
npm test        # 运行单元与集成测试（需要 python3 + Pillow 支持赛狗渲染全量测试）
```
