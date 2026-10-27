/// <reference path="../pb_data/types.d.ts" />

// PocketBase runs each handler in an isolated context: anything a handler needs must be declared inside it.

routerUse((e) => {
  const path = e.request.url.path
  const h = e.response.header()
  h.set("X-Content-Type-Options", "nosniff")
  h.set("Referrer-Policy", "no-referrer")
  if (!path.startsWith("/_/") && !path.startsWith("/api/")) {
    h.set("Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    // Stops Cloudflare from edge-caching app files, so a deploy is visible immediately.
    h.set("Cache-Control", "no-cache")
  }
  return e.next()
})

// ---------- Households ----------

onRecordCreate((e) => {
  e.record.set("notify_email", true)
  return e.next()
}, "users")

// A user created without a household (script, admin UI, tests) gets one of their own, with default alert rules.
// After the save, so a failed create (e.g. duplicate email) leaves no orphan household behind.
onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/lib/households.js`).ensureHousehold(e.app, e.record)
  return e.next()
}, "users")

// ---------- Ownership + deadlines sync (one block per item collection) ----------

onRecordCreateRequest((e) => {
  // Owner always comes from the session; a superuser (admin UI, tests) may set it explicitly.
  if (e.auth && e.auth.collection().name === "users") {
    e.record.set("owner", e.auth.id)
    e.record.set("household", e.auth.getString("household"))
  }
  if (!["shared", "private"].includes(e.record.getString("visibility"))) e.record.set("visibility", "shared")
  return e.next()
}, "vouchers")

onRecordAfterCreateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "voucher", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "voucher", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "vouchers")

onRecordAfterUpdateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "voucher", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "voucher", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "vouchers")

onRecordAfterDeleteSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).remove(e.app, "voucher", e.record.id) } catch (err) {
    e.app.logger().error("deadlines remove failed", "type", "voucher", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "vouchers")

onRecordCreateRequest((e) => {
  // Owner always comes from the session; a superuser (admin UI, tests) may set it explicitly.
  if (e.auth && e.auth.collection().name === "users") {
    e.record.set("owner", e.auth.id)
    e.record.set("household", e.auth.getString("household"))
  }
  if (!["shared", "private"].includes(e.record.getString("visibility"))) e.record.set("visibility", "shared")
  return e.next()
}, "warranties")

onRecordAfterCreateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "warranty", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "warranty", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "warranties")

onRecordAfterUpdateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "warranty", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "warranty", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "warranties")

onRecordAfterDeleteSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).remove(e.app, "warranty", e.record.id) } catch (err) {
    e.app.logger().error("deadlines remove failed", "type", "warranty", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "warranties")

// ---------- Subscriptions ----------

onRecordCreateRequest((e) => {
  // Owner always comes from the session; a superuser (admin UI, tests) may set it explicitly.
  if (e.auth && e.auth.collection().name === "users") {
    e.record.set("owner", e.auth.id)
    e.record.set("household", e.auth.getString("household"))
  }
  if (!["shared", "private"].includes(e.record.getString("visibility"))) e.record.set("visibility", "shared")
  return e.next()
}, "subscriptions")

onRecordAfterCreateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "subscription", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "subscription", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "subscriptions")

onRecordAfterUpdateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "subscription", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "subscription", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "subscriptions")

onRecordAfterDeleteSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).remove(e.app, "subscription", e.record.id) } catch (err) {
    e.app.logger().error("deadlines remove failed", "type", "subscription", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "subscriptions")

onRecordCreate((e) => {
  e.record.set("service_key", require(`${__hooks}/lib/subs.js`).normalizeKey(e.record.getString("service")))
  return e.next()
}, "subscriptions")

onRecordUpdate((e) => {
  e.record.set("service_key", require(`${__hooks}/lib/subs.js`).normalizeKey(e.record.getString("service")))
  return e.next()
}, "subscriptions")

// Moves active subscriptions whose billing date passed to the next one; also callable by tests via the internal route.
cronAdd("subscriptions_roll", "30 2 * * *", () => {
  const today = new DateTime().string().slice(0, 10)
  const n = require(`${__hooks}/lib/subs.js`).rollForward($app, today)
  if (n) $app.logger().info("subscriptions rolled forward", "count", n)
})

routerAdd("POST", "/api/internal/subscriptions/roll", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")
  const q = e.requestInfo().query
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q.today || "") ? q.today : new DateTime().string().slice(0, 10)
  return e.json(200, { rolled: require(`${__hooks}/lib/subs.js`).rollForward(e.app, today) })
})

// ---------- Documents ----------

onRecordCreateRequest((e) => {
  // Owner always comes from the session; a superuser (admin UI, tests) may set it explicitly.
  if (e.auth && e.auth.collection().name === "users") {
    e.record.set("owner", e.auth.id)
    e.record.set("household", e.auth.getString("household"))
  }
  if (!["shared", "private"].includes(e.record.getString("visibility"))) e.record.set("visibility", "shared")
  return e.next()
}, "documents")

onRecordAfterCreateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "document", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "document", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "documents")

onRecordAfterUpdateSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).sync(e.app, "document", e.record) } catch (err) {
    e.app.logger().error("deadlines sync failed", "type", "document", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "documents")

onRecordAfterDeleteSuccess((e) => {
  try { require(`${__hooks}/lib/deadlines.js`).remove(e.app, "document", e.record.id) } catch (err) {
    e.app.logger().error("deadlines remove failed", "type", "document", "id", e.record.id, "error", String(err))
  }
  return e.next()
}, "documents")

// ---------- Extraction ----------

routerAdd("POST", "/api/extract", (e) => require(`${__hooks}/lib/extract.js`).handle(e), $apis.requireAuth("users"))
// Alias for frontends cached before the multi-module change; remove in Phase 4.
routerAdd("POST", "/api/vouchers/extract", (e) => require(`${__hooks}/lib/extract.js`).handle(e), $apis.requireAuth("users"))

routerAdd("GET", "/api/settings/bulk-mode", (e) => {
  return e.json(200, require(`${__hooks}/lib/extract.js`).quotaFor(e.app, e.auth.id))
}, $apis.requireAuth("users"))

// Temporary higher extraction cap for 24h. Each switch-on is a row in quota_overrides (the log); it expires on its own.
routerAdd("POST", "/api/settings/bulk-mode", (e) => {
  if (!e.auth.getBool("is_admin")) throw new ForbiddenError("רק מנהל יכול להפעיל מצב העלאה מרובה")
  const until = new Date(Date.now() + 24 * 3600 * 1000).toISOString().replace("T", " ")
  const rec = new Record(e.app.findCollectionByNameOrId("quota_overrides"))
  rec.set("user", e.auth.id)
  rec.set("cap", Number($os.getenv("BULK_DAILY_CAP")) || 300)
  rec.set("until", until)
  e.app.save(rec)
  e.app.logger().info("bulk upload mode enabled", "user", e.auth.id, "until", until)
  return e.json(200, require(`${__hooks}/lib/extract.js`).quotaFor(e.app, e.auth.id))
}, $apis.requireAuth("users"))

// Called by n8n over the docker network only (Cloudflare blocks /api/internal/ publicly).
// `today` comes from n8n so the date is Asia/Jerusalem's, which goja cannot compute without Intl.
routerAdd("GET", "/api/internal/alerts/due", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const q = e.requestInfo().query
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q.today || "") ? q.today : new DateTime().string().slice(0, 10)
  // `household` limits the run to one household (for tests and manual runs).
  return e.json(200, { digests: require(`${__hooks}/lib/deadlines.js`).digests(e.app, today, q.household || "") })
})

routerAdd("POST", "/api/internal/alerts/ack", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const items = e.requestInfo().body.items
  if (!Array.isArray(items)) throw new BadRequestError("items required")
  require(`${__hooks}/lib/deadlines.js`).ack(e.app, items)
  return e.noContent(204)
})

// Rebuilds all deadlines from their items (repair tool, also used by tests to prove the hooks keep them in sync).
routerAdd("POST", "/api/internal/deadlines/resync", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")
  return e.json(200, require(`${__hooks}/lib/deadlines.js`).resyncAll(e.app))
})

// Counts for migration parity checks; no item contents.
routerAdd("GET", "/api/internal/stats", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")
  const count = (c, f) => { try { return e.app.countRecords(c, ...(f ? [f] : [])) } catch (_) { return null } }
  let balance = 0
  const owners = {}
  for (const v of e.app.findAllRecords("vouchers")) {
    balance += v.getFloat("balance")
    const key = v.getString("owner") + "/" + v.getString("visibility")
    owners[key] = (owners[key] || 0) + 1
  }
  return e.json(200, {
    vouchers: count("vouchers"),
    voucher_balance: Math.round(balance * 100) / 100,
    voucher_usage: count("voucher_usage"),
    voucher_owner_visibility: owners,
    warranties: count("warranties"),
    subscriptions: count("subscriptions"),
    documents: count("documents"),
    households: count("households"),
    users: count("users"),
    deadlines: count("deadlines"),
    deadlines_open: count("deadlines", $dbx.hashExp({ status: "open" })),
    alert_log: count("alert_log"),
    alerts_sent: count("alerts_sent"),
    alert_rules: count("alert_rules"),
  })
})

// ---------- Storage cap (per household) ----------

// Uploads stop once the household's originals reach its cap (lib/households.js guardUpload).
onRecordCreateRequest((e) => {
  require(`${__hooks}/lib/households.js`).guardUpload(e)
  return e.next()
}, "vouchers", "warranties", "subscriptions", "documents")
onRecordUpdateRequest((e) => {
  require(`${__hooks}/lib/households.js`).guardUpload(e)
  return e.next()
}, "vouchers", "warranties", "subscriptions", "documents")

// ---------- Invites (admin creates, the invitee accepts on #/join/<token>) ----------

routerAdd("POST", "/api/invites", (e) => {
  require(`${__hooks}/lib/admin.js`).requireAdmin(e)
  return e.json(200, require(`${__hooks}/lib/invites.js`).create(e.app, e.auth, e.requestInfo().body))
}, $apis.requireAuth("users"))

routerAdd("GET", "/api/invites", (e) => {
  require(`${__hooks}/lib/admin.js`).requireAdmin(e)
  return e.json(200, { items: require(`${__hooks}/lib/invites.js`).list(e.app) })
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/invites/{id}/revoke", (e) => {
  require(`${__hooks}/lib/admin.js`).requireAdmin(e)
  try { require(`${__hooks}/lib/invites.js`).revoke(e.app, e.request.pathValue("id")) } catch (_) { throw new NotFoundError("not found") }
  return e.noContent(204)
}, $apis.requireAuth("users"))

// Public (rate limited under /api/invites/). The token travels in the body, never in a URL.
routerAdd("POST", "/api/invites/check", (e) => {
  return e.json(200, require(`${__hooks}/lib/invites.js`).check(e.app, e.requestInfo().body.token))
})

routerAdd("POST", "/api/invites/accept", (e) => {
  return e.json(200, require(`${__hooks}/lib/invites.js`).accept(e.app, e.requestInfo().body))
})

// ---------- Admin: users ----------

routerAdd("GET", "/api/admin/users", (e) => {
  const a = require(`${__hooks}/lib/admin.js`)
  a.requireAdmin(e)
  return e.json(200, { items: a.listUsers(e.app) })
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/admin/users/{id}/disable", (e) => {
  const a = require(`${__hooks}/lib/admin.js`)
  a.requireAdmin(e)
  return e.json(200, a.setDisabled(e.app, e.auth, e.request.pathValue("id"), true))
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/admin/users/{id}/enable", (e) => {
  const a = require(`${__hooks}/lib/admin.js`)
  a.requireAdmin(e)
  return e.json(200, a.setDisabled(e.app, e.auth, e.request.pathValue("id"), false))
}, $apis.requireAuth("users"))

routerAdd("GET", "/api/admin/users/{id}/removal", (e) => {
  const a = require(`${__hooks}/lib/admin.js`)
  a.requireAdmin(e)
  return e.json(200, a.publicPlan(a.removalPlan(e.app, e.auth, e.request.pathValue("id"))))
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/admin/users/{id}/remove", (e) => {
  const a = require(`${__hooks}/lib/admin.js`)
  a.requireAdmin(e)
  return e.json(200, a.remove(e.app, e.auth, e.request.pathValue("id"), e.requestInfo().body.confirm))
}, $apis.requireAuth("users"))

// ---------- Who am I ----------

routerAdd("GET", "/api/me", (e) => {
  const hh = e.auth.getString("household")
  const members = e.app.findRecordsByFilter("users", "household = {:hh}", "created", 100, 0, { hh }).map((u) => ({ id: u.id, email: u.getString("email") }))
  return e.json(200, {
    id: e.auth.id,
    email: e.auth.getString("email"),
    is_admin: e.auth.getBool("is_admin"),
    notify_email: e.auth.getBool("notify_email"),
    household: { id: hh, members },
    storage: (() => {
      const h = require(`${__hooks}/lib/households.js`)
      return { used_mb: Math.round(h.storageUsed(e.app, hh) / 1048576 * 10) / 10, cap_mb: h.storageCapMB(e.app, hh) }
    })(),
  })
}, $apis.requireAuth("users"))

// ---------- Home screen ----------

routerAdd("GET", "/api/home", (e) => {
  const q = e.requestInfo().query
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q.today || "") ? q.today : new DateTime().string().slice(0, 10)
  const days = Math.max(1, Math.min(365, parseInt(q.days || "60", 10) || 60))
  const deps = { scope: require(`${__hooks}/lib/deadlines.js`).scope, subs: require(`${__hooks}/lib/subs.js`) }
  return e.json(200, require(`${__hooks}/lib/home.js`).build(e.app, deps, e.auth, today, days))
}, $apis.requireAuth("users"))

// Hide a deadline from the home screen and the email until a date, or for good for its current due date.
routerAdd("POST", "/api/deadlines/{id}/snooze", (e) => {
  const days = Number(e.requestInfo().body.days)
  if (![1, 3, 7, 30].includes(days)) throw new BadRequestError("days must be 1, 3, 7 or 30")
  const q = e.requestInfo().query
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q.today || "") ? q.today : new DateTime().string().slice(0, 10)
  try {
    return e.json(200, { deadline: require(`${__hooks}/lib/home.js`).snooze(e.app, e.request.pathValue("id"), today, days, e.auth, require(`${__hooks}/lib/deadlines.js`).canSee) })
  } catch (_) {
    throw new NotFoundError("not found")
  }
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/deadlines/{id}/dismiss", (e) => {
  try {
    return e.json(200, { deadline: require(`${__hooks}/lib/home.js`).dismiss(e.app, e.request.pathValue("id"), e.auth, require(`${__hooks}/lib/deadlines.js`).canSee) })
  } catch (_) {
    throw new NotFoundError("not found")
  }
}, $apis.requireAuth("users"))

// ---------- Export / import (JSON backup without images) ----------

routerAdd("GET", "/api/export", (e) => {
  const sc = require(`${__hooks}/lib/deadlines.js`).scope(e.auth)
  const rows = (c) => e.app.findRecordsByFilter(c, "id != ''" + sc.filter, "created", 100000, 0, sc.params)
  const vouchers = rows("vouchers")
  const ids = {}
  for (const v of vouchers) ids[v.id] = true
  const usage = e.app.findAllRecords("voucher_usage").filter((u) => ids[u.getString("voucher")])
  return e.json(200, {
    version: 2,
    exported_at: new DateTime().string(),
    vouchers,
    voucher_usage: usage,
    warranties: rows("warranties"),
    subscriptions: rows("subscriptions"),
    // Metadata only: the files themselves are in the server backup, not in this JSON, so import doesn't restore documents.
    documents: rows("documents").map((d) => { d.set("file", ""); return d }),
    alert_rules: e.app.findRecordsByFilter("alert_rules", "household = {:hh}", "", 100, 0, { hh: e.auth.getString("household") }),
  })
}, $apis.requireAuth("users"))

routerAdd("POST", "/api/import", (e) => require(`${__hooks}/lib/backup-json.js`).importData(e), $apis.requireAuth("users"))

// Fresh backup on demand: `weekly` (default) feeds the encrypted offsite copy (deploy/offsite-backup.sh), `predeploy`
// is taken before each deploy. Each kind keeps its own last 3 files; the daily auto-backups are rotated by PocketBase.
routerAdd("POST", "/api/internal/backup/create", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const kind = String(e.requestInfo().body.kind || "weekly")
  if (kind !== "weekly" && kind !== "predeploy") throw new BadRequestError("kind must be weekly or predeploy")
  const dir = $app.dataDir() + "/backups"
  const stamp = new DateTime().string().replace(/\D/g, "").slice(0, 14)
  const name = `${kind}_${stamp}.zip`
  $app.createBackup(new Context(), name)

  const re = new RegExp(`^${kind}_\\d{14}\\.zip$`)
  const same = $os.readDir(dir).map((f) => f.name()).filter((n) => re.test(n)).sort().reverse()
  for (const old of same.slice(3)) {
    $os.remove(`${dir}/${old}`)
    try { $os.remove(`${dir}/${old}.attrs`) } catch (_) {}
  }

  return e.json(200, { name, size: $os.stat(`${dir}/${name}`).size() })
})

routerAdd("GET", "/api/internal/backup/{name}", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const name = e.request.pathValue("name")
  if (!/^[A-Za-z0-9@_.-]+\.zip$/.test(name) || name.includes("..")) throw new BadRequestError("bad name")
  return e.fileFS($os.dirFS($app.dataDir() + "/backups"), name)
})

// Encrypted offsite copies, written by the host (deploy/offsite-backup.sh) into a read-only mount; n8n uploads them to
// Drive. PocketBase never sees the key. `latest` is 404 unless one was made in the last 24 hours, so a failed host run
// fails the n8n run instead of uploading last week's file again. (Handlers can't see top-level constants, hence the repeated regex.)
routerAdd("GET", "/api/internal/backup/offsite/latest", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const dir = $os.getenv("OFFSITE_DIR") || "/pb/offsite"
  let names = []
  try { names = $os.readDir(dir).map((f) => f.name()).filter((n) => /^vouchers-weekly_\d{14}\.zip\.gpg$/.test(n)).sort() } catch (_) {}
  const name = names[names.length - 1]
  const s = name ? name.match(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/) : null
  const age = s ? Date.now() - Date.parse(`${s[1]}-${s[2]}-${s[3]}T${s[4]}:${s[5]}:${s[6]}Z`) : Infinity
  if (age > 24 * 3600e3) throw new NotFoundError("no encrypted backup from the last 24 hours")
  const size = $os.stat(`${dir}/${name}`).size()
  return e.json(200, { name, size, size_mb: Math.round(size / 1048576 * 10) / 10 })
})

routerAdd("GET", "/api/internal/backup/offsite/{name}", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const name = e.request.pathValue("name")
  if (!/^vouchers-weekly_\d{14}\.zip\.gpg$/.test(name)) throw new BadRequestError("bad name")
  return e.fileFS($os.dirFS($os.getenv("OFFSITE_DIR") || "/pb/offsite"), name)
})

routerAdd("POST", "/api/vouchers/{id}/balance", (e) => {
  const id = e.request.pathValue("id")
  const body = e.requestInfo().body
  const round2 = (n) => Math.round(n * 100) / 100
  const mode = body.mode
  const amount = round2(Number(body.amount))
  if ((mode !== "use" && mode !== "set") || !isFinite(amount)) {
    throw new BadRequestError("נתונים לא תקינים")
  }

  let voucher
  try {
    voucher = e.app.findRecordById("vouchers", id)
  } catch (_) {
    throw new NotFoundError("השובר לא נמצא")
  }
  if (!require(`${__hooks}/lib/deadlines.js`).canSee(e.auth, voucher)) throw new NotFoundError("השובר לא נמצא")

  const before = voucher.getFloat("balance")
  let after, delta
  if (mode === "use") {
    if (amount <= 0) throw new BadRequestError("הסכום חייב להיות חיובי")
    if (amount > before) throw new BadRequestError("הסכום גדול מהיתרה")
    after = round2(before - amount)
    delta = amount
  } else {
    if (amount < 0) throw new BadRequestError("היתרה לא יכולה להיות שלילית")
    after = amount
    delta = round2(after - before)
    if (delta === 0) throw new BadRequestError("היתרה לא השתנתה")
  }

  const usedAt = typeof body.used_at === "string" && body.used_at ? body.used_at : new DateTime().string()
  let usage
  e.app.runInTransaction((txApp) => {
    const v = txApp.findRecordById("vouchers", id)
    v.set("balance", after)
    txApp.save(v)
    voucher = v

    usage = new Record(txApp.findCollectionByNameOrId("voucher_usage"))
    usage.set("voucher", id)
    usage.set("kind", mode === "use" ? "use" : "adjust")
    usage.set("amount", delta)
    usage.set("balance_after", after)
    usage.set("note", String(body.note || "").slice(0, 500))
    usage.set("used_at", usedAt)
    txApp.save(usage)
  })

  return e.json(200, { voucher, usage })
}, $apis.requireAuth("users"))
