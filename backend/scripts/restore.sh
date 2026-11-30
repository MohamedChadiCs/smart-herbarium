#!/bin/sh
# Restores a backup made by backup.sh into an EMPTY database (with the postgis extension available) and an empty storage dir.
# Usage: DATABASE_URL=postgres://... STORAGE_DIR=/data/storage ./restore.sh /backups/20260101T000000Z
set -eu
SRC="${1:?backup folder is required}"
: "${DATABASE_URL:?DATABASE_URL is required}" "${STORAGE_DIR:?STORAGE_DIR is required}"
( cd "$SRC" && sha256sum -c SHA256SUMS )
psql "$DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS postgis' >/dev/null
pg_restore --no-owner --dbname="$DATABASE_URL" "$SRC/database.dump"
mkdir -p "$STORAGE_DIR" && tar -C "$STORAGE_DIR" -xzf "$SRC/storage.tar.gz"
echo "Restored. Now run: npm run db:check -- --files"
