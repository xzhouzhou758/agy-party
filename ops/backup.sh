#!/bin/sh
# Daily backup of AGY Party state on this host; keeps the newest $KEEP archives.
# Uses Python sqlite3 online backup API so WAL database is copied cleanly without locking.
set -eu
BASE=${AGY_DIR:-/opt/agy-party}
DEST=${BACKUP_DEST:-/root/agy-party-backups}
KEEP=${BACKUP_KEEP:-7}
umask 077
mkdir -p "$DEST"
TS=$(date +%Y%m%d-%H%M%S)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [ -f "$BASE/data/portal.db" ]; then
  python3 -I -c '
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst); dst.close(); src.close()
' "$BASE/data/portal.db" "$TMP/portal.db"
fi

ARGS=""
[ -f "$TMP/portal.db" ] && ARGS="$ARGS $TMP/portal.db"
for p in "$BASE/data/secret.key" "$BASE/data/pet-avatars" "$BASE/.env" "$BASE/docker-compose.yml" "$BASE/agm-data" "$BASE/vertex/config.yaml" "$BASE/vertex/auths" "$BASE/autologin/autologin.env" "$BASE/browserd.env"; do
  [ -e "$p" ] && ARGS="$ARGS $p"
done

# shellcheck disable=SC2086
tar czf "$DEST/agy-party-$TS.tar.gz" $ARGS 2>/dev/null || true

ls -1t "$DEST"/agy-party-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
echo "$(date '+%F %T') ok $DEST/agy-party-$TS.tar.gz $(du -h "$DEST/agy-party-$TS.tar.gz" | cut -f1)"
