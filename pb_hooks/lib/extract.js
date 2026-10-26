// Extraction proxy (to n8n) with module routing and a per-user daily quota.

const AI_MODULES = ["voucher"] // grows with each phase; "document" is never sent to AI
const MEDIA = ["image/jpeg", "image/png", "image/webp", "application/pdf"]

function today() {
  return new DateTime().string().slice(0, 10)
}

function quotaFor(app, userId) {
  const now = new DateTime().string()
  let cap = Number($os.getenv("EXTRACT_DAILY_CAP")) || 60
  let until = ""
  try {
    const o = app.findFirstRecordByFilter("quota_overrides", "user = {:u} && until > {:now}", { u: userId, now })
    cap = o.getInt("cap")
    until = o.getString("until")
  } catch (_) {}
  let used = 0
  try {
    used = app.findFirstRecordByFilter("usage_counters", "user = {:u} && day = {:d}", { u: userId, d: today() }).getInt("extractions")
  } catch (_) {}
  return { cap, until, used }
}

function countExtraction(app, userId) {
  let c
  try {
    c = app.findFirstRecordByFilter("usage_counters", "user = {:u} && day = {:d}", { u: userId, d: today() })
  } catch (_) {
    c = new Record(app.findCollectionByNameOrId("usage_counters"))
    c.set("user", userId)
    c.set("day", today())
    c.set("extractions", 0)
  }
  c.set("extractions", c.getInt("extractions") + 1)
  app.save(c)
}

function handle(e) {
  const body = e.requestInfo().body
  const module = body.module || "voucher"
  if (module === "document") throw new BadRequestError("מסמכים לא נשלחים ל-AI")
  if (module !== "auto" && !AI_MODULES.includes(module)) throw new BadRequestError("סוג פריט לא נתמך")
  if (!MEDIA.includes(body.media_type) || typeof body.data !== "string" || !body.data) {
    throw new BadRequestError("סוג קובץ לא נתמך")
  }
  if (body.data.length > 11 * 1024 * 1024) throw new BadRequestError("הקובץ גדול מדי")

  const q = quotaFor(e.app, e.auth.id)
  if (q.used >= q.cap) {
    throw new TooManyRequestsError(`הגעת למכסה היומית (${q.cap} קריאות). אפשר להפעיל מצב העלאה מרובה בהגדרות.`)
  }
  countExtraction(e.app, e.auth.id)

  // Only vouchers support AI in this phase, so "auto" resolves to voucher without a classification call.
  const target = module === "auto" ? "voucher" : module
  let res
  try {
    res = $http.send({
      url: $os.getenv("N8N_EXTRACT_URL"),
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": $os.getenv("N8N_WEBHOOK_SECRET") },
      body: JSON.stringify({ module: target, media_type: body.media_type, data: body.data }),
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
  // `vouchers` stays for frontends cached before this change; new code reads `items`.
  return e.json(200, {
    module: target,
    module_confidence: "high",
    alternatives: [],
    readable: out.readable,
    issue: out.issue,
    items: out.vouchers,
    vouchers: out.vouchers,
  })
}

module.exports = { handle, quotaFor }
