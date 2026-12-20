#!/usr/bin/env bash
# Restore drill: proves that a database dump and an uploads archive, made the way backup-db.sh and backup-uploads.sh
# make them, restore to the same data — table by table and file by file.
#
#   restore-drill.sh --fixture            back up the test database in DATABASE_URL (plus a small set of attachment rows
#                                         and files it adds, then removes), restore both, compare. Used by CI.
#   restore-drill.sh --fixture --tamper   same, then damages one restored row and one restored file: the comparison
#                                         must FAIL (exit 1). Proves the check can tell a bad restore from a good one.
#   restore-drill.sh --dump F.sql.gz [--uploads F.tar.gz] [--upload-prefix /tmp/elite-crm-uploads]
#                                         restore real backup files into a scratch database and check that they load,
#                                         that every table has rows to report, and that every file the database points
#                                         at is in the archive. Nothing to compare against, so no row-by-row check.
#
# Writes only to a scratch database named <database>_restore next to DATABASE_URL, and DATABASE_URL itself must be a
# local, test-named database (scripts/test-db-guard.mjs) — the drill never runs against the live database.
# Needs pg_dump / psql of the server's major version, gzip, tar, sha256sum and node.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."

FIXTURE=0; TAMPER=0; KEEP=0; DUMP=""; UPLOADS=""; PREFIX=""
while [ $# -gt 0 ]; do case "$1" in
  --fixture) FIXTURE=1 ;; --tamper) TAMPER=1 ;; --keep) KEEP=1 ;;
  --dump) DUMP="$2"; shift ;; --uploads) UPLOADS="$2"; shift ;; --upload-prefix) PREFIX="$2"; shift ;;
  *) echo "restore-drill: unknown option $1" >&2; exit 2 ;;
esac; shift; done
if [ "$FIXTURE" = 0 ] && [ -z "$DUMP" ]; then echo "restore-drill: pass --fixture or --dump FILE" >&2; exit 2; fi
log() { echo "restore-drill: $*"; }

# the guard, and the two URLs derived from DATABASE_URL: the scratch database and the server's maintenance database
eval "$(node --input-type=module -e '
  import { requireIsolatedDb } from "./scripts/test-db-guard.mjs";
  const g = requireIsolatedDb("restore-drill");
  const swap = name => process.env.DATABASE_URL.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
  const q = s => `\x27${s.replace(/\x27/g, `\x27\\\x27\x27`)}\x27`;
  console.log(`SRC_DB=${q(g.database)}; RESTORE_DB=${q(g.database + "_restore")}; RESTORE_URL=${q(swap(g.database + "_restore"))}; ADMIN_URL=${q(swap("postgres"))}`);
')"
SRC_URL="$DATABASE_URL"
WORK="$(mktemp -d)"; SRC_UPLOADS="${UPLOAD_DIR:-}"; FIXTURE_TAG="restore-drill-$$"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

cleanup() {
  status=$?
  if [ "$FIXTURE" = 1 ]; then
    "${PSQL[@]}" "$SRC_URL" -c "DELETE FROM expenses WHERE merchant='$FIXTURE_TAG'; DELETE FROM visits WHERE notes='$FIXTURE_TAG attachment fixture'; DELETE FROM doctors WHERE name='$FIXTURE_TAG'; DELETE FROM clinics WHERE name='$FIXTURE_TAG clinic';" >/dev/null 2>&1 || true
  fi
  if [ "$KEEP" = 0 ]; then
    "${PSQL[@]}" "$ADMIN_URL" -c "DROP DATABASE IF EXISTS \"$RESTORE_DB\"" >/dev/null 2>&1 || true
    rm -rf "$WORK"
  else log "kept: $WORK and database $RESTORE_DB"; fi
  exit $status
}
trap cleanup EXIT

# one line per table: name, row count, checksum of all rows (order-independent)
fingerprint() {
  "${PSQL[@]}" -At "$1" <<'SQL'
SELECT format('SELECT %L || ''|'' || count(*) || ''|'' || md5(coalesce(string_agg(md5(t::text), '''' ORDER BY md5(t::text)), '''')) FROM %I.%I t',
  tablename, schemaname, tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename \gexec
SQL
}
manifest() { (cd "$1" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum); }

if [ "$FIXTURE" = 1 ]; then
  # attachment rows and files of our own, so the drill always has uploads to carry across
  SRC_UPLOADS="$WORK/uploads-source"; PREFIX="$SRC_UPLOADS"
  mkdir -p "$SRC_UPLOADS/visits" "$SRC_UPLOADS/expenses"
  printf 'drill visit attachment %s\n' "$FIXTURE_TAG" > "$SRC_UPLOADS/visits/$FIXTURE_TAG.txt"
  head -c 4096 /dev/urandom > "$SRC_UPLOADS/expenses/$FIXTURE_TAG.bin"
  "${PSQL[@]}" "$SRC_URL" -v tag="$FIXTURE_TAG" -v dir="$SRC_UPLOADS" <<'SQL' || { log "FAIL: could not add the fixture rows — is the test data seeded (node scripts/test-seed.mjs)?"; exit 1; }
BEGIN;
INSERT INTO doctors(name, clinic_name, city) VALUES (:'tag', :'tag' || ' clinic', 'Riyadh');
INSERT INTO visits(doctor_id, sales_rep_id, notes, status)
  SELECT d.id, u.id, :'tag' || ' attachment fixture', 'completed' FROM doctors d, (SELECT id FROM users WHERE role='sales_rep' ORDER BY email LIMIT 1) u WHERE d.name = :'tag';
INSERT INTO visit_attachments(visit_id, file_name, file_path)
  SELECT v.id, 'drill.txt', :'dir' || '/visits/' || :'tag' || '.txt' FROM visits v WHERE v.notes = :'tag' || ' attachment fixture';
INSERT INTO expenses(rep_id, category_id, expense_date, amount, merchant)
  SELECT u.id, c.id, current_date, 12.50, :'tag' FROM (SELECT id FROM users WHERE role='sales_rep' ORDER BY email LIMIT 1) u, (SELECT id FROM expense_categories ORDER BY code LIMIT 1) c;
INSERT INTO expense_receipts(expense_id, file_name, file_path, mime_type, size_bytes)
  SELECT e.id, 'drill.bin', :'dir' || '/expenses/' || :'tag' || '.bin', 'application/octet-stream', 4096 FROM expenses e WHERE e.merchant = :'tag';
DO $$ BEGIN IF (SELECT count(*) FROM visit_attachments a JOIN visits v ON v.id=a.visit_id WHERE v.notes LIKE 'restore-drill-%') = 0 THEN RAISE EXCEPTION 'no rep to attach the fixture to'; END IF; END $$;
COMMIT;
SQL
  DUMP="$WORK/elite_crm-drill.sql.gz"; UPLOADS="$WORK/uploads-drill.tar.gz"
  # the same commands as backup-db.sh and backup-uploads.sh, minus docker
  pg_dump "$SRC_URL" --clean --if-exists | gzip -c > "$DUMP.part"
  [ -s "$DUMP.part" ] && gzip -t "$DUMP.part" && mv "$DUMP.part" "$DUMP"
  (cd "$SRC_UPLOADS" && tar czf "$UPLOADS.part" . && gzip -t "$UPLOADS.part") && mv "$UPLOADS.part" "$UPLOADS"
  fingerprint "$SRC_URL" > "$WORK/db-source.txt"
  pg_dump "$SRC_URL" --schema-only --no-owner | grep -vE '^(--|$|\\|SET |SELECT pg_catalog)' > "$WORK/schema-source.sql"
  manifest "$SRC_UPLOADS" > "$WORK/files-source.txt"
  log "backup taken: $(du -h "$DUMP" | cut -f1) dump, $(wc -l < "$WORK/files-source.txt") file(s) in the archive"
fi

[ -s "$DUMP" ] && gzip -t "$DUMP" || { log "FAIL: $DUMP is missing, empty or not a valid gzip"; exit 1; }

# restore: the command documented in backup-db.sh, into the scratch database
"${PSQL[@]}" "$ADMIN_URL" -c "DROP DATABASE IF EXISTS \"$RESTORE_DB\"" -c "CREATE DATABASE \"$RESTORE_DB\""
gunzip -c "$DUMP" | "${PSQL[@]}" "$RESTORE_URL" >/dev/null 2>"$WORK/restore.err" || { log "FAIL: the dump did not load:"; tail -n 5 "$WORK/restore.err"; exit 1; }
mkdir -p "$WORK/uploads-restored"
if [ -n "$UPLOADS" ]; then
  gzip -t "$UPLOADS" || { log "FAIL: $UPLOADS is not a valid gzip"; exit 1; }
  tar xzf "$UPLOADS" -C "$WORK/uploads-restored"
fi

if [ "$TAMPER" = 1 ]; then
  "${PSQL[@]}" "$RESTORE_URL" -c "UPDATE expenses SET amount = amount + 1 WHERE merchant='$FIXTURE_TAG'"
  printf 'x' >> "$WORK/uploads-restored/visits/$FIXTURE_TAG.txt"
  log "tamper: changed one restored row and one restored file on purpose"
fi

fail=0
fingerprint "$RESTORE_URL" > "$WORK/db-restored.txt"
tables=$(wc -l < "$WORK/db-restored.txt"); rows=$(awk -F'|' '{s+=$2} END{print s+0}' "$WORK/db-restored.txt")
migrations=$("${PSQL[@]}" -At "$RESTORE_URL" -c "SELECT count(*) FROM schema_migrations")
log "restored: $tables tables, $rows rows, $migrations migrations recorded"
[ "$tables" -gt 0 ] && [ "$migrations" -gt 0 ] || { log "FAIL: the restored database is empty"; fail=1; }

if [ "$FIXTURE" = 1 ]; then
  if diff "$WORK/db-source.txt" "$WORK/db-restored.txt" > "$WORK/db.diff"; then log "database: MATCH (every table: same row count and checksum)"
  else log "database: MISMATCH in $(grep -c '^<' "$WORK/db.diff") table(s): $(grep '^<' "$WORK/db.diff" | cut -d'|' -f1 | tr -d '< ' | tr '\n' ' ')"; fail=1; fi
  pg_dump "$RESTORE_URL" --schema-only --no-owner | grep -vE '^(--|$|\\|SET |SELECT pg_catalog)' > "$WORK/schema-restored.sql"
  if diff -q "$WORK/schema-source.sql" "$WORK/schema-restored.sql" >/dev/null; then log "schema: MATCH"; else log "schema: MISMATCH"; fail=1; fi
  manifest "$WORK/uploads-restored" > "$WORK/files-restored.txt"
  if diff "$WORK/files-source.txt" "$WORK/files-restored.txt" > "$WORK/files.diff"; then log "attachments: MATCH ($(wc -l < "$WORK/files-restored.txt") file(s), same sha256)"
  else log "attachments: MISMATCH in $(grep -c '^[<>]' "$WORK/files.diff") line(s)"; fail=1; fi
fi

# every file the restored database points at must be in the restored archive
if [ -n "$UPLOADS" ]; then
  refs=$("${PSQL[@]}" -At "$RESTORE_URL" <<'SQL'
SELECT format('SELECT file_path FROM %I.%I WHERE file_path IS NOT NULL', table_schema, table_name)
FROM information_schema.columns WHERE table_schema='public' AND column_name='file_path' ORDER BY table_name \gexec
SQL
  )
  total=0; missing=0
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    total=$((total + 1)); rel="${p#"${PREFIX%/}"/}"
    if [ "$rel" = "$p" ] || [ ! -f "$WORK/uploads-restored/$rel" ]; then missing=$((missing + 1)); fi
  done <<< "$refs"
  if [ "$missing" = 0 ]; then log "references: MATCH ($total file path(s) in the database, all present in the archive)"
  elif [ "$FIXTURE" = 1 ]; then
    # the test database may carry rows from other tests whose files were never real; only the drill's own must be there
    own=$("${PSQL[@]}" -At "$RESTORE_URL" -c "SELECT count(*) FROM (SELECT file_path FROM visit_attachments UNION ALL SELECT file_path FROM expense_receipts) f WHERE file_path LIKE '%$FIXTURE_TAG%'")
    found=$(find "$WORK/uploads-restored" -type f -name "$FIXTURE_TAG.*" | wc -l)
    if [ "$own" = 2 ] && [ "$found" = 2 ]; then log "references: MATCH for the drill's 2 attachments ($missing other path(s) in this test database have no file)"
    else log "references: MISMATCH — the drill's own attachments did not come back ($own row(s), $found file(s))"; fail=1; fi
  else log "references: MISMATCH — $missing of $total file path(s) in the database are not in the archive (prefix: ${PREFIX:-none})"; fail=1; fi
fi

if [ "$fail" = 0 ]; then log "OK: the backup restores to matching data"; else log "FAIL: the restore does not match the backup"; exit 1; fi
