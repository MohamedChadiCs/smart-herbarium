#!/bin/sh
# Backs up the database (custom-format dump) and the file storage into one timestamped folder.
# Usage: DATABASE_URL=postgres://... STORAGE_DIR=/data/storage BACKUP_DIR=/backups ./backup.sh [keep_days]
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}" "${STORAGE_DIR:?STORAGE_DIR is required}" "${BACKUP_DIR:?BACKUP_DIR is required}"
KEEP_DAYS="${1:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_DIR/$STAMP"
mkdir -p "$DEST"
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$DEST/database.dump"
tar -C "$STORAGE_DIR" -czf "$DEST/storage.tar.gz" .
( cd "$DEST" && sha256sum database.dump storage.tar.gz > SHA256SUMS )
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +
echo "Backup written to $DEST"
