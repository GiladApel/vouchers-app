// JSON import for the export produced by GET /api/export. All-or-nothing, never overwrites existing records.

const ID = /^[a-z0-9]{15}$/
const DATE = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/
const MAX_BYTES = 5 * 1024 * 1024

const isNum = (n) => typeof n === "number" && isFinite(n)
const str = (s, max) => typeof s === "string" && s.length <= max
const optDate = (s) => s === undefined || s === null || s === "" || (typeof s === "string" && DATE.test(s))

function validateVoucher(v) {
  const errs = []
  if (!v || !ID.test(v.id)) errs.push("bad id")
  if (!str(v.store, 200) || !v.store.trim()) errs.push("store")
  if (!isNum(v.balance) || v.balance < 0) errs.push("balance")
  if (v.amount !== undefined && v.amount !== null && (!isNum(v.amount) || v.amount < 0)) errs.push("amount")
  if (!["ILS", "USD", "EUR"].includes(v.currency)) errs.push("currency")
  if (!optDate(v.expires_at)) errs.push("expires_at")
  if (v.barcode_type && !["qr", "code128", "ean13", "code39", "none"].includes(v.barcode_type)) errs.push("barcode_type")
  for (const [k, max] of [["code", 500], ["pin", 100], ["barcode_value", 2000], ["notes", 5000]]) {
    if (v[k] !== undefined && v[k] !== null && !str(v[k], max)) errs.push(k)
  }
  if (v.visibility !== undefined && !["shared", "private"].includes(v.visibility)) errs.push("visibility")
  return errs
}

function validateWarranty(w) {
  const errs = []
  if (!w || !ID.test(w.id)) errs.push("bad id")
  if (!str(w.product, 300) || !w.product.trim()) errs.push("product")
  if (w.price !== undefined && w.price !== null && (!isNum(w.price) || w.price < 0)) errs.push("price")
  if (w.currency && !["ILS", "USD", "EUR"].includes(w.currency)) errs.push("currency")
  for (const k of ["purchase_date", "warranty_end", "return_end"]) if (!optDate(w[k])) errs.push(k)
  for (const [k, max] of [["store", 200], ["serial", 200], ["notes", 5000]]) {
    if (w[k] !== undefined && w[k] !== null && !str(w[k], max)) errs.push(k)
  }
  if (w.visibility !== undefined && !["shared", "private"].includes(w.visibility)) errs.push("visibility")
  return errs
}

const CYCLES = ["weekly", "monthly", "quarterly", "semiannual", "yearly"]

function validateSubscription(x) {
  const errs = []
  if (!x || !ID.test(x.id)) errs.push("bad id")
  if (!str(x.service, 200) || !x.service.trim()) errs.push("service")
  if (!isNum(x.amount) || x.amount < 0) errs.push("amount")
  if (x.currency && !["ILS", "USD", "EUR"].includes(x.currency)) errs.push("currency")
  if (!CYCLES.includes(x.cycle)) errs.push("cycle")
  if (!["active", "paused", "cancelled"].includes(x.status)) errs.push("status")
  if (x.category && !["streaming", "software", "telecom", "insurance", "fitness", "news", "cloud", "other"].includes(x.category)) errs.push("category")
  if (x.source && !["screenshot", "email", "statement", "manual"].includes(x.source)) errs.push("source")
  for (const k of ["next_billing", "last_seen"]) if (!optDate(x[k])) errs.push(k)
  for (const [k, max] of [["payment_hint", 100], ["notes", 5000]]) {
    if (x[k] !== undefined && x[k] !== null && !str(x[k], max)) errs.push(k)
  }
  if (x.visibility !== undefined && !["shared", "private"].includes(x.visibility)) errs.push("visibility")
  return errs
}

function validateUsage(u) {
  const errs = []
  if (!u || !ID.test(u.id)) errs.push("bad id")
  if (!ID.test(u.voucher || "")) errs.push("voucher")
  if (!["use", "adjust"].includes(u.kind)) errs.push("kind")
  if (!isNum(u.amount)) errs.push("amount")
  if (!isNum(u.balance_after) || u.balance_after < 0) errs.push("balance_after")
  if (!u.used_at || !DATE.test(u.used_at)) errs.push("used_at")
  if (u.note !== undefined && u.note !== null && !str(u.note, 500)) errs.push("note")
  return errs
}

function exists(app, collection, id) {
  try {
    app.findRecordById(collection, id)
    return true
  } catch (_) {
    return false
  }
}

function inHousehold(app, collection, id, householdId) {
  try {
    return app.findRecordById(collection, id).getString("household") === householdId
  } catch (_) {
    return false
  }
}

// An imported owner is kept only when that user is in the importer's household.
function userExists(app, id, householdId) {
  if (typeof id !== "string" || !ID.test(id)) return false
  try {
    return app.findRecordById("users", id).getString("household") === householdId
  } catch (_) {
    return false
  }
}

function importData(e) {
  if (e.request.contentLength > MAX_BYTES) throw new BadRequestError("הקובץ גדול מדי (מקסימום 5MB)")
  const body = e.requestInfo().body
  const dryRun = body.dry_run !== false
  const data = body.data || {}
  if (![1, 2].includes(data.version)) throw new BadRequestError("קובץ גיבוי לא מוכר")
  const vouchers = Array.isArray(data.vouchers) ? data.vouchers : []
  const usage = Array.isArray(data.voucher_usage) ? data.voucher_usage : []
  const warranties = Array.isArray(data.warranties) ? data.warranties : []
  const subs = Array.isArray(data.subscriptions) ? data.subscriptions : []
  const rules = Array.isArray(data.alert_rules) ? data.alert_rules : []

  const errors = []
  const plan = { vouchers: [], voucher_usage: [], warranties: [], subscriptions: [], alert_rules: [] }
  const skipped = { vouchers: 0, voucher_usage: 0, warranties: 0, subscriptions: 0 }
  const voucherIds = {}

  vouchers.forEach((v, i) => {
    const errs = validateVoucher(v)
    if (errs.length) return errors.push(`vouchers[${i}]: ${errs.join(", ")}`)
    voucherIds[v.id] = true
    if (exists(e.app, "vouchers", v.id)) return skipped.vouchers++
    plan.vouchers.push(v)
  })
  usage.forEach((u, i) => {
    const errs = validateUsage(u)
    if (!errs.length && !voucherIds[u.voucher] && !inHousehold(e.app, "vouchers", u.voucher, e.auth.getString("household"))) errs.push("voucher not found")
    if (errs.length) return errors.push(`voucher_usage[${i}]: ${errs.join(", ")}`)
    if (exists(e.app, "voucher_usage", u.id)) return skipped.voucher_usage++
    plan.voucher_usage.push(u)
  })
  warranties.forEach((w, i) => {
    const errs = validateWarranty(w)
    if (errs.length) return errors.push(`warranties[${i}]: ${errs.join(", ")}`)
    if (exists(e.app, "warranties", w.id)) return skipped.warranties++
    plan.warranties.push(w)
  })
  subs.forEach((x, i) => {
    const errs = validateSubscription(x)
    if (errs.length) return errors.push(`subscriptions[${i}]: ${errs.join(", ")}`)
    if (exists(e.app, "subscriptions", x.id)) return skipped.subscriptions++
    plan.subscriptions.push(x)
  })
  rules.forEach((r, i) => {
    const ok = r && typeof r.kind === "string" && Array.isArray(r.thresholds) &&
      r.thresholds.every((t) => Number.isInteger(t) && t >= 0 && t <= 365) && typeof r.enabled === "boolean"
    if (!ok) return errors.push(`alert_rules[${i}]: invalid`)
    plan.alert_rules.push(r)
  })

  const summary = {
    dry_run: dryRun,
    created: { vouchers: plan.vouchers.length, voucher_usage: plan.voucher_usage.length, warranties: plan.warranties.length, subscriptions: plan.subscriptions.length },
    skipped_existing: skipped,
    alert_rules_updated: plan.alert_rules.length,
    errors,
  }
  if (errors.length) return e.json(400, summary)
  if (dryRun) return e.json(200, summary)

  const hh = e.auth.getString("household")
  e.app.runInTransaction((tx) => {
    const vc = tx.findCollectionByNameOrId("vouchers")
    for (const v of plan.vouchers) {
      const r = new Record(vc)
      r.set("id", v.id)
      for (const k of ["store", "amount", "balance", "currency", "expires_at", "code", "pin", "barcode_type", "barcode_value", "notes", "marked_used"]) {
        if (v[k] !== undefined && v[k] !== null) r.set(k, v[k])
      }
      r.set("visibility", v.visibility || "shared")
      // Keep the original owner when that user still exists, otherwise the importing user owns it.
      r.set("owner", userExists(tx, v.owner, hh) ? v.owner : e.auth.id)
      r.set("household", hh)
      tx.save(r)
    }
    const uc = tx.findCollectionByNameOrId("voucher_usage")
    for (const u of plan.voucher_usage) {
      const r = new Record(uc)
      r.set("id", u.id)
      for (const k of ["voucher", "kind", "amount", "balance_after", "note", "used_at"]) {
        if (u[k] !== undefined && u[k] !== null) r.set(k, u[k])
      }
      tx.save(r)
    }
    const wc = tx.findCollectionByNameOrId("warranties")
    for (const w of plan.warranties) {
      const r = new Record(wc)
      r.set("id", w.id)
      for (const k of ["product", "store", "purchase_date", "price", "currency", "warranty_end", "return_end", "serial", "notes", "archived"]) {
        if (w[k] !== undefined && w[k] !== null) r.set(k, w[k])
      }
      r.set("visibility", w.visibility || "shared")
      r.set("owner", userExists(tx, w.owner, hh) ? w.owner : e.auth.id)
      r.set("household", hh)
      tx.save(r)
    }
    const sc = tx.findCollectionByNameOrId("subscriptions")
    for (const x of plan.subscriptions) {
      const r = new Record(sc)
      r.set("id", x.id)
      for (const k of ["service", "amount", "currency", "cycle", "next_billing", "status", "category", "payment_hint", "last_seen", "source", "notes"]) {
        if (x[k] !== undefined && x[k] !== null) r.set(k, x[k])
      }
      r.set("visibility", x.visibility || "shared")
      r.set("owner", userExists(tx, x.owner, hh) ? x.owner : e.auth.id)
      r.set("household", hh)
      tx.save(r)
    }
    for (const rule of plan.alert_rules) {
      try {
        const r = tx.findFirstRecordByFilter("alert_rules", "kind = {:k} && household = {:hh}", { k: rule.kind, hh })
        r.set("thresholds", rule.thresholds)
        r.set("enabled", rule.enabled)
        tx.save(r)
      } catch (_) {}
    }
  })
  return e.json(200, summary)
}

module.exports = { importData }
