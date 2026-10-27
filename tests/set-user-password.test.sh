#!/bin/bash
# Tests deploy/set-user-password.sh against a LOCAL PocketBase (never the server).
# Usage: bash tests/set-user-password.test.sh   (needs .bin/pocketbase.exe or pocketbase on PATH)
set -u
cd "$(dirname "$0")/.."
PBBIN="${PBBIN:-.bin/pocketbase.exe}"
DIR=$(mktemp -d)
PORT=8097
export PB="http://127.0.0.1:$PORT"
ADMIN=admin@test.local
APW='AdminPassw0rd-local'
pass=0; fail=0
check() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS $1"; else fail=$((fail+1)); echo "FAIL $1 $3"; fi; }

"$PBBIN" superuser upsert "$ADMIN" "$APW" --dir="$DIR" >/dev/null
"$PBBIN" serve --http=127.0.0.1:$PORT --dir="$DIR" --migrationsDir=pb_migrations --hooksDir=pb_hooks >"$DIR/pb.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null; sleep 1; rm -rf "$DIR" 2>/dev/null' EXIT
for _ in $(seq 1 30); do curl -s "$PB/api/health" >/dev/null && break; sleep 0.3; done

run() { ADMIN_EMAIL=$ADMIN bash deploy/set-user-password.sh "$@" 2>&1; }
status() { curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "{\"identity\":\"$1\",\"password\":\"$2\"}" "$PB/api/collections/$3/auth-with-password"; }
wait10() { sleep 11; } # PocketBase limits auth attempts per 10s

OUT=$(printf '%s\n\n' "$APW" | run new@example.com); wait10
GEN=$(printf '%s' "$OUT" | sed -nE 's/^Generated password: (.*)$/\1/p')
check "creates user and verifies login" "$([[ "$OUT" == *"User created: new@example.com"* ]] && echo 1)" "$OUT"
HH1=$(printf '%s' "$OUT" | sed -nE 's/.*household ([a-z0-9]{15}).*/\1/p')
check "a new user gets a household of their own (printed)" "$([[ -n "$HH1" ]] && echo 1)" "$OUT"
check "generated password is 20 alphanumeric chars" "$([[ "$GEN" =~ ^[A-Za-z0-9]{20}$ ]] && echo 1)" "$GEN"
check "generated password logs in as app user" "$([ "$(status new@example.com "$GEN" users)" = 200 ] && echo 1)"; wait10
check "app user is not a superuser" "$([ "$(status new@example.com "$GEN" _superusers)" = 400 ] && echo 1)"; wait10

OUT=$(printf '%s\n%s\n%s\n' "$APW" 'My$pecial"Pass\word-123' 'My$pecial"Pass\word-123' | run new@example.com); wait10
check "resets an existing user (special characters)" "$([[ "$OUT" == *"Password updated for existing user"* ]] && echo 1)" "$OUT"
check "old generated password no longer works" "$([ "$(status new@example.com "$GEN" users)" = 400 ] && echo 1)"; wait10

OUT=$(printf '%s\n%s\n%s\n' "$APW" 'aaaaaaaaaaaaaaaa' 'bbbbbbbbbbbbbbbb' | run new@example.com)
check "rejects mismatched passwords" "$([[ "$OUT" == *"do not match"* ]] && echo 1)" "$OUT"
OUT=$(printf '%s\n%s\n%s\n' "$APW" 'short' 'short' | run new@example.com)
check "rejects short passwords" "$([[ "$OUT" == *"Too short"* ]] && echo 1)" "$OUT"; wait10

OUT=$(printf '%s\n\n' "$APW" | HOUSEHOLD="$HH1" run partner@example.com); wait10
check "HOUSEHOLD= adds the user to an existing household" "$([[ "$OUT" == *"household $HH1"* ]] && echo 1)" "$OUT"
OUT=$(printf '%s\n' "$APW" | HOUSEHOLD="not-an-id" run x@example.com); CODE=$?
check "a malformed HOUSEHOLD is refused" "$([[ $CODE -ne 0 && "$OUT" == *"15-character"* ]] && echo 1)" "$OUT"

OUT=$(printf '%s\n' 'wrong-admin-password' | run new@example.com); CODE=$?
check "wrong admin password fails clearly" "$([[ "$OUT" == *"Admin login failed"* && $CODE -ne 0 ]] && echo 1)" "$OUT"
OUT=$(run); CODE=$?
check "missing email prints usage" "$([[ $CODE -ne 0 ]] && echo 1)" "$OUT"

echo; echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
