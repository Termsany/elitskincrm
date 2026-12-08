#!/usr/bin/env bash
# Shared settings for backup-db.sh and backup-uploads.sh (sourced, not run).
#
# Backups are kept OUTSIDE the app checkout (/opt/elite-crm) so they never end up in the Docker build
# context or get touched by git. Old backups under /opt/elite-crm/backups are left as they are.
#
# Off-box copy: set BACKUP_RCLONE_REMOTE (e.g. "b2:elite-crm-backups" or "gdrive:elite-crm") in the
# environment or in /opt/elite-crm/.env, and install/configure rclone for root. Without it the backups
# exist only on this server and a warning is logged on every run.

APP_DIR="${APP_DIR:-/opt/elite-crm}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/elite-crm-backups}"

log() { echo "$(date -uIs) $*"; }

# Read a single KEY=value from the app's .env without executing the file.
env_from_dotenv() {
  [ -f "${APP_DIR}/.env" ] || return 0
  { grep -E "^[[:space:]]*$1=" "${APP_DIR}/.env" || true; } | tail -n 1 | cut -d= -f2- | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
  return 0  # a missing key is not an error (grep exits 1 with no match, which would stop a set -e caller)
}

BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-$(env_from_dotenv BACKUP_RCLONE_REMOTE)}"

# record_run <kind> <ok: true|false> <detail> — tells the app about a backup or a deploy (table ops_runs, read by the
# owner's «صحة النظام» page and the daily stale-backup check). Best effort: never fails the caller.
record_run() {
  printf '%s\n' "INSERT INTO ops_runs(kind, ok, detail) VALUES (:'kind', :'ok', :'detail');" \
    | docker exec -i "${BACKUP_DB_CONTAINER:-elite-crm-db-1}" sh -c 'psql -q -v ON_ERROR_STOP=1 -v kind="$1" -v ok="$2" -v detail="$3" -U "${POSTGRES_USER:-elite_crm}" -d "${POSTGRES_DB:-elite_crm}"' _ "$1" "$2" "$3" >/dev/null 2>&1 \
    || log "WARN: could not record the $1 run in the app (ops_runs)"
  return 0
}

# offsite_copy <file> <subdir> — copies one finished backup off the server. Never fails the backup itself.
offsite_copy() {
  local file="$1" subdir="$2"
  if [ -z "$BACKUP_RCLONE_REMOTE" ]; then
    log "WARN: BACKUP_RCLONE_REMOTE is not set — ${file} is stored on this server only (no off-box copy)"
    return 0
  fi
  if ! command -v rclone >/dev/null 2>&1; then
    log "WARN: BACKUP_RCLONE_REMOTE is set but rclone is not installed — ${file} was not copied off the server"
    return 0
  fi
  if timeout 1800 rclone copy --no-traverse "$file" "${BACKUP_RCLONE_REMOTE%/}/${subdir}/"; then
    log "OK: copied off-box to ${BACKUP_RCLONE_REMOTE%/}/${subdir}/"
  else
    log "WARN: off-box copy to ${BACKUP_RCLONE_REMOTE%/}/${subdir}/ failed — the local backup is kept"
  fi
  return 0
}
