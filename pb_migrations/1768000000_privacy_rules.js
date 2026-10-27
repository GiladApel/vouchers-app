/// <reference path="../pb_data/types.d.ts" />

// Multi-user M2: private items. A private item is visible only to its owner; shared items to the whole household.
// Only the owner may change an item's visibility (otherwise a member could hide a shared item from its owner).
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const SEE = AUTH + ' && household = @request.auth.household && (visibility = "shared" || owner = @request.auth.id)'
  const GUARD = " && @request.body.owner:isset = false && @request.body.household:isset = false && (@request.body.visibility:isset = false || owner = @request.auth.id)"
  const extra = { vouchers: " && @request.body.balance:isset = false", warranties: "", subscriptions: "", documents: "" }
  for (const [name, more] of Object.entries(extra)) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = SEE
    c.viewRule = SEE
    c.updateRule = SEE + more + GUARD
    c.deleteRule = SEE
    app.save(c)
  }
  const usage = app.findCollectionByNameOrId("voucher_usage")
  usage.listRule = AUTH + ' && voucher.household = @request.auth.household && (voucher.visibility = "shared" || voucher.owner = @request.auth.id)'
  usage.viewRule = usage.listRule
  app.save(usage)
  const deadlines = app.findCollectionByNameOrId("deadlines")
  deadlines.listRule = SEE
  deadlines.viewRule = SEE
  app.save(deadlines)
}, (app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const SCOPE = AUTH + " && household = @request.auth.household"
  const GUARD = " && @request.body.owner:isset = false && @request.body.household:isset = false"
  const extra = { vouchers: " && @request.body.balance:isset = false", warranties: "", subscriptions: "", documents: "" }
  for (const [name, more] of Object.entries(extra)) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = SCOPE; c.viewRule = SCOPE; c.updateRule = SCOPE + more + GUARD; c.deleteRule = SCOPE
    app.save(c)
  }
  const usage = app.findCollectionByNameOrId("voucher_usage")
  usage.listRule = AUTH + " && voucher.household = @request.auth.household"
  usage.viewRule = usage.listRule
  app.save(usage)
  for (const name of ["deadlines"]) {
    const c = app.findCollectionByNameOrId(name)
    c.listRule = SCOPE; c.viewRule = SCOPE
    app.save(c)
  }
})
