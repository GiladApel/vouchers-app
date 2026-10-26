/// <reference path="../pb_data/types.d.ts" />

// Phase 0 of the multi-module app: ownership on vouchers, a shared deadlines index, configurable alert rules,
// per-user extraction quota. Additive only: no existing field or rule is removed.
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const OWNER_EMAIL = "gilad5670@gmail.com"
  const users = app.findCollectionByNameOrId("users")
  const existing = app.findAllRecords("vouchers")
  // Existing vouchers belong to Gilad. A fresh database (tests) has none, so the account is only required when needed.
  const owner = existing.length ? app.findAuthRecordByEmail("users", OWNER_EMAIL) : null

  // --- vouchers: visibility + owner (added optional, backfilled, then made required)
  const vouchers = app.findCollectionByNameOrId("vouchers")
  vouchers.fields.add(new SelectField({ name: "visibility", maxSelect: 1, values: ["shared", "private"] }))
  vouchers.fields.add(new RelationField({ name: "owner", maxSelect: 1, collectionId: users.id, cascadeDelete: false }))
  app.save(vouchers)

  // Reload: records fetched before the fields existed don't persist values for them.
  for (const v of app.findAllRecords("vouchers")) {
    v.set("visibility", "shared")
    v.set("owner", owner.id)
    app.saveNoValidate(v)
  }

  vouchers.fields.getByName("visibility").required = true
  vouchers.fields.getByName("owner").required = true
  // Balance only through the balance route; owner is set by the server and never changes.
  vouchers.updateRule = AUTH + " && @request.body.balance:isset = false && @request.body.owner:isset = false"
  app.save(vouchers)

  // --- deadlines: one row per (item, kind); hook-only writes
  const deadlines = new Collection({
    type: "base",
    name: "deadlines",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "select", name: "item_type", required: true, maxSelect: 1, values: ["voucher", "warranty", "subscription", "document"] },
      { type: "text", name: "item_id", required: true, max: 15 },
      { type: "select", name: "kind", required: true, maxSelect: 1,
        values: ["voucher_expiry", "warranty_end", "return_window", "subscription_billing", "document_expiry"] },
      { type: "date", name: "due_date", required: true },
      { type: "text", name: "title", max: 300 },
      { type: "number", name: "amount" },
      { type: "text", name: "currency", max: 3 },
      { type: "select", name: "status", required: true, maxSelect: 1, values: ["open", "done"] },
      { type: "date", name: "snoozed_until" },
      { type: "date", name: "dismissed_due" },
      { type: "select", name: "visibility", required: true, maxSelect: 1, values: ["shared", "private"] },
      { type: "relation", name: "owner", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX idx_deadlines_item_kind ON deadlines (item_type, item_id, kind)",
      "CREATE INDEX idx_deadlines_status_due ON deadlines (status, due_date)",
      "CREATE INDEX idx_deadlines_owner ON deadlines (owner)",
    ],
  })
  app.save(deadlines)

  // --- alert_rules: thresholds per kind, editable by users
  const rules = new Collection({
    type: "base",
    name: "alert_rules",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: null,
    updateRule: AUTH + " && @request.body.kind:isset = false",
    deleteRule: null,
    fields: [
      { type: "select", name: "kind", required: true, maxSelect: 1,
        values: ["voucher_expiry", "warranty_end", "return_window", "subscription_billing", "document_expiry"] },
      { type: "json", name: "thresholds", maxSize: 2000 },
      { type: "bool", name: "enabled" },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_alert_rules_kind ON alert_rules (kind)"],
  })
  app.save(rules)
  const DEFAULT_RULES = {
    voucher_expiry: [14, 7, 1],
    warranty_end: [30, 7],
    return_window: [5, 1],
    subscription_billing: [7, 1],
    document_expiry: [60, 30, 7],
  }
  for (const [kind, thresholds] of Object.entries(DEFAULT_RULES)) {
    const r = new Record(rules)
    r.set("kind", kind)
    r.set("thresholds", thresholds)
    r.set("enabled", true)
    app.save(r)
  }

  // --- alerts_sent: dedupe per (deadline, due_date, threshold), so a moved due date alerts again
  const sent = new Collection({
    type: "base",
    name: "alerts_sent",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "deadline", required: true, maxSelect: 1, collectionId: deadlines.id, cascadeDelete: true },
      { type: "date", name: "due_date", required: true },
      { type: "number", name: "threshold" },
      { type: "date", name: "sent_at", required: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_alerts_sent_unique ON alerts_sent (deadline, due_date, threshold)"],
  })
  app.save(sent)

  // --- extraction quota
  app.save(new Collection({
    type: "base",
    name: "usage_counters",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "user", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: true },
      { type: "text", name: "day", required: true, max: 10 },
      { type: "number", name: "extractions" },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_usage_counters_user_day ON usage_counters (user, day)"],
  }))
  app.save(new Collection({
    type: "base",
    name: "quota_overrides",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "user", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: true },
      { type: "number", name: "cap", required: true },
      { type: "date", name: "until", required: true },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
    ],
  }))

  // --- backfill deadlines from vouchers (same rules as pb_hooks/lib/deadlines.js)
  for (const v of app.findAllRecords("vouchers")) {
    const expires = v.getString("expires_at").slice(0, 10)
    if (!expires) continue
    let d
    try {
      d = app.findFirstRecordByFilter("deadlines", "item_type = 'voucher' && item_id = {:id} && kind = 'voucher_expiry'", { id: v.id })
    } catch (_) {
      d = new Record(deadlines)
    }
    d.set("item_type", "voucher")
    d.set("item_id", v.id)
    d.set("kind", "voucher_expiry")
    d.set("due_date", expires + " 00:00:00.000Z")
    d.set("title", v.getString("store"))
    d.set("amount", v.getFloat("balance"))
    d.set("currency", v.getString("currency"))
    d.set("status", !v.getBool("marked_used") && v.getFloat("balance") > 0 ? "open" : "done")
    d.set("visibility", v.getString("visibility"))
    d.set("owner", v.getString("owner"))
    app.save(d)
  }

  // --- carry over alerts already sent so nobody gets re-alerted
  for (const a of app.findAllRecords("alert_log")) {
    let d
    try {
      d = app.findFirstRecordByFilter("deadlines", "item_type = 'voucher' && item_id = {:id} && kind = 'voucher_expiry'", { id: a.getString("voucher") })
    } catch (_) {
      continue
    }
    const s = new Record(sent)
    s.set("deadline", d.id)
    s.set("due_date", d.getString("due_date"))
    s.set("threshold", a.getInt("threshold"))
    s.set("sent_at", a.getString("sent_at"))
    app.save(s)
  }

  // --- rate limits for the new routes
  const settings = app.settings()
  const rulesList = settings.rateLimits.rules.map((r) => ({ label: r.label, audience: r.audience, maxRequests: r.maxRequests, duration: r.duration }))
  for (const [label, maxRequests, duration] of [["/api/extract", 10, 60], ["/api/export", 5, 60], ["/api/import", 5, 60]]) {
    if (!rulesList.some((r) => r.label === label)) rulesList.push({ label, audience: "", maxRequests, duration })
  }
  unmarshal({ rateLimits: { rules: rulesList } }, settings)
  app.save(settings)
}, (app) => {
  for (const name of ["quota_overrides", "usage_counters", "alerts_sent", "alert_rules", "deadlines"]) {
    try { app.delete(app.findCollectionByNameOrId(name)) } catch (_) {}
  }
  const vouchers = app.findCollectionByNameOrId("vouchers")
  vouchers.updateRule = '@request.auth.id != "" && @request.auth.collectionName = "users" && @request.body.balance:isset = false'
  vouchers.fields.removeByName("owner")
  vouchers.fields.removeByName("visibility")
  app.save(vouchers)
})
