#!/bin/bash
# Tests deploy/offsite-backup.sh against a LOCAL PocketBase in a temp ROOT (never the server).
# Usage: bash tests/offsite-backup.test.sh   (needs .bin/pocketbase.exe or PBBIN, gpg, sha256sum)
set -u
cd "$(dirname "$0")/.."
PBBIN="${PBBIN:-.bin/pocketbase.exe}"
export ROOT=$(mktemp -d)
PORT=8098
export PB="http://127.0.0.1:$PORT"
pass=0; fail=0
check() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS $1"; else fail=$((fail+1)); echo "FAIL $1 $3"; fi; }

mkdir -p "$ROOT/pb_data"
echo "N8N_WEBHOOK_SECRET=testsecret" > "$ROOT/.env"
N8N_WEBHOOK_SECRET=testsecret OFFSITE_DIR="$ROOT/offsite" "$PBBIN" serve --http=127.0.0.1:$PORT --dir="$ROOT/pb_data" \
  --migrationsDir=pb_migrations --hooksDir=pb_hooks >"$ROOT/pb.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null; sleep 1; rm -rf "$ROOT" 2>/dev/null' EXIT
for _ in $(seq 1 30); do curl -s "$PB/api/health" >/dev/null && break; sleep 0.3; done

run() { sh deploy/offsite-backup.sh 2>&1; }
gpgfiles() { ls "$ROOT/offsite" 2>/dev/null | grep -cE '^vouchers-weekly_[0-9]{14}\.zip\.gpg$'; }

OUT=$(run); CODE=$?
check "refuses without a key" "$([[ $CODE -ne 0 && "$OUT" == *"missing"* ]] && echo 1)" "$OUT"

openssl rand -base64 48 > "$ROOT/backup.key"
KEYTEXT=$(tr -d '\r\n' < "$ROOT/backup.key")
FP=$(printf '%s' "$KEYTEXT" | sha256sum | cut -c1-8)
OUT=$(run); CODE=$?
check "refuses until the key is confirmed, and encrypts nothing" "$([[ $CODE -ne 0 && "$OUT" == *"not confirmed"* && "$(gpgfiles)" = 0 ]] && echo 1)" "$OUT"
echo deadbeef > "$ROOT/backup.key.confirmed"
OUT=$(run); CODE=$?
check "refuses when the confirmed fingerprint is for another key" "$([[ $CODE -ne 0 && "$(gpgfiles)" = 0 ]] && echo 1)" "$OUT"

echo "$FP" > "$ROOT/backup.key.confirmed"
OUT=$(run); CODE=$?
check "encrypts once confirmed" "$([[ $CODE -eq 0 && "$(gpgfiles)" = 1 ]] && echo 1)" "$OUT"
check "output names the file and fingerprint, never the key" "$([[ "$OUT" == *"key $FP"* && "$OUT" != *"$KEYTEXT"* ]] && echo 1)" "$OUT"
check "no plaintext or partial file in the offsite folder" "$([ "$(ls -A "$ROOT/offsite" | grep -vcE '\.zip\.gpg$')" = 0 ] && echo 1)" "$(ls -A "$ROOT/offsite")"

ENC=$(ls "$ROOT/offsite" | tail -1)
PLAIN="$ROOT/pb_data/backups/${ENC#vouchers-}"; PLAIN="${PLAIN%.gpg}"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$ROOT/backup.key" -d -o "$ROOT/restored.zip" "$ROOT/offsite/$ENC" 2>/dev/null
check "decrypts with the key to exactly the PocketBase backup" "$(cmp -s "$ROOT/restored.zip" "$PLAIN" && echo 1)"
check "the decrypted file is a zip with the database" "$(unzip -l "$ROOT/restored.zip" 2>/dev/null | grep -q ' data.db$' && echo 1)"
echo wrong-passphrase > "$ROOT/wrong.key"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$ROOT/wrong.key" -d -o "$ROOT/nope.zip" "$ROOT/offsite/$ENC" 2>/dev/null; CODE=$?
check "a wrong passphrase fails" "$([ $CODE -ne 0 ] && echo 1)"
check "the ciphertext is not a readable zip" "$([ "$(head -c 2 "$ROOT/offsite/$ENC")" != "PK" ] && echo 1)"

for _ in 1 2 3; do sleep 1.1; run >/dev/null; done
check "keeps the last 3 encrypted copies" "$([ "$(gpgfiles)" = 3 ] && echo 1)" "$(ls "$ROOT/offsite")"
LATEST=$(curl -s -H 'X-Webhook-Secret: testsecret' "$PB/api/internal/backup/offsite/latest")
check "PocketBase serves the newest one as latest" "$([[ "$LATEST" == *"$(ls "$ROOT/offsite" | sort | tail -1)"* ]] && echo 1)" "$LATEST"

echo; echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
