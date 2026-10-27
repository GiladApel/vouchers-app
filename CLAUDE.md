# Vouchers: handoff for a new session

Gilad's personal app, now one app with modules: home, vouchers, subscriptions, documents (the warranties tab was built, then dropped by Gilad; see below). The approved multi-module plan is in `~/.claude/plans/pasted-content-id-f20a-sparkling-rainbow.md`. Hebrew RTL mobile PWA at https://vouchers.giladautomation.com. Gilad writes Hebrew; replies in Hebrew are fine, keep them short and direct.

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
- **Households (multi-user M1, 2026-10-27):** every user belongs to one household (`users.household`); vouchers, warranties, subscriptions, documents, deadlines and alert_rules have a required `household`, set by the create hook from the session, and every rule/route is scoped to it (`scope(user)` in `lib/deadlines.js`). Gilad + Sapir share one household; a user created without a household (script, admin UI) gets a new one with default alert rules (`lib/households.js`). `users.is_admin/disabled/notify_email` exist; clients can't set the first two or `household`. **Until M4 (per-user digests) don't create real extra households in production: the daily email still goes only to Gilad and `alerts/due` returns all households.** Plan for invites/privacy/digests: `~/.claude/plans/pasted-content-id-f20a-sparkling-rainbow.md`.
- **Private items (M2, 2026-10-27):** rules and `scope(user)`/`canSee()` in `lib/deadlines.js` show a household's shared items plus the user's own private ones; only the owner may change `visibility`. Forms show the private/shared select only when the household has 2+ members (`GET /api/me`, `core/me.js`). Until M4 the single daily email (to Gilad) includes private items only when an admin owns them. Every item collection (and `deadlines`) already has `owner` (set by the create hook from the session, can't be changed: `@request.body.owner:isset = false`) and `visibility` (`shared`|`private`, default shared). Nothing filters on them yet.
- **Turning privacy on later (no data migration):** set listRule/viewRule (and update/delete) of each item collection and `deadlines` to
  `@request.auth.id != "" && (visibility = "shared" || owner = @request.auth.id)`
  then fill in `visibleFilter()` in `pb_hooks/lib/deadlines.js` (the `TODO(privacy)` marker, used by alerts due, export and later /api/home), have the alerts workflow send one digest per user (shared items to everyone, private items to their owner; `due` already returns `visibility` and `owner`, and accepts `?user=`), and run `PRIVACY_TESTS=1 node tests/api.test.mjs`.
- **Deadlines index**: `deadlines` holds one row per (item, kind) with the due date; `pb_hooks/lib/deadlines.js` keeps it in sync from after-create/update/delete hooks and is the only thing alerts read. Thresholds per kind live in `alert_rules` (editable in `#/settings`); `alerts_sent` dedupes per (deadline, due_date, threshold). `POST /api/internal/deadlines/resync` rebuilds it; `GET /api/internal/stats` gives counts for parity checks. The old `alert_log` collection is unused (dropping it is pending Gilad's OK).
- Balance changes only through `POST /api/vouchers/{id}/balance` (transaction + `voucher_usage` log); a plain PATCH with `balance` is rejected by the update rule.
- AI extraction: `POST /api/extract {module: auto|voucher|subscription, media_type, data | text}` (`auto` = a cheap `classify` call to n8n, then the real extraction with the chosen module; the review screen has a type picker that re-extracts the same file) (`pb_hooks/lib/extract.js`; `text` ≤50k is for pasted billing emails/statements), per-user daily cap 60 (`usage_counters`), "bulk upload mode" raises it to 300 for 24h (`quota_overrides`, rows are the log). `module: "document"` is always rejected: documents are never sent to any AI provider. `/api/vouchers/extract` is an alias for cached old frontends (removal pending Gilad's OK). Auto-detect can never return `document`: the route only accepts `AI_MODULES`.
- `/api/internal/*` (alerts, backup, stats, resync) uses header `X-Webhook-Secret` = `N8N_WEBHOOK_SECRET` from `/opt/vouchers/.env`; Cloudflare blocks it publicly, n8n reaches it at `http://pocketbase:8090`.

## Repo map
- `pb_migrations/1761480000_init.js`: vouchers, voucher_usage, alert_log (legacy), settings. `1762000000_modules_shared_layer.js`: owner/visibility on vouchers (backfilled to Gilad), deadlines, alert_rules, alerts_sent, usage_counters, quota_overrides, rate limits.
- `pb_hooks/main.pb.js`: headers/CSP, ownership + deadline sync hooks per collection, extract, bulk mode, balance, alerts due/ack, resync, stats, export/import, backup. Logic lives in `pb_hooks/lib/` (`deadlines.js`, `extract.js`, `backup-json.js`), loaded with `require` of `${__hooks}/lib/...` inside handlers.
- `pb_public/`: Preact + htm, no build step. `app.js` = shell/router; `core/` (api, router, util, ui, upload, barcode); `components/` (`ItemForm` renders a module's field config, `ReviewFlow` = shared add/extract/review flow); `modules/index.js` registry + one file per module (`vouchers.js` holds its list/detail/register screens and config; `extraction: null` means manual-only); `settings.js`; `sw.js` (keep its SHELL list complete: `tests/shell-list.test.mjs`).
- `n8n/`: source of the workflows. Edit `*.js` and `build-workflow.mjs`, run `node n8n/build-workflow.mjs`, then re-import. **The live workflows can be edited in the n8n UI, so check the live version (n8n MCP `n8n_get_workflow`) before overwriting.**
- `deploy/`: Dockerfile, `setup-server.sh`, `change-password.sh` (superuser + app user), `set-user-password.sh EMAIL` (create/reset an app user).
- `tests/`: `api.test.mjs` (326 checks + flagged privacy checks), `e2e.mjs` (61 browser checks; `clickText` uses DOM clicks because the fixed nav can cover a button at the viewport edge), `subs-logic.test.mjs` (subscription math, server/client parity), `email.test.mjs` (digest builder), `mock-n8n.mjs` (stand-in for the extract webhook: `classify` answers subscription for data/text starting "SUBS" and document for "DOCU", to test that documents are refused), `shell-list.test.mjs`, `design-shots.mjs`, `set-user-password.test.sh`.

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
- Local: `.bin/pocketbase.exe` (v0.40.6, gitignored; verify checksum from the release page). `superuser upsert` then `serve --dir=<temp> --publicDir=pb_public --hooksDir=pb_hooks --migrationsDir=pb_migrations`; the API tests expect port 8095, env `N8N_WEBHOOK_SECRET=testsecret EXTRACT_DAILY_CAP=5 BULK_DAILY_CAP=8` (small caps keep the quota test fast; it adapts to any cap), and `node tests/mock-n8n.mjs` on 5679. Start from a fresh data dir: the tests are not idempotent. Before deploying a migration, run it on a local copy of the latest backup zip and compare counts (`/api/internal/stats`).
- Auth endpoints allow 3 attempts / 10 s per IP; repeated login tests will hit 429.
- Browser tests use puppeteer-core with Edge (`npm i` outside the repo); if Edge refuses to launch headless, set `EDGE_PATH` to Chrome's `chrome.exe`.

## Deploy
Frontend: `scp -r pb_public/. do-server:/opt/vouchers/pb_public/` (no restart). Hooks/migrations: scp then `docker restart vouchers-pb`. Before a risky frontend change, copy the live `pb_public` to a `.bak` folder and tag git. Git: `master` = deployed state, tags `v1.0-deployed`, `v1.1-design`, `v1.2-pre-modules`, `v1.2-phase0`, `v1.3-phase1`, `v1.4-phase2`, `v1.5-phase3`, `v1.6-phase4`; remote is the private repo GiladApel/vouchers-app.

## Gotchas
- Cloudflare rewrites `Cache-Control` on static files to 4h, so `sw.js` fetches with `cache: "no-cache"`; keep that. Bump the `CACHE` version in `sw.js` when the shell file list changes.
- Free Gemini tier may use uploaded files for training; Gilad accepted that for vouchers/warranties/subscriptions. Documents never go to AI.
- **Backups** (weekly zip to Drive + the 7 daily ones on the server) include every uploaded file, including personal documents once that module exists. They are protected only by Gilad's Google account and the server; no encryption by Gilad's decision. Encryption can be added later in the backup workflow (encrypt the zip before upload) without other changes.
- Temporary voucher codes (e.g. BuyMe) are intentionally left empty; not an extraction bug.
- The auto-mode permission classifier blocks creating admin accounts or running test users on the production server; test such things locally.
- Windows checkouts must keep LF endings (`.gitattributes`); CRLF breaks the shell scripts.

## Working agreement for the multi-module phases
- Gilad approves each phase with "go". Do only that phase's scope; each phase ends deployed, tests green, git tag `v1.x-phaseN`, then report and wait.
- Deploy routine: fresh backup via `/api/internal/backup/create` downloaded to `.backups/` (gitignored), copy live `pb_public`/`pb_hooks`/`pb_migrations` to `*.bak-<version>` on the server, rehearse any migration on a local copy of that zip (`python -I .backups/stats.py <data.db>` for before/after counts), deploy, compare `/api/internal/stats`, public smoke checks, then commit/tag/push.
- n8n has draft vs published versions: after updating a workflow through the MCP, confirm with `n8n_get_workflow` mode `active` that the published graph changed. Snapshot the live JSON into `n8n/live-<date>/` before editing.
- Old frontend files (`pb_public/api.js`, `util.js`, `ui.js`, `upload.js`, `barcode.js` in the root) still exist on the server for phones with a cached old version; delete them in Phase 4 (ask first).
- **All five phases are deployed** (tags `v1.2-phase0` … `v1.6-phase4`). Module pattern if one is added: migration (collection + owner/visibility + owner guard), `TYPES.<x>` in `lib/deadlines.js`, hook block in `main.pb.js`, `AI_MODULES` + n8n `MODULES` map (only if AI), `modules/<x>.js` registered in `modules/index.js`, `sw.js` SHELL, export/import in `backup-json.js`, tests.
- **Warranties are dormant, not deleted.** Gilad dropped the tab. The collection (`warranties`, 2 real rows on the server as of 2026-10-26), its hooks, deadlines and export are still there; `modules/warranties.js` exists but is not in `MODULES`; its two alert rules are muted by migration `1766000000`; `/api/home` ignores warranty deadlines (`HOME_TYPES`). To bring it back: register it in `modules/index.js`, re-enable the rules, add `warranty` to `HOME_TYPES`, `AI_MODULES` and the n8n workflow.
- **Pending Gilad's OK (deletions)**: the `alert_log` collection, the `/api/vouchers/extract` alias, the old root frontend files on the server, and optionally the dormant warranties code/collection.
- Home (`#/`, `pb_public/home.js`, `GET /api/home`): attention list by urgency (weight/(days+1)), totals, subscription flags, snooze/dismiss (`POST /api/deadlines/{id}/snooze|dismiss`, which also hide the item from the email). The vouchers list is `#/m/vouchers`. Documents' JSON export has metadata only and import ignores them (files live in the server backup).

## State and next ideas
Done and live (2026-10-26): V1 (upload, extract, review, save, list, detail, balance log, register mode, PWA), email alerts, redesign, weekly Drive backup, user scripts. All three Vouchers workflows are active. Gilad changed his own password and created a second shared user, sapirkfir07@gmail.com, with `set-user-password.sh` (not independently verified by Claude; passwords are never known to Claude). Phase 0 of the multi-module plan done 2026-10-26 (shared layer: deadlines, alert rules, quota + bulk mode, export/import, owner/visibility, frontend split into core/components/modules; vouchers unchanged for the user). Phases 1-4 done 2026-10-26: subscriptions (key normalisation, daily roll-forward cron at 02:30, duplicate/similar/forgotten flags, text/statement import with matching), documents (manual only, search, expiry alerts), home screen, grouped email digest. Nothing is pending except the deletions above. Open: no in-app password change; privacy rule not enabled (ready, see Architecture).
