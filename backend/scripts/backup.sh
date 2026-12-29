#!/usr/bin/env bash
set -euo pipefail

# Safe SQLite + product uploads backup for Rajput Decora (Node.js / PM2)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DB_FILE="${DB_PATH:-${BACKEND_DIR}/decora.sqlite}"
UPLOADS_DIR="${UPLOADS_DIR:-${BACKEND_DIR}/uploads/products}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/rajput-decora}"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"

echo "Backing up SQLite database (${DB_FILE})..."
node -e "
  import Database from '${BACKEND_DIR}/node_modules/better-sqlite3/lib/index.js';
  const db = new Database('${DB_FILE}');
  db.backup('${BACKUP_DIR}/decora-${STAMP}.sqlite').then(() => process.exit(0));
"

echo "Backing up product uploads (${UPLOADS_DIR})..."
tar -czf "${BACKUP_DIR}/uploads-${STAMP}.tar.gz" -C "$(dirname "$UPLOADS_DIR")" "$(basename "$UPLOADS_DIR")"

# Keep last 14 days of backups
find "$BACKUP_DIR" -type f -mtime +14 -delete
echo "Backup complete in ${BACKUP_DIR}"
