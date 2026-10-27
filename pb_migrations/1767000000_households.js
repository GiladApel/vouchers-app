/// <reference path="../pb_data/types.d.ts" />

// Multi-user M1: households. Every user belongs to one household; items, deadlines and alert rules are scoped to it.
// Existing data goes to one household for Gilad and Sapir, so nothing changes for them.
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const SCOPE = AUTH + " && household = @request.auth.household"
  const OWNER_EMAIL = "gilad5670@gmail.com"

  const households = new Collection({
    type: "base",
    name: "households",
    listRule: "id = @request.auth.household",
    viewRule: "id = @request.auth.household",
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "name", required: true, max: 200 },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
    ],
  })
  app.save(households)

  // --- users: household, admin flag, disabled flag, email digest opt-out. Clients can't change the first three.
  const users = app.findCollectionByNameOrId("users")
  users.fields.add(new RelationField({ name: "household", maxSelect: 1, collectionId: households.id, cascadeDelete: false }))
  users.fields.add(new BoolField({ name: "is_admin" }))
  users.fields.add(new BoolField({ name: "disabled" }))
  users.fields.add(new BoolField({ name: "notify_email" }))
  users.updateRule = "id = @request.auth.id && @request.body.is_admin:isset = false && @request.body.household:isset = false && @request.body.disabled:isset = false"
  app.save(users)

  // Reload after the save: records fetched before the new fields existed don't persist values for them.
  let hid = ""
  const existing = app.findAllRecords("users")
  if (existing.length) {
    const h = new Record(households)
    h.set("name", "Gilad & Sapir")
    app.save(h)
    hid = h.id
    for (const u of app.findAllRecords("users")) {
      u.set("household", hid)
      u.set("notify_email", true)
      if (u.getString("email") === OWNER_EMAIL) u.set("is_admin", true)
      app.saveNoValidate(u)
    }
  }

  // A fresh database (tests) has no users: the default rules seeded by an earlier migration belong to nobody.
  // Each new household gets its own defaults from pb_hooks/lib/households.js.
  if (!hid) for (const r of app.findAllRecords("alert_rules")) app.delete(r)

  // --- add `household` to every scoped collection: optional, backfill, then required
  for (const name of ["vouchers", "warranties", "subscriptions", "documents", "deadlines", "alert_rules"]) {
    const c = app.findCollectionByNameOrId(name)
    c.fields.add(new RelationField({ name: "household", maxSelect: 1, collectionId: households.id, cascadeDelete: false }))
    app.save(c)
    for (const r of app.findAllRecords(name)) {
      r.set("household", hid)
      app.saveNoValidate(r)
    }
    const c2 = app.findCollectionByNameOrId(name)
    c2.fields.getByName("household").required = true
    app.save(c2)
  }

  // --- rules: household scope everywhere (the privacy clause is added in M2)
  const CREATE = AUTH + ' && @request.auth.household != ""'
  const guards = {
    vouchers: " && @request.body.balance:isset = false",
    warranties: "", subscriptions: "", documents: "",
  }
  for (const [name, extra] of Object.entries(guards)) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = SCOPE
    c.viewRule = SCOPE
    c.createRule = CREATE
    c.updateRule = SCOPE + extra + " && @request.body.owner:isset = false && @request.body.household:isset = false"
    c.deleteRule = SCOPE
    app.save(c)
  }
  const usage = app.findCollectionByNameOrId("voucher_usage")
  usage.listRule = AUTH + " && voucher.household = @request.auth.household"
  usage.viewRule = usage.listRule
  app.save(usage)

  const deadlines = app.findCollectionByNameOrId("deadlines")
  deadlines.listRule = SCOPE
  deadlines.viewRule = SCOPE
  app.save(deadlines)

  const rules = app.findCollectionByNameOrId("alert_rules")
  rules.listRule = SCOPE
  rules.viewRule = SCOPE
  rules.updateRule = SCOPE + " && @request.body.kind:isset = false && @request.body.household:isset = false"
  rules.indexes = ["CREATE UNIQUE INDEX idx_alert_rules_household_kind ON alert_rules (household, kind)"]
  app.save(rules)
}, (app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const back = {
    vouchers: AUTH + " && @request.body.balance:isset = false && @request.body.owner:isset = false",
    warranties: AUTH + " && @request.body.owner:isset = false",
    subscriptions: AUTH + " && @request.body.owner:isset = false",
    documents: AUTH + " && @request.body.owner:isset = false",
  }
  for (const [name, update] of Object.entries(back)) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = AUTH; c.viewRule = AUTH; c.createRule = AUTH; c.updateRule = update; c.deleteRule = AUTH
    app.save(c)
  }
  for (const name of ["voucher_usage", "deadlines"]) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = AUTH; c.viewRule = AUTH
    app.save(c)
  }
  const rules = app.findCollectionByNameOrId("alert_rules")
  rules.listRule = AUTH; rules.viewRule = AUTH; rules.updateRule = AUTH + " && @request.body.kind:isset = false"
  rules.indexes = []
  app.save(rules)
  for (const name of ["vouchers", "warranties", "subscriptions", "documents", "deadlines", "alert_rules"]) {
    const c = app.findCollectionByNameOrId(name)
    c.fields.removeByName("household")
    app.save(c)
  }
  const users = app.findCollectionByNameOrId("users")
  users.updateRule = "id = @request.auth.id"
  for (const f of ["household", "is_admin", "disabled", "notify_email"]) users.fields.removeByName(f)
  app.save(users)
  app.delete(app.findCollectionByNameOrId("households"))
})
