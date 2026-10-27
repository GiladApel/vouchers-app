#!/bin/sh
# Weekly encrypted offsite backup. Runs on the host (vouchers-offsite.timer), never in a container, so neither
# PocketBase nor n8n ever has the key. Makes a fresh PocketBase backup, encrypts it with $ROOT/backup.key and leaves
# only the ciphertext in $ROOT/offsite, which PocketBase serves read-only to n8n for the Drive upload.
# Refuses to run until Gilad has confirmed he holds a copy of this exact key (fingerprint in backup.key.confirmed).
set -eu

ROOT=${ROOT:-/opt/vouchers}
PB=${PB:-http://127.0.0.1:8090}
KEY="$ROOT/backup.key"
OUT="$ROOT/offsite"
KEEP=3

fail() { echo "offsite-backup: $*" >&2; exit 1; }

[ -s "$KEY" ] || fail "missing $KEY"
FP=$(tr -d '\r\n' < "$KEY" | sha256sum | cut -c1-8)
[ "$(cat "$KEY.confirmed" 2>/dev/null)" = "$FP" ] || fail "key $FP not confirmed (backup.key.confirmed); nothing encrypted"

SECRET=$(grep -E '^N8N_WEBHOOK_SECRET=' "$ROOT/.env" | cut -d= -f2-)
# Header from stdin keeps the secret out of the process list.
NAME=$(printf 'X-Webhook-Secret: %s\n' "$SECRET" | curl -fsS -X POST -H @- -H 'content-type: application/json' -d '{"kind":"weekly"}' "$PB/api/internal/backup/create" \
  | sed -nE 's/.*"name":"(weekly_[0-9]{14}\.zip)".*/\1/p')
[ -n "$NAME" ] || fail "backup create failed"

mkdir -p "$OUT"
umask 077
# Written under a temporary name and renamed, so n8n never picks up a half-written file.
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$KEY" \
  --symmetric --cipher-algo AES256 --compress-algo none \
  --output "$OUT/.partial.gpg" "$ROOT/pb_data/backups/$NAME"
mv "$OUT/.partial.gpg" "$OUT/vouchers-$NAME.gpg"

ls -1 "$OUT" | grep -E '^vouchers-weekly_[0-9]{14}\.zip\.gpg$' | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -f "$OUT/$old"
done

echo "offsite-backup: vouchers-$NAME.gpg $(wc -c < "$OUT/vouchers-$NAME.gpg") bytes, key $FP"
