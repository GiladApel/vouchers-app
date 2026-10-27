# Vouchers

Personal voucher/gift-card tracker. PocketBase (data, files, auth, static frontend) + n8n (Gemini extraction). Hebrew RTL PWA.

```
pb_migrations/   collections, API rules, app settings
pb_hooks/        /api/vouchers/extract, /api/vouchers/{id}/balance, security headers
pb_public/       Preact + htm frontend, no build step; vendor/ holds pinned libs
n8n/             "Vouchers — Extract" workflow (edit the .js files, then `node n8n/build-workflow.mjs`)
deploy/          Dockerfile + one-time server setup
```

## Local dev
1. Put the PocketBase 0.40.6 binary in `.bin/`.
2. `.bin/pocketbase.exe superuser upsert you@example.com <password>`
3. Create `.env` from `.env.example` (`N8N_EXTRACT_URL` = the public n8n webhook URL for local testing), load it into the shell, then
   `.bin/pocketbase.exe serve --dir=pb_data --publicDir=pb_public --hooksDir=pb_hooks --migrationsDir=pb_migrations`
4. Admin UI at http://127.0.0.1:8090/_/ → create your user in `users`.

## Deploy (do-server)
```
scp -r pb_public pb_hooks pb_migrations deploy do-server:/opt/vouchers/
ssh do-server sh /opt/vouchers/deploy/setup-server.sh     # first time only
ssh do-server docker restart vouchers-pb                  # after hooks/migrations change; pb_public needs no restart
```
Admin UI only through an SSH tunnel: `ssh -L 8090:127.0.0.1:8090 do-server` → http://localhost:8090/_/

## One-time manual setup
- **n8n credentials**: the workflow uses the existing "Google Gemini(PaLM) Api account 2". Create "Vouchers webhook secret" (Header Auth, name `x-webhook-secret`, value = `N8N_WEBHOOK_SECRET` from `/opt/vouchers/.env`), attach it to the Webhook node, then activate the workflow.
- **Expiry alerts**: workflow "Vouchers — Expiry alerts" sends each user who has daily email on their own digest once a day at 09:00 (Asia/Jerusalem) via the existing Gmail credential, at the household's thresholds (default 14 / 7 / 1 days before a voucher expires). It reads `/api/internal/alerts/due` and calls `/ack` over `vouchers-net` with the same `x-webhook-secret` credential. Test: open it in n8n and press Execute workflow.
- **Weekly Drive backup**: workflow "Vouchers — Weekly Drive backup" (Sundays 04:00). PocketBase creates `weekly_<timestamp>.zip` (database + images, last 3 kept on the server) via `/api/internal/backup/create`; n8n downloads it and uploads it to the Drive folder "Vouchers backups" (created on first run). To restore: stop `vouchers-pb`, unzip into `/opt/vouchers/pb_data`, start it. Both new workflows email you through the existing error handler if they fail.
- **Model**: `MODEL` in `n8n/build-workflow.mjs` (default `gemini-2.5-flash`); rebuild and re-import after changing.
- **Privacy**: on Google's free tier, prompts and uploaded files may be used to improve Google's models. Vouchers contain codes; switch the key to a billed project if that matters.
- **Cloudflare tunnel** `n8n-server-do` → Public hostname `vouchers.giladautomation.com` → `http://localhost:8090`.
- **Cloudflare WAF custom rule** (Block) for host `vouchers.giladautomation.com` when path starts with `/_/`, `/api/collections/_superusers`, or `/api/internal/`.
- **Cloudflare rate limiting rule**: path `/api/collections/users/auth-with-password`, 5 requests / 10s per IP → block 1 min.
- **PocketBase**: superuser with MFA; one user in `users`.
