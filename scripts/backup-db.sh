#!/usr/bin/env bash
# Logical backup of the Elite CRM Postgres database.
# Dumps from the running db container, gzips atomically, verifies the archive and prunes old ones.
#
#   backup-db.sh            daily backup (cron): /opt/elite-crm-backups/daily, kept 14 days, copied off-box
#                           when BACKUP_RCLONE_REMOTE is configured (see backup-common.sh)
#   backup-db.sh predeploy  taken by auto-deploy.sh before new containers (and their migrations) start:
#                           /opt/elite-crm-backups/predeploy, newest 10 kept, not copied off-box
#
# Restore: gunzip -c <file>.sql.gz | docker exec -i elite-crm-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/backup-common.sh"

MODE="${1:-daily}"
CONTAINER="${BACKUP_DB_CONTAINER:-elite-crm-db-1}"
RETENTION_DAYS=14
PREDEPLOY_KEEP=10

case "$MODE" in
  daily|predeploy) ;;
  *) log "FAIL: unknown mode '$MODE' (use daily or predeploy)"; exit 2 ;;
esac
BACKUP_DIR="${BACKUP_ROOT}/${MODE}"

TS="$(date -u +%Y%m%d-%H%M%S)"
OUT="${BACKUP_DIR}/elite_crm-${TS}.sql.gz"
TMP="${OUT}.part"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_ROOT" "$BACKUP_DIR" 2>/dev/null || true

if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" != "true" ]; then
  log "FAIL: container $CONTAINER is not running"
  exit 1
fi

# user and database name come from the container's own environment (POSTGRES_USER / POSTGRES_DB)
if docker exec "$CONTAINER" sh -c 'pg_dump -U "${POSTGRES_USER:-elite_crm}" -d "${POSTGRES_DB:-elite_crm}" --clean --if-exists' | gzip -c > "$TMP"; then
  if [ -s "$TMP" ] && gzip -t "$TMP" 2>/dev/null; then
    mv "$TMP" "$OUT"
    log "OK: $OUT ($(du -h "$OUT" | cut -f1))"
    record_run "backup_${MODE}" true "$(basename "$OUT") ($(du -h "$OUT" | cut -f1))"
  else
    rm -f "$TMP"
    log "FAIL: dump was empty or corrupt"
    exit 1
  fi
else
  rm -f "$TMP"
  log "FAIL: pg_dump returned an error"
  exit 1
fi

if [ "$MODE" = "daily" ]; then
  offsite_copy "$OUT" daily
  deleted="$(find "$BACKUP_DIR" -maxdepth 1 -name 'elite_crm-*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -print -delete | wc -l)"
  log "retention: removed ${deleted} backup(s) older than ${RETENTION_DAYS} day(s)"
else
  # names sort by timestamp; keep the newest PREDEPLOY_KEEP
  deleted=0
  while IFS= read -r old; do rm -f -- "$old"; deleted=$((deleted + 1)); done \
    < <(find "$BACKUP_DIR" -maxdepth 1 -name 'elite_crm-*.sql.gz' -type f | sort -r | tail -n +"$((PREDEPLOY_KEEP + 1))")
  log "retention: removed ${deleted} pre-deploy backup(s), keeping the newest ${PREDEPLOY_KEEP}"
fi
