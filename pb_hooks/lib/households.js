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

function createHousehold(app, name) {
  const h = new Record(app.findCollectionByNameOrId("households"))
  h.set("name", name || "household")
  app.save(h)
  seedRules(app, h.id)
  return h
}

// Runs after a user is saved (so a failed create leaves nothing behind): a user without a household gets one of their own.
function ensureHousehold(app, user) {
  if (user.getString("household")) return
  app.runInTransaction((tx) => {
    const h = createHousehold(tx, user.getString("email").split("@")[0])
    const u = tx.findRecordById("users", user.id)
    u.set("household", h.id)
    tx.save(u)
    user.set("household", h.id)
  })
}

const FILE_FIELDS = [["vouchers", "image"], ["warranties", "image"], ["subscriptions", "image"], ["documents", "file"]]

// Bytes of uploaded originals for one household (thumbnails not counted).
function storageUsed(app, householdId) {
  let bytes = 0
  for (const [col, field] of FILE_FIELDS) {
    // getStringSlice covers single-file fields and documents' multi-file field alike.
    for (const r of app.findRecordsByFilter(col, "household = {:hh}", "", 100000, 0, { hh: householdId })) {
      for (const name of r.getStringSlice(field)) {
        try { bytes += $os.stat(`${app.dataDir()}/storage/${r.baseFilesPath()}/${name}`).size() } catch (_) {}
      }
    }
  }
  return bytes
}

function storageCapMB(app, householdId) {
  let cap = 0
  try { cap = app.findRecordById("households", householdId).getFloat("storage_mb") } catch (_) {}
  return cap > 0 ? cap : Number($os.getenv("HOUSEHOLD_STORAGE_MB")) || 200
}

// Refuses a multipart (file) request once the household is at its cap. The new file isn't counted yet, so a household
// can go over by at most one file (10 MB).
function guardUpload(e) {
  const type = String(e.requestInfo().headers["content_type"] || "")
  if (!type.startsWith("multipart/form-data") || !e.auth || e.auth.collection().name !== "users") return
  const hh = e.auth.getString("household")
  const cap = storageCapMB(e.app, hh)
  if (storageUsed(e.app, hh) >= cap * 1024 * 1024) {
    throw new BadRequestError(`נגמר מקום האחסון של משק הבית (${cap}MB). אפשר למחוק קבצים ישנים או לבקש מהמנהל עוד מקום.`)
  }
}

module.exports = { DEFAULT_RULES, seedRules, createHousehold, ensureHousehold, storageUsed, storageCapMB, guardUpload }
