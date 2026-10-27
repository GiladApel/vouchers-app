#!/bin/sh
# One-time server setup on do-server. Idempotent; safe to re-run.
set -eu

ROOT=/opt/vouchers
mkdir -p "$ROOT/pb_data" "$ROOT/pb_public" "$ROOT/pb_hooks" "$ROOT/pb_migrations" "$ROOT/offsite"

if [ ! -f "$ROOT/.env" ]; then
  umask 077
  cat > "$ROOT/.env" <<EOF
N8N_EXTRACT_URL=http://n8n:5678/webhook/vouchers-extract
N8N_WEBHOOK_SECRET=$(head -c 32 /dev/urandom | base64 | tr -d '/+=')
EOF
  echo "created $ROOT/.env (copy N8N_WEBHOOK_SECRET into the n8n Header Auth credential)"
fi

# Key for the encrypted offsite backup. Never printed: Gilad copies it himself, and deploy/offsite-backup.sh
# refuses to use it until its fingerprint is confirmed in backup.key.confirmed.
if [ ! -f "$ROOT/backup.key" ]; then
  (umask 077; openssl rand -base64 48 > "$ROOT/backup.key")
  echo "created $ROOT/backup.key, fingerprint $(tr -d '\r\n' < "$ROOT/backup.key" | sha256sum | cut -c1-8)"
fi

docker network inspect vouchers-net >/dev/null 2>&1 || docker network create vouchers-net
docker inspect -f '{{json .NetworkSettings.Networks}}' n8n | grep -q vouchers-net || docker network connect vouchers-net n8n

docker build -t vouchers-pb "$ROOT/deploy"
docker rm -f vouchers-pb >/dev/null 2>&1 || true
docker run -d --name vouchers-pb --restart unless-stopped \
  --network vouchers-net --network-alias pocketbase \
  -p 127.0.0.1:8090:8090 \
  --memory 128m \
  --env-file "$ROOT/.env" \
  -v "$ROOT/pb_data:/pb/pb_data" \
  -v "$ROOT/pb_public:/pb/pb_public:ro" \
  -v "$ROOT/pb_hooks:/pb/pb_hooks:ro" \
  -v "$ROOT/pb_migrations:/pb/pb_migrations:ro" \
  -v "$ROOT/offsite:/pb/offsite:ro" \
  vouchers-pb

cp "$ROOT/deploy/vouchers-offsite.service" "$ROOT/deploy/vouchers-offsite.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now vouchers-offsite.timer >/dev/null

echo "running: http://127.0.0.1:8090"
