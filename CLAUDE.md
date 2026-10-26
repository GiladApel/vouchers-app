# Vouchers: handoff for a new session

Gilad's personal voucher/gift-card tracker. Hebrew RTL mobile PWA at https://vouchers.giladautomation.com. Gilad writes Hebrew; replies in Hebrew are fine, keep them short and direct.

**Never print, log or commit secrets** (passwords, `N8N_WEBHOOK_SECRET`, API keys). Ask before changing the server, n8n instance or Cloudflare. Nothing here may be deleted without asking.

## Architecture
```
Phone PWA ─ Cloudflare (WAF) ─ tunnel ─> PocketBase :8090 (container vouchers-pb on do-server)
   static frontend (pb_public) + REST + auth + files + custom routes (pb_hooks)
                         │ docker network "vouchers-net"
                         ▼
        n8n (container n8n, same server): extraction (Gemini), daily email, weekly Drive backup
```
- Auth is PocketBase email/password only. No signup (`users` create rule is null). Every collection rule requires a logged-in user. Gilad creates users.
- **The data model is single-tenant: every logged-in user sees ALL vouchers (shared account by design).** Separate per-user data would need an `owner` field, rule changes and ownership checks in `pb_hooks/main.pb.js` and the alerts workflow.
- Balance changes only through `POST /api/vouchers/{id}/balance` (transaction + `voucher_usage` log); a plain PATCH with `balance` is rejected by the update rule.
- `/api/internal/*` (alerts, backup) uses header `X-Webhook-Secret` = `N8N_WEBHOOK_SECRET` from `/opt/vouchers/.env`; Cloudflare blocks it publicly, n8n reaches it at `http://pocketbase:8090`.

## Repo map
- `pb_migrations/1761480000_init.js`: collections (`vouchers`, `voucher_usage`, `alert_log`), API rules, rate limits, daily auto-backup (keep 7).
- `pb_hooks/main.pb.js`: security headers/CSP, `/api/vouchers/extract` (proxy to n8n), balance route, `/api/internal/alerts/{due,ack}`, `/api/internal/backup/{create,name}`.
- `pb_public/`: Preact + htm, no build step. `app.js` screens, `ui.js` icons/avatars/toasts, `api.js`, `util.js`, `upload.js`, `barcode.js`, `sw.js`, `vendor/` pinned libs, `fonts/` Heebo.
- `n8n/`: source of the workflows. Edit `*.js` and `build-workflow.mjs`, run `node n8n/build-workflow.mjs`, then re-import. **The live workflows can be edited in the n8n UI, so check the live version (n8n MCP `n8n_get_workflow`) before overwriting.**
- `deploy/`: Dockerfile, `setup-server.sh`, `change-password.sh` (superuser + app user), `set-user-password.sh EMAIL` (create/reset an app user).
- `tests/`: `api.test.mjs` (58 checks), `e2e.mjs` (browser), `design-shots.mjs`, `set-user-password.test.sh`.

## Server (ssh alias `do-server`, DigitalOcean, ~1GB RAM, tight)
- `/opt/vouchers/{pb_data,pb_public,pb_hooks,pb_migrations,deploy,.env}`; `.env` is chmod 600. Old frontend copy: `pb_public.bak-v1`.
- n8n compose: `/opt/n8n/docker-compose.yml` (port bound to 127.0.0.1, joined to `vouchers-net`; backup `.bak-20261026`).
- Cloudflare is managed by Gilad in the dashboard: tunnel hostname, WAF rules blocking `/_/`, `/api/collections/_superusers*`, `/api/internal/`, optional rate-limit rule.

## n8n (https://n8n.giladautomation.com, use the n8n MCP tools)
| Workflow | ID | Purpose |
|---|---|---|
| Vouchers — Extract | FAPo0dCvVh4HKVJ5 | Webhook `vouchers-extract` → Gemini `gemini-2.5-flash` with JSON schema. Successful runs are NOT saved (they contain images), so an empty execution list is normal. |
| Vouchers — Expiry alerts | xKC3BMbGBqv5AOgZ | Daily 09:00 Asia/Jerusalem, one email at 14/7/1 days before expiry |
| Vouchers — Weekly Drive backup | aUjYk2MnJCyQAL1y | Sundays 04:00, uploads PocketBase zip to Drive folder "Vouchers backups". Active; first manual run succeeded 2026-10-26. |
| Backup Workflows to GitHub — Error Handler | 2yRLeLChZZmvhyoS | Reused: emails failures of the two workflows above |

Credentials (by name/ID): "Vouchers webhook secret" BFsnGgHn5JSjnyB0 (Header Auth `x-webhook-secret`), "Google Gemini(PaLM) Api account 2" N5RLZL0pIzlHYbZc, "Gmail account" akNbqJm5Bbwcfr63, "Google Drive account" WZLhXJrXSIfyZCbW. Other workflows on the instance belong to Gilad's other projects; do not touch them.

## Run and test
- Local: `.bin/pocketbase.exe` (v0.40.6, gitignored; verify checksum from the release page). `superuser upsert` then `serve --dir=<temp> --publicDir=pb_public --hooksDir=pb_hooks --migrationsDir=pb_migrations`; the API tests expect port 8095, `N8N_WEBHOOK_SECRET=testsecret` and a mock n8n on 5679 (see how `tests/api.test.mjs` is used). Start from a fresh data dir: the tests are not idempotent.
- Auth endpoints allow 3 attempts / 10 s per IP; repeated login tests will hit 429.
- Browser tests use puppeteer-core with Edge (`npm i` outside the repo).

## Deploy
Frontend: `scp -r pb_public/. do-server:/opt/vouchers/pb_public/` (no restart). Hooks/migrations: scp then `docker restart vouchers-pb`. Before a risky frontend change, copy the live `pb_public` to a `.bak` folder and tag git. Git: `master` = deployed state, tags `v1.0-deployed`, `v1.1-design`; remote is the private repo GiladApel/vouchers-app.

## Gotchas
- Cloudflare rewrites `Cache-Control` on static files to 4h, so `sw.js` fetches with `cache: "no-cache"`; keep that. Bump the `CACHE` version in `sw.js` when the shell file list changes.
- Free Gemini tier may use uploaded files for training; Gilad was told.
- Temporary voucher codes (e.g. BuyMe) are intentionally left empty; not an extraction bug.
- The auto-mode permission classifier blocks creating admin accounts or running test users on the production server; test such things locally.
- Windows checkouts must keep LF endings (`.gitattributes`); CRLF breaks the shell scripts.

## State and next ideas
Done and live (2026-10-26): V1 (upload, extract, review, save, list, detail, balance log, register mode, PWA), email alerts, redesign, weekly Drive backup, user scripts. All three Vouchers workflows are active. Gilad changed his own password and created a second shared user, sapirkfir07@gmail.com, with `set-user-password.sh` (not independently verified by Claude; passwords are never known to Claude). Open: optional JSON export/import; no in-app password change; no per-user data separation (see Architecture).
