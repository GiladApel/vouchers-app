#!/bin/bash
# Changes the password of the PocketBase superuser and of the app user (same email) in one go.
# Run on the server so the new password never passes through chat: ssh -t do-server bash /opt/vouchers/deploy/change-password.sh
set -euo pipefail

EMAIL="${1:-gilad5670@gmail.com}"
PB=http://127.0.0.1:8090

read -rsp "New password for $EMAIL (min 12 chars): " PW; echo
read -rsp "Repeat it: " PW2; echo
[ "$PW" = "$PW2" ] || { echo "Passwords do not match"; exit 1; }
[ "${#PW}" -ge 12 ] || { echo "Too short"; exit 1; }

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
P=$(json_escape "$PW")

docker exec vouchers-pb /pb/pocketbase superuser upsert "$EMAIL" "$PW" --dir=/pb/pb_data >/dev/null

TOKEN=$(curl -s -X POST -H "content-type: application/json" -d "{\"identity\":\"$EMAIL\",\"password\":\"$P\"}" "$PB/api/collections/_superusers/auth-with-password" | sed -E 's/.*"token":"([^"]+)".*/\1/')
[ -n "$TOKEN" ] && [ "${#TOKEN}" -gt 50 ] || { echo "Superuser login failed after the change"; exit 1; }

ID=$(curl -s -G -H "Authorization: $TOKEN" --data-urlencode "filter=email='$EMAIL'" "$PB/api/collections/users/records" | sed -E 's/.*"items":\[\{[^}]*"id":"([^"]+)".*/\1/')
[ -n "$ID" ] && [ "${#ID}" -lt 30 ] || { echo "App user $EMAIL not found"; exit 1; }

CODE=$(curl -s -o /dev/null -w '%{http_code}' -X PATCH -H "content-type: application/json" -H "Authorization: $TOKEN" \
  -d "{\"password\":\"$P\",\"passwordConfirm\":\"$P\"}" "$PB/api/collections/users/records/$ID")
[ "$CODE" = "200" ] || { echo "Updating the app user failed (HTTP $CODE)"; exit 1; }

LOGIN=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "content-type: application/json" -d "{\"identity\":\"$EMAIL\",\"password\":\"$P\"}" "$PB/api/collections/users/auth-with-password")
[ "$LOGIN" = "200" ] && echo "Done. Superuser and app login both work with the new password." || { echo "App login check failed (HTTP $LOGIN)"; exit 1; }
