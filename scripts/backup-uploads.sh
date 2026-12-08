#!/usr/bin/env bash
# Daily backup of uploaded files kept on disk (visit & task attachments) — the DB dump does not include them.
# Written to /opt/elite-crm-backups/uploads (outside the app checkout), kept 14 days, copied off-box when
# BACKUP_RCLONE_REMOTE is configured (see backup-common.sh).
# Restore: docker run --rm -v elite-crm_uploads:/u -v /opt/elite-crm-backups/uploads:/b postgres:16-alpine sh -c "cd /u && tar xzf /b/<file>.tar.gz"
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/backup-common.sh"

VOLUME="${BACKUP_UPLOADS_VOLUME:-elite-crm_uploads}"
BACKUP_DIR="${BACKUP_ROOT}/uploads"
RETENTION_DAYS=14
TS="$(date -u +%Y%m%d-%H%M%S)"
NAME="uploads-${TS}.tar.gz"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_ROOT" "$BACKUP_DIR" 2>/dev/null || true
if ! docker volume inspect "$VOLUME" >/dev/null 2>&1; then log "FAIL: volume $VOLUME not found"; exit 1; fi
if ! docker run --rm -v "${VOLUME}:/u:ro" -v "${BACKUP_DIR}:/b" postgres:16-alpine sh -c "cd /u && tar czf /b/${NAME}.part . && gzip -t /b/${NAME}.part"; then
  rm -f "${BACKUP_DIR}/${NAME}.part"
  log "FAIL: could not archive volume $VOLUME"
  exit 1
fi
mv "${BACKUP_DIR}/${NAME}.part" "${BACKUP_DIR}/${NAME}"
FILES=$(tar tzf "${BACKUP_DIR}/${NAME}" | grep -vc '/$' || true)
log "OK: ${BACKUP_DIR}/${NAME} ($(du -h "${BACKUP_DIR}/${NAME}" | cut -f1), ${FILES} files)"
record_run backup_uploads true "${NAME} ($(du -h "${BACKUP_DIR}/${NAME}" | cut -f1), ${FILES} files)"
offsite_copy "${BACKUP_DIR}/${NAME}" uploads
deleted="$(find "$BACKUP_DIR" -maxdepth 1 -name 'uploads-*.tar.gz' -type f -mtime +"$RETENTION_DAYS" -print -delete | wc -l)"
log "retention: removed ${deleted} archive(s) older than ${RETENTION_DAYS} day(s)"
