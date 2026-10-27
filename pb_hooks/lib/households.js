// Households: every user belongs to one; items, deadlines and alert rules are scoped to it.

const DEFAULT_RULES = [
  ["voucher_expiry", [14, 7, 1], true],
  ["subscription_billing", [7, 1], true],
  ["document_expiry", [60, 30, 7], true],
  // The warranties module has no screen, so its rules start muted (same as Gilad's household).
  ["warranty_end", [30, 7], false],
  ["return_window", [5, 1], false],
]

function seedRules(app, householdId) {
  const col = app.findCollectionByNameOrId("alert_rules")
  for (const [kind, thresholds, enabled] of DEFAULT_RULES) {
    const r = new Record(col)
    r.set("kind", kind)
    r.set("thresholds", thresholds)
    r.set("enabled", enabled)
    r.set("household", householdId)
    app.save(r)
  }
}

// Called before a user is created: a user without a household gets a new one of their own (with default alert rules).
function ensureHousehold(app, user) {
  if (user.getString("household")) return
  const h = new Record(app.findCollectionByNameOrId("households"))
  h.set("name", user.getString("email").split("@")[0] || "household")
  app.save(h)
  seedRules(app, h.id)
  user.set("household", h.id)
}

module.exports = { DEFAULT_RULES, seedRules, ensureHousehold }
