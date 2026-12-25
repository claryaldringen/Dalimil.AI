#!/usr/bin/env bash
# Daily backup of the database and the uploaded files; keeps the last 7 days.
set -euo pipefail
# The dump holds password hashes: readable by root only.
umask 077

BACKUP_DIR="/var/backups/dalimil"
UPLOAD_DIR="/opt/dalimil-uploads"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
runuser -u postgres -- pg_dump dalimil | gzip > "$BACKUP_DIR/db-$STAMP.sql.gz"
if [ -d "$UPLOAD_DIR" ]; then
  tar -czf "$BACKUP_DIR/uploads-$STAMP.tar.gz" -C "$UPLOAD_DIR" .
fi
find "$BACKUP_DIR" -type f -mtime +7 -delete
