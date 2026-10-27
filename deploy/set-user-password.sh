#!/bin/bash
# Creates an app user (or resets that user's password). The user is a regular account, never a superuser.
# Invite links (#/settings, admin section) are the normal way to add people; this script is for emergencies.
# Run on the server so passwords never pass through chat:
#   ssh -t do-server bash /opt/vouchers/deploy/set-user-password.sh someone@example.com
# A new user gets a household of their own; to add them to an existing household instead:
#   ssh -t do-server HOUSEHOLD=<household id> bash /opt/vouchers/deploy/set-user-password.sh someone@example.com
set -euo pipefail

EMAIL="${1:?usage: set-user-password.sh EMAIL}"
ADMIN_EMAIL="${ADMIN_EMAIL:-gilad5670@gmail.com}"
PB="${PB:-http://127.0.0.1:8090}"
HOUSEHOLD="${HOUSEHOLD:-}"
[ -z "$HOUSEHOLD" ] || [[ "$HOUSEHOLD" =~ ^[a-z0-9]{15}$ ]] || { echo "HOUSEHOLD must be a 15-character record id"; exit 1; }

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

read -rsp "Your admin password ($ADMIN_EMAIL): " ADMIN; echo
TOKEN=$(curl -s -X POST -H "content-type: application/json" -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$(json_escape "$ADMIN")\"}" "$PB/api/collections/_superusers/auth-with-password" | sed -nE 's/.*"token":"([^"]+)".*/\1/p')
[ -n "$TOKEN" ] || { echo "Admin login failed: wrong password, or too many attempts (wait 10 seconds and try again)"; exit 1; }

read -rsp "Password for $EMAIL (min 12 chars, or just Enter to generate one): " PW; echo
GENERATED=0
if [ -z "$PW" ]; then
  PW=$(head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)
  GENERATED=1
else
  read -rsp "Repeat it: " PW2; echo
  [ "$PW" = "$PW2" ] || { echo "Passwords do not match"; exit 1; }
  [ "${#PW}" -ge 12 ] || { echo "Too short"; exit 1; }
fi
P=$(json_escape "$PW")

ID=$(curl -s -G -H "Authorization: $TOKEN" --data-urlencode "filter=email='$EMAIL'" "$PB/api/collections/users/records" | sed -nE 's/.*"items":\[\{[^}]*"id":"([^"]+)".*/\1/p')
if [ -n "$ID" ]; then
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -X PATCH -H "content-type: application/json" -H "Authorization: $TOKEN" \
    -d "{\"password\":\"$P\",\"passwordConfirm\":\"$P\"}" "$PB/api/collections/users/records/$ID")
  ACTION="Password updated for existing user"
else
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "content-type: application/json" -H "Authorization: $TOKEN" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$P\",\"passwordConfirm\":\"$P\",\"verified\":true${HOUSEHOLD:+,\"household\":\"$HOUSEHOLD\"}}" "$PB/api/collections/users/records")
  ACTION="User created"
fi
[ "$CODE" = "200" ] || { echo "Failed (HTTP $CODE)"; exit 1; }

LOGIN=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "content-type: application/json" -d "{\"identity\":\"$EMAIL\",\"password\":\"$P\"}" "$PB/api/collections/users/auth-with-password")
[ "$LOGIN" = "200" ] || { echo "Login check failed (HTTP $LOGIN)"; exit 1; }

HH=$(curl -s -G -H "Authorization: $TOKEN" --data-urlencode "filter=email='$EMAIL'" "$PB/api/collections/users/records" | sed -nE 's/.*"household":"([^"]*)".*/\1/p')
echo "$ACTION: $EMAIL (login verified, household $HH)"
[ "$GENERATED" = "1" ] && echo "Generated password: $PW"
exit 0
