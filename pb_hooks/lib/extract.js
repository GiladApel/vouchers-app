// Extraction proxy (to n8n) with module routing and a per-user daily quota.

const AI_MODULES = ["voucher", "subscription"] // grows with each phase; "document" is never sent to AI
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
  // Either a file (base64) or pasted text (billing emails).
  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (text) {
    if (text.length > 50000) throw new BadRequestError("הטקסט ארוך מדי")
  } else {
    if (!MEDIA.includes(body.media_type) || typeof body.data !== "string" || !body.data) {
      throw new BadRequestError("סוג קובץ לא נתמך")
    }
    if (body.data.length > 11 * 1024 * 1024) throw new BadRequestError("הקובץ גדול מדי")
  }
  const payload = text ? { text } : { media_type: body.media_type, data: body.data }

  // One shared free Gemini quota: a daily cap for the whole app, so no single household can use it up. Admins are exempt.
  if (!e.auth.getBool("is_admin")) {
    const globalCap = Number($os.getenv("GLOBAL_EXTRACT_DAILY_CAP")) || 200
    let total = 0
    for (const c of e.app.findRecordsByFilter("usage_counters", "day = {:d}", "", 100000, 0, { d: today() })) total += c.getInt("extractions")
    if (total >= globalCap) throw new TooManyRequestsError("המכסה היומית של קריאה אוטומטית לכל המשתמשים נגמרה. אפשר למלא ידנית, או לנסות שוב מחר.")
  }
  const q = quotaFor(e.app, e.auth.id)
  if (q.used >= q.cap) {
    throw new TooManyRequestsError(`הגעת למכסה היומית (${q.cap} קריאות). אפשר למלא ידנית, או לנסות שוב מחר.`)
  }
  countExtraction(e.app, e.auth.id)

  const callN8n = (mod) => {
    let res
    try {
      res = $http.send({
        url: $os.getenv("N8N_EXTRACT_URL"),
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-secret": $os.getenv("N8N_WEBHOOK_SECRET") },
        body: JSON.stringify({ module: mod, ...payload }),
        timeout: 120,
      })
    } catch (err) {
      e.app.logger().error("extract: n8n request failed", "error", String(err))
      return { fail: e.json(502, { message: "שירות החילוץ לא זמין כרגע" }) }
    }
    return { res }
  }
  const bad = (res) => {
    e.app.logger().error("extract: bad n8n response", "status", res.statusCode)
    return e.json(502, { message: (res.json && res.json.message) || "החילוץ נכשל" })
  }

  // Auto: a cheap classification call picks the module, then the normal extraction runs with that module.
  let target = module
  let confidence = "high"
  let alternatives = []
  if (module === "auto") {
    const c = callN8n("classify")
    if (c.fail) return c.fail
    const cls = c.res.json
    if (c.res.statusCode !== 200 || !cls || !AI_MODULES.includes(cls.module)) return bad(c.res)
    target = cls.module
    confidence = ["high", "medium", "low"].includes(cls.confidence) ? cls.confidence : "low"
    alternatives = AI_MODULES.filter((m) => m !== target)
  }

  const x = callN8n(target)
  if (x.fail) return x.fail
  const out = x.res.json
  const items = out && (Array.isArray(out.items) ? out.items : out.vouchers)
  if (x.res.statusCode !== 200 || !Array.isArray(items)) return bad(x.res)
  // `vouchers` stays for frontends cached before the multi-module change; new code reads `items`.
  return e.json(200, {
    module: target,
    module_confidence: confidence,
    alternatives,
    readable: out.readable,
    issue: out.issue,
    items,
    vouchers: target === "voucher" ? items : [],
  })
}

module.exports = { handle, quotaFor }
