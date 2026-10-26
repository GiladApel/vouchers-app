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

routerAdd("POST", "/api/vouchers/extract", (e) => {
  const body = e.requestInfo().body
  const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"]
  if (!allowed.includes(body.media_type) || typeof body.data !== "string" || !body.data) {
    throw new BadRequestError("סוג קובץ לא נתמך")
  }
  // ~8MB of binary once base64-decoded
  if (body.data.length > 11 * 1024 * 1024) {
    throw new BadRequestError("הקובץ גדול מדי")
  }

  let res
  try {
    res = $http.send({
      url: $os.getenv("N8N_EXTRACT_URL"),
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": $os.getenv("N8N_WEBHOOK_SECRET") },
      body: JSON.stringify({ media_type: body.media_type, data: body.data }),
      timeout: 120,
    })
  } catch (err) {
    e.app.logger().error("extract: n8n request failed", "error", String(err))
    return e.json(502, { message: "שירות החילוץ לא זמין כרגע" })
  }

  const out = res.json
  if (res.statusCode !== 200 || !out || !Array.isArray(out.vouchers)) {
    e.app.logger().error("extract: bad n8n response", "status", res.statusCode)
    return e.json(502, { message: (out && out.message) || "החילוץ נכשל" })
  }
  return e.json(200, out)
}, $apis.requireAuth("users"))

// Called by n8n over the docker network only (Cloudflare blocks /api/internal/ publicly).
// `today` comes from n8n so the date is Asia/Jerusalem's, which goja cannot compute without Intl.
routerAdd("GET", "/api/internal/alerts/due", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const q = e.requestInfo().query
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q.today || "") ? q.today : new DateTime().string().slice(0, 10)

  const vouchers = e.app.findRecordsByFilter("vouchers", "marked_used = false && balance > 0 && expires_at != ''", "expires_at", 500, 0)
  const items = []
  for (const v of vouchers) {
    const expires = v.getString("expires_at").slice(0, 10)
    const daysLeft = Math.round((Date.parse(expires) - Date.parse(today)) / 864e5)
    if (daysLeft < 0) continue
    const threshold = [1, 7, 14].find((t) => daysLeft <= t)
    if (!threshold) continue
    try {
      e.app.findFirstRecordByFilter("alert_log", "voucher = {:v} && threshold = {:t}", { v: v.id, t: threshold })
      continue
    } catch (_) {}
    items.push({
      id: v.id,
      store: v.getString("store"),
      balance: v.getFloat("balance"),
      currency: v.getString("currency"),
      expires_at: expires,
      days_left: daysLeft,
      threshold,
    })
  }
  return e.json(200, { items })
})

routerAdd("POST", "/api/internal/alerts/ack", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const items = e.requestInfo().body.items
  if (!Array.isArray(items)) throw new BadRequestError("items required")

  const collection = e.app.findCollectionByNameOrId("alert_log")
  for (const it of items) {
    try {
      const rec = new Record(collection)
      rec.set("voucher", String(it.id))
      rec.set("threshold", Number(it.threshold))
      rec.set("sent_at", new DateTime().string())
      e.app.save(rec)
    } catch (_) {
      // Already logged for this (voucher, threshold): the unique index rejects the duplicate.
    }
  }
  return e.noContent(204)
})

// Weekly offsite backup, driven by n8n: create a fresh backup, then download it by name.
routerAdd("POST", "/api/internal/backup/create", (e) => {
  const secret = $os.getenv("N8N_WEBHOOK_SECRET")
  if (!secret || e.request.header.get("X-Webhook-Secret") !== secret) throw new UnauthorizedError("unauthorized")

  const dir = $app.dataDir() + "/backups"
  const stamp = new DateTime().string().replace(/\D/g, "").slice(0, 14)
  const name = `weekly_${stamp}.zip`
  $app.createBackup(new Context(), name)

  // Keep the last 3 weekly files here; the daily auto-backups are rotated by PocketBase itself.
  const weekly = $os.readDir(dir).map((f) => f.name()).filter((n) => /^weekly_\d{14}\.zip$/.test(n)).sort().reverse()
  for (const old of weekly.slice(3)) {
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
