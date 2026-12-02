#!/usr/bin/env bash
# 兼容入口：直接本地或在线转发到 install.sh
set -euo pipefail
REPO="${REPO:-xzhouzhou758/agy-party}"
BRANCH="${BRANCH:-main}"
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/install.sh" ]; then
  exec bash "$(dirname "${BASH_SOURCE[0]}")/install.sh" "$@"
fi
TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
curl -fsSL "https://raw.githubusercontent.com/$REPO/$BRANCH/install.sh" -o "$TMP"
exec bash "$TMP" "$@"
