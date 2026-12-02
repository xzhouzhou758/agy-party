#!/usr/bin/env bash
# AGY Party 一键安装 / 无损平滑升级脚本
#   交互安装 / 升级：
#     curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash
#   老用户全自动无缝升级（保留全部密钥、数据库与现有配置）：
#     curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash -s -- --upgrade
#   域名模式全自动安装示例：
#     curl -fsSL https://raw.githubusercontent.com/xzhouzhou758/agy-party/main/install.sh | sudo bash -s -- --domain party.example.com --nginx
set -euo pipefail

REPO="${REPO:-xzhouzhou758/agy-party}"
BRANCH="${BRANCH:-main}"
RAW="${RAW:-https://raw.githubusercontent.com/$REPO/$BRANCH}"

AGM_IMAGE_DEFAULT="lbjlaq/antigravity-manager:latest"
AIS2_IMAGE_DEFAULT="ghcr.io/mag1cfall/aistudio2api:v0.3.15"
CPA_IMAGE_DEFAULT="eceasy/cli-proxy-api:v8.0.74"

DIR="${DIR:-/opt/agy-party}"
MODE="${MODE:-}"
DOMAIN="${DOMAIN:-}"
IP="${IP:-}"
PORT="${PORT:-8320}"
PORT_SET="${PORT_SET:-}"
BASE_PATH="${BASE_PATH:-}"
ADMIN_USER="${ADMIN_USER:-}"
ADMIN_PASS="${ADMIN_PASS:-}"
AGM_MODE="${AGM_MODE:-}"
AGM_URL="${AGM_URL:-}"
AGM_API_KEY="${AGM_API_KEY:-}"
AGM_ADMIN_PASSWORD="${AGM_ADMIN_PASSWORD:-}"
AGM_IMAGE="${AGM_IMAGE:-$AGM_IMAGE_DEFAULT}"
AIS2_IMAGE="${AIS2_IMAGE:-$AIS2_IMAGE_DEFAULT}"
CPA_IMAGE="${CPA_IMAGE:-$CPA_IMAGE_DEFAULT}"

WITH_AISTUDIO2="${WITH_AISTUDIO2:-}"
WITH_VERTEX="${WITH_VERTEX:-}"
WITH_AUTOLOGIN="${WITH_AUTOLOGIN:-}"
WITH_BROWSERD="${WITH_BROWSERD:-}"
NGINX="${NGINX:-0}"
AUTO_UPGRADE="${AUTO_UPGRADE:-0}"

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
AGY Party 一键安装与升级脚本

常用参数：
  --dir PATH              安装目录（默认 /opt/agy-party）
  --upgrade, -u           老用户全自动无缝升级（保留全部配置与 data/）
  --ip [ADDR]             IP 直连模式（0.0.0.0:PORT，账密登录，无需域名）
  --domain DOMAIN         域名模式（127.0.0.1:PORT + HTTPS Cookie，配合反代与 Discord 登录）
  --base-path /party      挂载子路径（默认根路径）
  --port 8320             门户监听端口（默认 8320）
  --admin-user NAME       创建 / 重置管理员用户名
  --admin-pass PASS       管理员密码（>= 8 位；留空则自动生成）
  --agm-mode builtin|external  内置启动 AGM 容器，或对接已有 AGM
  --agm-url URL           外部 AGM 地址（如 http://127.0.0.1:8890）
  --agm-image IMAGE       自定义 AGM 镜像（默认 lbjlaq/antigravity-manager:latest）
  --with-aistudio2        顺带启用内置 AIStudio2API 容器（含离线 GeoIP 自动准备）
  --with-vertex           顺带启用内置 Vertex AI（CLIProxyAPI v8 隔离池）
  --with-autologin        顺带构建启动买号自动登录 / 403 申诉容器（Camoufox）
  --with-browserd         顺带安装共享远程浏览器守护服务（systemd）
  --nginx                 域名模式下自动写入 Nginx 反向代理配置（含 WebSocket）
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir|-d) DIR="${2:-}"; [ -n "$DIR" ] || die "--dir 需要路径"; shift 2 ;;
    --upgrade|-u) AUTO_UPGRADE=1; shift ;;
    --ip) MODE=ip; if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then IP="$2"; shift; fi; shift ;;
    --domain) MODE=domain; DOMAIN="${2:-}"; [ -n "$DOMAIN" ] || die "--domain 需要域名"; shift 2 ;;
    --base-path) BASE_PATH="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; PORT_SET=1; shift 2 ;;
    --admin-user) ADMIN_USER="${2:-}"; shift 2 ;;
    --admin-pass) ADMIN_PASS="${2:-}"; shift 2 ;;
    --agm-mode) AGM_MODE="${2:-}"; shift 2 ;;
    --agm-url) AGM_MODE=external; AGM_URL="${2:-}"; shift 2 ;;
    --agm-image) AGM_IMAGE="${2:-}"; shift 2 ;;
    --with-aistudio2) WITH_AISTUDIO2=1; shift ;;
    --with-vertex) WITH_VERTEX=1; shift ;;
    --with-autologin) WITH_AUTOLOGIN=1; shift ;;
    --with-browserd) WITH_BROWSERD=1; shift ;;
    --nginx) NGINX=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（加 --help 查看帮助）" ;;
  esac
done

[ "$(id -u)" = 0 ] || die "请用 root 运行（或前面加 sudo）"
command -v curl >/dev/null 2>&1 || die "缺少 curl"

rand_hex() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"
  else head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}
ask() {
  local __v="$1" __q="$2" __d="${3-}" __a=""
  if [ -r /dev/tty ]; then
    if [ -n "$__d" ]; then printf '%s [%s]: ' "$__q" "$__d" > /dev/tty
    else printf '%s: ' "$__q" > /dev/tty; fi
    IFS= read -r __a < /dev/tty || true
  fi
  __a="${__a:-$__d}"
  printf -v "$__v" '%s' "$__a"
}
ask_secret() {
  local __v="$1" __q="$2" __a=""
  if [ -r /dev/tty ]; then
    printf '%s: ' "$__q" > /dev/tty
    IFS= read -rs __a < /dev/tty || true
    printf '\n' > /dev/tty
  fi
  printf -v "$__v" '%s' "$__a"
}
yesno() {
  local __q="$1" __d="${2:-n}" __a=""
  if [ -r /dev/tty ]; then
    printf '%s [%s]: ' "$__q" "$([ "$__d" = y ] && echo Y/n || echo y/N)" > /dev/tty
    IFS= read -r __a < /dev/tty || true
  fi
  __a="${__a:-$__d}"
  [[ "$__a" =~ ^[Yy] ]]
}
detect_ip() {
  curl -fsS -m 5 https://api.ipify.org 2>/dev/null \
    || curl -fsS -m 5 https://ifconfig.me 2>/dev/null \
    || hostname -I 2>/dev/null | awk '{print $1}' || true
}
setenv() {
  local file="$1" key="$2" val="$3"
  [ -f "$file" ] || touch "$file"
  if grep -q "^${key}=" "$file"; then
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {$0=k"="v} {print}' "$file" > "$file.tmp" && mv "$file.tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$val" >> "$file"
  fi
}

# ---------- 准备源码（支持本地仓库直接跑或 curl | bash 拉取最新源码） ----------
LOCAL_SRC=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  CAND=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  if [ -f "$CAND/src/main.ts" ] && [ -f "$CAND/Dockerfile" ]; then
    LOCAL_SRC="$CAND"
  fi
fi

fetch_source_to() {
  local target_app="$1" target_ops="$2" target_deploy="$3"
  if [ -n "$LOCAL_SRC" ]; then
    say "使用本地源码：$LOCAL_SRC"
    mkdir -p "$target_app" "$target_ops" "$target_deploy"
    rm -rf "$target_app/src" "$target_app/public" "$target_app/test"
    cp -r "$LOCAL_SRC/src" "$LOCAL_SRC/public" "$LOCAL_SRC/package.json" "$LOCAL_SRC/Dockerfile" "$LOCAL_SRC/.dockerignore" "$target_app/"
    [ -d "$LOCAL_SRC/ops" ] && cp -r "$LOCAL_SRC/ops/." "$target_ops/"
    [ -d "$LOCAL_SRC/deploy" ] && cp -r "$LOCAL_SRC/deploy/." "$target_deploy/"
  else
    say "正在下载 github.com/$REPO ($BRANCH) 最新源码…"
    local tmp
    tmp=$(mktemp -d)
    if ! curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar xz -C "$tmp"; then
      rm -rf "$tmp"
      die "源码下载失败"
    fi
    local root_dir
    root_dir=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n1)
    if [ ! -d "$root_dir/src" ]; then
      rm -rf "$tmp"
      die "下载包结构异常"
    fi
    mkdir -p "$target_app" "$target_ops" "$target_deploy"
    rm -rf "$target_app/src" "$target_app/public" "$target_app/test"
    cp -r "$root_dir/src" "$root_dir/public" "$root_dir/package.json" "$root_dir/Dockerfile" "$root_dir/.dockerignore" "$target_app/"
    [ -d "$root_dir/ops" ] && cp -r "$root_dir/ops/." "$target_ops/"
    [ -d "$root_dir/deploy" ] && cp -r "$root_dir/deploy/." "$target_deploy/"
    rm -rf "$tmp"
  fi
}

# ---------- 检查 Docker ----------
if ! command -v docker >/dev/null 2>&1; then
  say "正在安装 Docker…"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "缺少 docker compose v2 插件（请安装 docker-compose-plugin）"
systemctl enable --now docker >/dev/null 2>&1 || true

# ---------- AIStudio2API 离线 GeoIP 库准备 ----------
valid_ais2_mmdb() {
  local f="$1" sz
  [ -f "$f" ] || return 1
  sz="$(wc -c < "$f" 2>/dev/null | tr -d '[:space:]' || echo 0)"
  [ "${sz:-0}" -ge 1048576 ] || return 1
  { tail -c 131072 "$f" 2>/dev/null || true; } | { LC_ALL=C tr -cd '\40-\176' 2>/dev/null || true; } | grep -q 'MaxMind.com'
}

ensure_ais2_geoip() {
  local base="$1"
  local gdir="$base/data/aistudio2api/runtime/geoip"
  local v4="$gdir/geoip-aio-ipv4.mmdb"
  local v6="$gdir/geoip-aio-ipv6.mmdb"
  local tmp="$gdir/geoip-aio-ipv4.mmdb.tmp"
  mkdir -p "$gdir"

  if ! valid_ais2_mmdb "$v4"; then
    rm -f "$tmp" "$tmp.gz"
    local ok=0 u
    for u in \
      "https://github.com/P3TERX/GeoLite.mmdb/releases/latest/download/GeoLite2-City.mmdb" \
      "https://github.com/PrxyHunter/GeoLite2/releases/latest/download/GeoLite2-City.mmdb"; do
      if curl -fsSL --connect-timeout 10 --max-time 120 "$u" -o "$tmp" 2>/dev/null && valid_ais2_mmdb "$tmp"; then
        ok=1; break
      fi
      rm -f "$tmp"
    done
    if [ "$ok" = 0 ] && { command -v gzip >/dev/null 2>&1 || command -v gunzip >/dev/null 2>&1; }; then
      if curl -fsSL --connect-timeout 10 --max-time 120 "https://cdn.jsdelivr.net/npm/geolite2-city/GeoLite2-City.mmdb.gz" -o "$tmp.gz" 2>/dev/null; then
        (gzip -dc "$tmp.gz" > "$tmp" 2>/dev/null || gunzip -c "$tmp.gz" > "$tmp" 2>/dev/null) || rm -f "$tmp"
        rm -f "$tmp.gz"
        valid_ais2_mmdb "$tmp" && ok=1 || rm -f "$tmp"
      else
        rm -f "$tmp.gz"
      fi
    fi
    if [ "$ok" = 1 ]; then
      chmod 644 "$tmp" && mv "$tmp" "$v4"
      ln -f "$v4" "$v6" 2>/dev/null || cp -f "$v4" "$v6"
      say "已预置 AIStudio2API 离线 GeoIP 库"
    else
      rm -f "$tmp" "$tmp.gz"
      warn "未能自动拉取离线 GeoIP 库，可在导入账号后按需手动补齐"
    fi
  fi
  if valid_ais2_mmdb "$v4" && ! valid_ais2_mmdb "$v6"; then
    ln -f "$v4" "$v6" 2>/dev/null || cp -f "$v4" "$v6"
  fi
  chown -R 1000:1000 "$base/data/aistudio2api/runtime" 2>/dev/null || chmod 777 "$gdir" 2>/dev/null || true
}

wait_up() {
  local port="$1" bp="$2"
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$port$bp/healthz" 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  return 1
}

install_backup_cron() {
  local base="$1"
  chmod +x "$base/ops/backup.sh" 2>/dev/null || true
  if ! command -v python3 >/dev/null 2>&1 || ! command -v crontab >/dev/null 2>&1; then
    warn "缺少 python3 或 crontab，跳过自动定时备份（脚本已保留在 $base/ops/backup.sh）"
    return 0
  fi
  if ! crontab -l 2>/dev/null | grep -q "$base/ops/backup.sh"; then
    (crontab -l 2>/dev/null || true; echo "17 4 * * * AGY_DIR=$base $base/ops/backup.sh >> $base/backup.log 2>&1") | crontab -
    say "已配置每日 04:17 自动在线备份 → /root/agy-party-backups（保留 7 份）"
  fi
}

setup_autologin() {
  local base="$1" envf="$2"
  local tok
  tok=$(grep -E '^AUTOLOGIN_TOKEN=' "$envf" 2>/dev/null | head -n1 | cut -d= -f2- || true)
  [ -n "$tok" ] || tok=$(rand_hex 24)
  umask 077
  printf 'AUTOLOGIN_TOKEN=%s\n' "$tok" > "$base/ops/autologin/autologin.env"
  chmod 600 "$base/ops/autologin/autologin.env"
  umask 022
  setenv "$envf" AUTOLOGIN_URL "http://127.0.0.1:8335"
  setenv "$envf" AUTOLOGIN_TOKEN "$tok"
  say "正在构建并启动自动登录隔离容器 agy-autologin（首次拉取 Camoufox 约需数分钟）…"
  (cd "$base/ops/autologin" && docker compose up -d --build)
}

setup_browserd() {
  local base="$1" envf="$2" bp="$3"
  command -v python3 >/dev/null 2>&1 || { warn "宿主机无 python3，跳过 agy-browserd 服务安装"; return 0; }
  command -v systemctl >/dev/null 2>&1 || { warn "宿主机无 systemd，请手动后台运行 python3 $base/ops/browserd.py"; return 0; }
  local tok
  tok=$(grep -E '^BROWSERD_TOKEN=' "$envf" 2>/dev/null | head -n1 | cut -d= -f2- || true)
  [ -n "$tok" ] || tok=$(rand_hex 24)
  umask 077
  cat > "$base/browserd.env" <<BEOF
BROWSERD_PORT=8330
BROWSERD_TOKEN=$tok
BROWSER_SUBFOLDER=${bp}/browser/
BEOF
  chmod 600 "$base/browserd.env"
  umask 022
  setenv "$envf" BROWSERD_URL "http://127.0.0.1:8330"
  setenv "$envf" BROWSERD_TOKEN "$tok"
  setenv "$envf" BROWSER_UPSTREAM "http://127.0.0.1:3010"
  setenv "$envf" BROWSER_SESSION_MINUTES "15"
  cat > /etc/systemd/system/agy-browserd.service <<SEOF
[Unit]
Description=AGY Party shared remote browser helper
After=docker.service
Requires=docker.service

[Service]
EnvironmentFile=$base/browserd.env
ExecStart=/usr/bin/python3 $base/ops/browserd.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
SEOF
  systemctl daemon-reload
  systemctl enable --now agy-browserd.service
  say "已启动共享远程浏览器服务 agy-browserd.service"
}

write_compose() {
  local base="$1" bind="$2" port="$3" use_builtin_agm="$4" use_ais2="$5" use_vertex="$6"
  {
    cat <<'YML'
# 由 install.sh 自动生成。数据在 ./data，可选 ./agm-data、./data/aistudio2api、./vertex。
services:
  agy-party:
    build: ./app
    image: agy-party:local
    container_name: agy-party
    network_mode: host
    env_file: ./.env
    environment:
YML
    printf '      HOST: "%s"\n' "$bind"
    printf '      PORT: "%s"\n' "$port"
    cat <<'YML'
      DATA_DIR: /app/data
      SF_DIR: /app/sf
    volumes:
      - ./data:/app/data
      - ./sf:/app/sf
    mem_limit: 512m
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    restart: unless-stopped
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
YML

    if [ "$use_builtin_agm" = 1 ]; then
      mkdir -p "$base/agm-data"
      cat <<YML

  agm:
    image: $AGM_IMAGE
    container_name: agy-party-agm
    environment:
      PORT: "8045"
      API_KEY: "\${AGM_API_KEY}"
      WEB_PASSWORD: "\${AGM_ADMIN_PASSWORD}"
    ports:
      - "127.0.0.1:8890:8045"
    volumes:
      - ./agm-data:/root/.antigravity_tools
    mem_limit: 512m
    restart: unless-stopped
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
YML
    fi

    if [ "$use_ais2" = 1 ]; then
      ensure_ais2_geoip "$base"
      cat <<YML

  aistudio2:
    image: $AIS2_IMAGE
    container_name: agy-party-aistudio2
    network_mode: host
    init: true
    environment:
      TZ: Asia/Shanghai
      LISTEN_ADDR: 127.0.0.1:18803
      PREVIEW_LISTEN_ADDR: 127.0.0.1:18804
      PROXY_API_KEY: "\${AISTUDIO2_API_KEY}"
      ADMIN_AUTH_ENABLED: "true"
      ADMIN_USERNAME: "\${AISTUDIO2_ADMIN_USER:-admin}"
      ADMIN_PASSWORD: "\${AISTUDIO2_ADMIN_PASSWORD}"
      AUTO_START: "true"
      WAA_BACKEND: spidermonkey
      WARM_WORKER_LIMIT: "2"
      MAX_ACTIVE_WORKERS: "6"
    volumes:
      - ./data/aistudio2api:/data
    mem_limit: 512m
    restart: unless-stopped
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
YML
    fi

    if [ "$use_vertex" = 1 ]; then
      mkdir -p "$base/vertex/auths" "$base/vertex/logs"
      cat <<YML

  vertex-cpa:
    image: $CPA_IMAGE
    container_name: agy-party-vertex-cpa
    ports:
      - "127.0.0.1:8318:8317"
    volumes:
      - ./vertex/config.yaml:/CLIProxyAPI/config.yaml
      - ./vertex/auths:/root/.cli-proxy-api
      - ./vertex/logs:/CLIProxyAPI/logs
    mem_limit: 256m
    restart: unless-stopped
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
YML
    fi
  } > "$base/docker-compose.yml"
}

write_nginx_conf() {
  local domain="$1" port="$2" bp="$3"
  command -v nginx >/dev/null 2>&1 || die "未检测到 nginx，请先安装或去掉 --nginx 参数"
  local conf=/etc/nginx/conf.d/agy-party.conf
  local loc="${bp:-/}"
  [ "$loc" = / ] || loc="${loc}/"
  cat > "$conf" <<NEOF
server {
    listen 80;
    server_name $domain;

    location $loc {
        proxy_pass http://127.0.0.1:$port;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1200s;
        proxy_send_timeout 1200s;
        proxy_buffering off;
        proxy_request_buffering off;
        client_max_body_size 50m;
    }
}
NEOF
  nginx -t && (systemctl reload nginx 2>/dev/null || nginx -s reload)
  say "已写入 Nginx 反向代理配置：$conf（请用 certbot 或面板补充 HTTPS）"
}

print_done() {
  local base="$1" mode="$2" ip="$3" port="$4" bp="$5" pub="$6" auser="$7" apass="$8" genpass="$9"
  local token
  token=$(cat "$base/data/setup-token" 2>/dev/null || true)
  echo
  say "AGY Party 部署 / 升级完成！"
  if [ "$mode" = ip ]; then
    echo "  门户地址    : http://$ip:$port"
    echo "  API 地址    : http://$ip:$port/v1"
    [ -n "$auser" ] && echo "  管理员账号  : $auser"
    [ "$genpass" = 1 ] && echo "  管理员密码  : $apass （自动生成，请妥善保存）"
    echo "  提示        : 记得在防火墙 / 云安全组放行 TCP $port；正式长期使用建议配合域名与 HTTPS。"
  else
    echo "  本机监听    : http://127.0.0.1:$port$bp"
    echo "  公开站点    : $pub"
    echo "  API 地址    : $pub/v1"
    echo "  Discord 回调: $pub/auth/discord/callback"
    echo "  Bot 交互地址: $pub/discord/interactions"
    [ -n "$auser" ] && echo "  管理员账号  : $auser${genpass:+  （密码：$apass）}"
    if [ -n "$token" ]; then
      echo
      echo "  首次初始化  : 打开 $pub/setup 填写 Discord 应用或管理员配置"
      echo "  Setup Token : $token"
    fi
  fi
  if [ "${USED_DEFAULT_AGM:-0}" = 1 ]; then
    echo
    warn "当前内置 AGM 使用默认上游镜像 ($AGM_IMAGE_DEFAULT)。如需多人共享严格请求级隔离，可改用支持 X-AGM-Allowed-Accounts 的 AGM 镜像（--agm-image）。"
  fi
}

# ---------- 确认安装目录 ----------
if [ "$AUTO_UPGRADE" = 0 ] && [ ! -f "$DIR/docker-compose.yml" ] && [ -r /dev/tty ]; then
  ask DIR "安装目录" "$DIR"
fi
mkdir -p "$DIR"; DIR="$(cd "$DIR" && pwd)"

# ---------- 检测已安装：支持 3 种升级路线 ----------
if [ -f "$DIR/docker-compose.yml" ] && [ -f "$DIR/.env" ]; then
  say "检测到已存在安装：$DIR"
  UPGRADE_CHOICE=1
  if [ "$AUTO_UPGRADE" = 0 ]; then
    [ -r /dev/tty ] || die "非交互升级请附加参数 --upgrade"
    echo "  1) 无缝升级（保留全部密码、密钥、数据库与现有组件，更新源码并重建）[默认]" > /dev/tty
    echo "  2) 升级并增配可选组件（加装 AI Studio 2 / Vertex / 自动登录 / 远程浏览器）" > /dev/tty
    echo "  3) 全新重配向导（保留 data/ 数据库，重设全部选项）" > /dev/tty
    ask UPGRADE_CHOICE "选择" "1"
  fi

  TS="$(date +%Y%m%d-%H%M%S)"
  cp "$DIR/.env" "$DIR/.env.bak-$TS"
  cp "$DIR/docker-compose.yml" "$DIR/docker-compose.yml.bak-$TS"
  say "已备份旧配置为 *.bak-$TS（data/ 完整保留）"

  if [ "$UPGRADE_CHOICE" = 1 ]; then
    fetch_source_to "$DIR/app" "$DIR/ops" "$DIR/deploy"
    set -a; . "$DIR/.env"; set +a
    if grep -qE '^[[:space:]]+aistudio2:' "$DIR/docker-compose.yml"; then
      ensure_ais2_geoip "$DIR"
    fi
    say "正在构建并重启 AGY Party…"
    (cd "$DIR" && docker compose build agy-party && docker compose up -d --remove-orphans)
    wait_up "${PORT:-8320}" "${BASE_PATH:-}" || warn "门户在 60 秒内未就绪，请检查：cd $DIR && docker compose logs -n 50 agy-party"
    install_backup_cron "$DIR"
    if [ -n "${PUBLIC_URL:-}" ] && [[ "${PUBLIC_URL:-}" == https://* ]]; then
      print_done "$DIR" "domain" "" "${PORT:-8320}" "${BASE_PATH:-}" "$PUBLIC_URL" "" "" 0
    else
      print_done "$DIR" "ip" "$(detect_ip)" "${PORT:-8320}" "${BASE_PATH:-}" "${PUBLIC_URL:-}" "" "" 0
    fi
    exit 0
  elif [ "$UPGRADE_CHOICE" = 2 ]; then
    fetch_source_to "$DIR/app" "$DIR/ops" "$DIR/deploy"
    set -a; . "$DIR/.env"; set +a
    USE_AGM=0; grep -qE '^[[:space:]]+agm:' "$DIR/docker-compose.yml" && USE_AGM=1
    USE_AIS2=0; grep -qE '^[[:space:]]+aistudio2:' "$DIR/docker-compose.yml" && USE_AIS2=1
    USE_VTX=0; grep -qE '^[[:space:]]+vertex-cpa:' "$DIR/docker-compose.yml" && USE_VTX=1
    BIND="${HOST:-127.0.0.1}"
    PORT="${PORT:-8320}"
    BP="${BASE_PATH:-}"
    if [ "$USE_AIS2" = 0 ] && yesno "是否新增内置 AIStudio2API 容器？" n; then
      USE_AIS2=1
      setenv "$DIR/.env" AISTUDIO2_URL "http://127.0.0.1:18803"
      setenv "$DIR/.env" AISTUDIO2_API_KEY "sk-ais2-$(rand_hex 20)"
      setenv "$DIR/.env" AISTUDIO2_ADMIN_USER "admin"
      setenv "$DIR/.env" AISTUDIO2_ADMIN_PASSWORD "$(rand_hex 12)"
      setenv "$DIR/.env" AISTUDIO2_RECHECK_MINUTES "60"
    fi
    if [ "$USE_VTX" = 0 ] && yesno "是否新增内置 Vertex AI（CLIProxyAPI v8 隔离池）？" n; then
      USE_VTX=1
      V_API="sk-vtx-$(rand_hex 20)"
      V_MGMT="$(rand_hex 24)"
      mkdir -p "$DIR/vertex/auths" "$DIR/vertex/logs"
      sed -e "s|CHANGE-ME-VERTEX-MGMT-KEY|$V_MGMT|" -e "s|CHANGE-ME-VERTEX-API-KEY|$V_API|" "$DIR/deploy/cpa-vertex.example.yaml" > "$DIR/vertex/config.yaml"
      chmod 600 "$DIR/vertex/config.yaml"
      setenv "$DIR/.env" VERTEX_CPA_URL "http://127.0.0.1:8318"
      setenv "$DIR/.env" VERTEX_CPA_API_KEY "$V_API"
      setenv "$DIR/.env" VERTEX_CPA_MGMT_KEY "$V_MGMT"
    fi
    write_compose "$DIR" "$BIND" "$PORT" "$USE_AGM" "$USE_AIS2" "$USE_VTX"
    if [ ! -f "$DIR/ops/autologin/autologin.env" ] && yesno "是否启用买号自动登录 / 403 申诉容器（Camoufox）？" n; then
      setup_autologin "$DIR" "$DIR/.env"
    fi
    if [ ! -f "$DIR/browserd.env" ] && yesno "是否安装共享远程浏览器（ops/browserd.py）？" n; then
      setup_browserd "$DIR" "$DIR/.env" "$BP"
    fi
    (cd "$DIR" && docker compose pull --ignore-buildable || true)
    (cd "$DIR" && docker compose build agy-party && docker compose up -d --remove-orphans)
    wait_up "$PORT" "$BP" || warn "门户在 60 秒内未就绪，请检查日志"
    install_backup_cron "$DIR"
    say "增量配置并升级完成！"
    exit 0
  fi
fi

# ---------- 全新部署 / 完整重配向导 ----------
if [ -z "$MODE" ]; then
  [ -r /dev/tty ] || die "非交互安装请指定 --ip 或 --domain"
  printf '\n选择访问方式：\n  1) IP 直接访问（http://服务器IP:端口，账密登录，无需域名）\n  2) 域名反代（https + Discord 登录，默认推荐）\n' > /dev/tty
  ask MODE_SEL "请输入 1 或 2" "2"
  [ "$MODE_SEL" = 1 ] && MODE=ip || MODE=domain
fi

if [ "$MODE" = ip ]; then
  [ -n "$IP" ] || { d=$(detect_ip); ask IP "服务器公网 IP" "$d"; }
  [ -n "$IP" ] || die "无法探测 IP，请通过 --ip 1.2.3.4 指定"
  [ -z "$PORT_SET" ] && [ -r /dev/tty ] && ask PORT "门户监听端口" "$PORT"
  [ -n "$ADMIN_USER" ] || ask ADMIN_USER "管理员用户名" "admin"
  if [ -z "$ADMIN_PASS" ] && [ -r /dev/tty ]; then
    ask_secret ADMIN_PASS "管理员密码（至少 8 位，直接回车自动生成）"
  fi
  DOMAIN=""; BASE_PATH=""; NGINX=0
  BIND="0.0.0.0"
  COOKIE_SEC="0"
  PUBLIC_URL="http://$IP:$PORT"
else
  [ -n "$DOMAIN" ] || ask DOMAIN "站点域名（例如 party.example.com）" ""
  [ -n "$DOMAIN" ] || die "域名模式必须提供域名"
  DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN%%/*}"
  if [ -z "$BASE_PATH" ] && [ -r /dev/tty ]; then
    ask BASE_PATH "路径前缀（留空或填 / 表示直接挂根路径）" ""
  fi
  [ -z "$PORT_SET" ] && [ -r /dev/tty ] && ask PORT "本机监听端口" "$PORT"
  if [ -n "$BASE_PATH" ] && [ "$BASE_PATH" != "/" ]; then
    BASE_PATH="/${BASE_PATH#/}"; BASE_PATH="${BASE_PATH%/}"
  else
    BASE_PATH=""
  fi
  BIND="127.0.0.1"
  COOKIE_SEC="1"
  PUBLIC_URL="https://$DOMAIN$BASE_PATH"
fi

GENPASS=0
if [ -n "$ADMIN_USER" ] && [ -z "$ADMIN_PASS" ]; then
  ADMIN_PASS="$(rand_hex 8)"; GENPASS=1
fi
[ -z "$ADMIN_PASS" ] || [ "${#ADMIN_PASS}" -ge 8 ] || die "管理员密码至少 8 位"
[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "端口无效：$PORT"

# ---------- 选择核心 AGM 后端 ----------
if [ -z "$AGM_MODE" ]; then
  if [ -r /dev/tty ]; then
    printf '\nAntigravity Manager（AGM）后端配置：\n  1) 一起启动内置 AGM 容器（全自动生成密钥）[推荐]\n  2) 连接我宿主机或局域网已有的 AGM\n' > /dev/tty
    ask AGM_SEL "选择" "1"
    [ "$AGM_SEL" = 2 ] && AGM_MODE=external || AGM_MODE=builtin
  else
    AGM_MODE=builtin
  fi
fi

USED_DEFAULT_AGM=0
USE_AGM=0
if [ "$AGM_MODE" = builtin ]; then
  USE_AGM=1
  AGM_URL="http://127.0.0.1:8890"
  AGM_API_KEY="sk-agm-$(rand_hex 20)"
  AGM_ADMIN_PASSWORD="$(rand_hex 14)"
  [ "$AGM_IMAGE" = "$AGM_IMAGE_DEFAULT" ] && USED_DEFAULT_AGM=1
else
  [ -n "$AGM_URL" ] || ask AGM_URL "已有 AGM 地址" "http://127.0.0.1:8890"
  [ -n "$AGM_API_KEY" ] || ask_secret AGM_API_KEY "AGM API Key"
  [ -n "$AGM_API_KEY" ] || die "AGM API Key 不能为空"
  [ -n "$AGM_ADMIN_PASSWORD" ] || ask_secret AGM_ADMIN_PASSWORD "AGM 管理密码（留空则同 API Key）"
  AGM_ADMIN_PASSWORD="${AGM_ADMIN_PASSWORD:-$AGM_API_KEY}"
fi

# ---------- 可选扩展组件 ----------
USE_AIS2=0
if [ "$WITH_AISTUDIO2" = 1 ]; then USE_AIS2=1
elif [ -z "$WITH_AISTUDIO2" ] && [ -r /dev/tty ]; then
  yesno "是否一起启用内置 AIStudio2API（Gemini Cookie 池）？" n && USE_AIS2=1 || true
fi

USE_VTX=0
if [ "$WITH_VERTEX" = 1 ]; then USE_VTX=1
elif [ -z "$WITH_VERTEX" ] && [ -r /dev/tty ]; then
  yesno "是否一起启用内置 Vertex AI 赠金池（CLIProxyAPI v8 物理隔离）？" n && USE_VTX=1 || true
fi

USE_AUTOLOGIN=0
if [ "$WITH_AUTOLOGIN" = 1 ]; then USE_AUTOLOGIN=1
elif [ -z "$WITH_AUTOLOGIN" ] && [ -r /dev/tty ]; then
  if [ "$(uname -m)" = x86_64 ] && yesno "是否启用买号自动登录 / 403 自动申诉容器（Camoufox）？" n; then
    USE_AUTOLOGIN=1
  fi
fi

USE_BROWSERD=0
if [ "$WITH_BROWSERD" = 1 ]; then USE_BROWSERD=1
elif [ -z "$WITH_BROWSERD" ] && [ -r /dev/tty ]; then
  yesno "是否安装共享远程浏览器（ops/browserd.py，供凭证验证与人工登录用）？" n && USE_BROWSERD=1 || true
fi

if [ "$MODE" = domain ] && [ "$NGINX" = 0 ] && [ -r /dev/tty ] && command -v nginx >/dev/null 2>&1; then
  yesno "检测到已安装 Nginx，是否自动写入反向代理配置？" n && NGINX=1 || true
fi

# ---------- 落盘代码、配置与启动 ----------
mkdir -p "$DIR/data" "$DIR/sf"
chown -R 1000:1000 "$DIR/data" "$DIR/sf" 2>/dev/null || chmod 777 "$DIR/data" "$DIR/sf"
chmod 700 "$DIR/data"

fetch_source_to "$DIR/app" "$DIR/ops" "$DIR/deploy"

umask 077
ENV_FILE="$DIR/.env"
cat > "$ENV_FILE" <<EEOF
# 由 install.sh 生成（权限 600）
HOST=$BIND
PORT=$PORT
DATA_DIR=/app/data
SF_DIR=/app/sf
BASE_PATH=$BASE_PATH
PUBLIC_URL=$PUBLIC_URL
COOKIE_SECURE=$COOKIE_SEC
TRUST_PROXY=1
AGM_BASE_URL=$AGM_URL
AGM_API_KEY=$AGM_API_KEY
AGM_ADMIN_PASSWORD=$AGM_ADMIN_PASSWORD
AGM_KEEPALIVE_MS=15000
ALLOW_HEADER=X-AGM-Allowed-Accounts
QUOTA_REFRESH_MINUTES=15
MAX_BODY_MB=20
UPSTREAM_TIMEOUT_MS=1200000
USAGE_RETENTION_DAYS=90
EEOF
chmod 600 "$ENV_FILE"
umask 022

if [ "$USE_AIS2" = 1 ]; then
  setenv "$ENV_FILE" AISTUDIO2_URL "http://127.0.0.1:18803"
  setenv "$ENV_FILE" AISTUDIO2_API_KEY "sk-ais2-$(rand_hex 20)"
  setenv "$ENV_FILE" AISTUDIO2_ADMIN_USER "admin"
  setenv "$ENV_FILE" AISTUDIO2_ADMIN_PASSWORD "$(rand_hex 12)"
  setenv "$ENV_FILE" AISTUDIO2_RECHECK_MINUTES "60"
fi

if [ "$USE_VTX" = 1 ]; then
  V_API="sk-vtx-$(rand_hex 20)"
  V_MGMT="$(rand_hex 24)"
  mkdir -p "$DIR/vertex/auths" "$DIR/vertex/logs"
  sed -e "s|CHANGE-ME-VERTEX-MGMT-KEY|$V_MGMT|" -e "s|CHANGE-ME-VERTEX-API-KEY|$V_API|" "$DIR/deploy/cpa-vertex.example.yaml" > "$DIR/vertex/config.yaml"
  chmod 600 "$DIR/vertex/config.yaml"
  setenv "$ENV_FILE" VERTEX_CPA_URL "http://127.0.0.1:8318"
  setenv "$ENV_FILE" VERTEX_CPA_API_KEY "$V_API"
  setenv "$ENV_FILE" VERTEX_CPA_MGMT_KEY "$V_MGMT"
fi

write_compose "$DIR" "$BIND" "$PORT" "$USE_AGM" "$USE_AIS2" "$USE_VTX"

say "拉取依赖镜像并构建 AGY Party…"
(cd "$DIR" && docker compose pull --ignore-buildable -q || true)
(cd "$DIR" && docker compose build agy-party && docker compose up -d --remove-orphans)

wait_up "$PORT" "$BASE_PATH" || die "门户未能在 60 秒内启动，请运行排查：cd $DIR && docker compose logs agy-party"

if [ -n "$ADMIN_USER" ]; then
  printf '%s\n%s\n' "$ADMIN_USER" "$ADMIN_PASS" \
    | (cd "$DIR" && docker compose exec -T agy-party node --disable-warning=ExperimentalWarning src/admin-cli.ts) \
    || die "创建管理员失败（用户名须为 3-32 位 a-z 0-9 _ . -）"
fi

[ "$USE_AUTOLOGIN" = 1 ] && setup_autologin "$DIR" "$ENV_FILE"
[ "$USE_BROWSERD" = 1 ] && setup_browserd "$DIR" "$ENV_FILE" "$BASE_PATH"

if [ "$USE_AUTOLOGIN" = 1 ] || [ "$USE_BROWSERD" = 1 ]; then
  say "重新加载门户以生效可选扩展配置…"
  (cd "$DIR" && docker compose up -d --force-recreate agy-party)
  wait_up "$PORT" "$BASE_PATH" || warn "门户重启后暂未就绪，请查看日志"
fi

[ "$NGINX" = 1 ] && [ "$MODE" = domain ] && write_nginx_conf "$DOMAIN" "$PORT" "$BASE_PATH"
install_backup_cron "$DIR"
print_done "$DIR" "$MODE" "$IP" "$PORT" "$BASE_PATH" "$PUBLIC_URL" "$ADMIN_USER" "$ADMIN_PASS" "$GENPASS"
