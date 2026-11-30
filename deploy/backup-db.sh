#!/usr/bin/env bash
# Weekly Neon PostgreSQL backup to Cloudflare R2 (`paperpal-backups`), keeping the newest 4 dumps.
#
# Prerequisites on the server (installed by the admin user; see deploy/README.md §3):
#   - postgresql-client (pg_dump, the same major version as the database or newer)
#   - the AWS CLI v2 (`sudo snap install aws-cli --classic` on Ubuntu 24.04)
#
# Required environment variables (store in e.g. /home/deploy/.paperpal-backup.env, chmod 600):
#   DATABASE_URL               Direct (unpooled) or pooled Neon Postgres URL
#   R2_BACKUP_ENDPOINT_URL     https://<account-id>.r2.cloudflarestorage.com
#   R2_BACKUP_BUCKET           paperpal-backups
#   R2_BACKUP_ACCESS_KEY_ID    Bucket-scoped R2 access key for paperpal-backups
#   R2_BACKUP_SECRET_ACCESS_KEY Bucket-scoped R2 secret key for paperpal-backups
# The file is read by the shell (`. file`), so put every value in single quotes: a Neon URL's
# `&channel_binding=...` would otherwise split the line.
#
# Example cron for the deploy user (`crontab -e`), Sunday 21:00 UTC; pick a quiet hour for you:
#   0 21 * * 0 set -a && . /home/deploy/.paperpal-backup.env && set +a && /home/deploy/paperpal/deploy/backup-db.sh >> /home/deploy/paperpal-backup.log 2>&1

set -euo pipefail

# cron's PATH is only /usr/bin:/bin; the AWS CLI snap lives in /snap/bin.
export PATH="${PATH}:/usr/local/bin:/snap/bin"
# Newer AWS CLI versions add checksums by default that R2 has rejected; send them only when an
# operation requires one (Cloudflare's recommended setting for R2).
export AWS_REQUEST_CHECKSUM_CALCULATION="${AWS_REQUEST_CHECKSUM_CALCULATION:-when_required}"
export AWS_RESPONSE_CHECKSUM_VALIDATION="${AWS_RESPONSE_CHECKSUM_VALIDATION:-when_required}"

KEEP_COUNT="${BACKUP_KEEP_COUNT:-4}"
PREFIX="${BACKUP_PREFIX:-postgres}"

for var in DATABASE_URL R2_BACKUP_ENDPOINT_URL R2_BACKUP_BUCKET R2_BACKUP_ACCESS_KEY_ID R2_BACKUP_SECRET_ACCESS_KEY; do
  if [[ -z "${!var:-}" ]]; then
    echo "ERROR: Required env var ${var} is not set." >&2
    exit 1
  fi
done

for bin in pg_dump gzip aws; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "ERROR: Required binary '${bin}' not found on PATH." >&2
    exit 1
  fi
done

export AWS_ACCESS_KEY_ID="${R2_BACKUP_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_BACKUP_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
FILENAME="paperpal-${STAMP}.sql.gz"
TMPFILE="$(mktemp "/tmp/${FILENAME}.XXXXXX")"
trap 'rm -f "${TMPFILE}"' EXIT

echo "[$(date -u +%FT%TZ)] Starting pg_dump -> ${FILENAME}"
pg_dump --no-owner --no-privileges --format=plain "${DATABASE_URL}" | gzip -9 > "${TMPFILE}"

SIZE_BYTES="$(wc -c < "${TMPFILE}")"
if [[ "${SIZE_BYTES}" -lt 256 ]]; then
  echo "ERROR: Dump file looks unexpectedly small (${SIZE_BYTES} bytes); aborting upload." >&2
  exit 1
fi

S3_URI="s3://${R2_BACKUP_BUCKET}/${PREFIX}/${FILENAME}"
echo "[$(date -u +%FT%TZ)] Uploading ${SIZE_BYTES} bytes to ${S3_URI}"
aws s3 cp "${TMPFILE}" "${S3_URI}" --endpoint-url "${R2_BACKUP_ENDPOINT_URL}"

echo "[$(date -u +%FT%TZ)] Pruning backups beyond the newest ${KEEP_COUNT}"
KEYS="$(
  aws s3api list-objects-v2 \
    --bucket "${R2_BACKUP_BUCKET}" \
    --prefix "${PREFIX}/paperpal-" \
    --endpoint-url "${R2_BACKUP_ENDPOINT_URL}" \
    --query 'reverse(sort_by(Contents, &LastModified))[].Key' \
    --output text
)"

COUNT=0
for KEY in ${KEYS}; do
  [[ "${KEY}" == "None" || -z "${KEY}" ]] && continue
  COUNT=$((COUNT + 1))
  if [[ "${COUNT}" -gt "${KEEP_COUNT}" ]]; then
    echo "[$(date -u +%FT%TZ)] Deleting old backup: ${KEY}"
    aws s3 rm "s3://${R2_BACKUP_BUCKET}/${KEY}" --endpoint-url "${R2_BACKUP_ENDPOINT_URL}"
  fi
done

echo "[$(date -u +%FT%TZ)] Backup complete (kept ${KEEP_COUNT} most recent dumps)."
