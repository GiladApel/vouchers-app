// Shared deadlines index: every module describes its dates here; alerts and (later) the home screen read only `deadlines`.

const TYPES = {
  voucher: {
    collection: "vouchers",
    specs: (r) => [{
      kind: "voucher_expiry",
      date: r.getString("expires_at").slice(0, 10),
      open: !r.getBool("marked_used") && r.getFloat("balance") > 0,
      title: r.getString("store"),
      amount: r.getFloat("balance"),
      currency: r.getString("currency"),
    }],
  },
  subscription: {
    collection: "subscriptions",
    // Only long cycles alert (monthly reminders are noise); the home screen reads the list for monthly ones.
    specs: (r) => [{
      kind: "subscription_billing",
      date: ["quarterly", "semiannual", "yearly"].includes(r.getString("cycle")) ? r.getString("next_billing").slice(0, 10) : "",
      open: r.getString("status") === "active",
      title: r.getString("service"),
      amount: r.getFloat("amount"),
      currency: r.getString("currency"),
    }],
  },
  document: {
    collection: "documents",
    specs: (r) => [{
      kind: "document_expiry",
      date: r.getString("expiry_date").slice(0, 10),
      open: !r.getBool("archived"),
      title: r.getString("title"),
      amount: 0,
      currency: "",
    }],
  },
  warranty: {
    collection: "warranties",
    specs: (r) => [
      {
        kind: "warranty_end",
        date: r.getString("warranty_end").slice(0, 10),
        open: !r.getBool("archived"),
        title: r.getString("product"),
        amount: r.getFloat("price"),
        currency: r.getString("currency"),
      },
      {
        kind: "return_window",
        date: r.getString("return_end").slice(0, 10),
        open: !r.getBool("archived"),
        title: r.getString("product"),
        amount: r.getFloat("price"),
        currency: r.getString("currency"),
      },
    ],
  },
}

// Which rows a user may see, as a filter suffix plus its params: their household's shared items and their own private ones.
function scope(user) {
  return {
    filter: " && household = {:hh} && (visibility = 'shared' || owner = {:me})",
    params: { hh: user ? user.getString("household") : "", me: user ? user.id : "" },
  }
}

// Can this user see this record (deadline or item)? Same rule as scope(), for routes that load one record by id.
function canSee(user, rec) {
  return rec.getString("household") === user.getString("household") && (rec.getString("visibility") === "shared" || rec.getString("owner") === user.id)
}

function find(app, type, id, kind) {
  try {
    return app.findFirstRecordByFilter("deadlines", "item_type = {:t} && item_id = {:id} && kind = {:k}", { t: type, id, k: kind })
  } catch (_) {
    return null
  }
}

function sync(app, type, record) {
  const def = TYPES[type]
  if (!def) throw new Error("unknown item type " + type)
  const collection = app.findCollectionByNameOrId("deadlines")
  for (const s of def.specs(record)) {
    let d = find(app, type, record.id, s.kind)
    if (!s.date) {
      if (d) app.delete(d)
      continue
    }
    if (!d) d = new Record(collection)
    d.set("item_type", type)
    d.set("item_id", record.id)
    d.set("kind", s.kind)
    d.set("due_date", s.date + " 00:00:00.000Z")
    d.set("title", s.title)
    d.set("amount", s.amount)
    d.set("currency", s.currency)
    d.set("status", s.open ? "open" : "done")
    d.set("visibility", record.getString("visibility") || "shared")
    d.set("owner", record.getString("owner"))
    d.set("household", record.getString("household"))
    app.save(d)
  }
}

function remove(app, type, id) {
  for (const d of app.findRecordsByFilter("deadlines", "item_type = {:t} && item_id = {:id}", "", 100, 0, { t: type, id })) {
    app.delete(d)
  }
}

// Rebuilds every deadline from its item and drops orphans. Returns counts for verification.
function resyncAll(app) {
  let synced = 0
  let orphans = 0
  for (const [type, def] of Object.entries(TYPES)) {
    const ids = {}
    for (const r of app.findAllRecords(def.collection)) {
      sync(app, type, r)
      ids[r.id] = true
      synced++
    }
    for (const d of app.findRecordsByFilter("deadlines", "item_type = {:t}", "", 10000, 0, { t: type })) {
      if (!ids[d.getString("item_id")]) {
        app.delete(d)
        orphans++
      }
    }
  }
  return { synced, orphans }
}

function rulesByKind(app, householdId) {
  const out = {}
  for (const r of app.findRecordsByFilter("alert_rules", "household = {:hh}", "", 100, 0, { hh: householdId })) {
    let t = r.get("thresholds")
    try { t = JSON.parse(String(t)) } catch (_) {}
    out[r.getString("kind")] = {
      enabled: r.getBool("enabled"),
      thresholds: (Array.isArray(t) ? t : []).map(Number).filter((n) => n >= 0).sort((a, b) => a - b),
    }
  }
  return out
}

// Items to alert about on `today` (YYYY-MM-DD): smallest threshold reached and not yet sent for this due date.
// Rules are per household. `householdId` limits the run to one household. Without it, only households that have an
// admin member are included: until per-user digests (M4) the one email goes to Gilad, so other households must stay out.
function dueItems(app, today, householdId) {
  const rulesCache = {}
  const items = []
  const adminHouseholds = {}
  if (!householdId) for (const u of app.findRecordsByFilter("users", "is_admin = true", "", 100, 0)) adminHouseholds[u.getString("household")] = true
  const list = app.findRecordsByFilter("deadlines", "status = 'open' && due_date >= {:today}" + (householdId ? " && household = {:hh}" : ""),
    "due_date", 2000, 0, { today: today + " 00:00:00.000Z", hh: householdId || "" })
  for (const d of list) {
    if (!householdId && !adminHouseholds[d.getString("household")]) continue
    // Until per-user digests (M4) the single email goes to Gilad: private items are only included when an admin owns them.
    if (d.getString("visibility") === "private") {
      try {
        if (!app.findRecordById("users", d.getString("owner")).getBool("is_admin")) continue
      } catch (_) {
        continue
      }
    }
    const hh = d.getString("household")
    if (!rulesCache[hh]) rulesCache[hh] = rulesByKind(app, hh)
    const rule = rulesCache[hh][d.getString("kind")]
    if (!rule || !rule.enabled) continue
    const due = d.getString("due_date").slice(0, 10)
    if (d.getString("snoozed_until").slice(0, 10) > today) continue
    if (d.getString("dismissed_due").slice(0, 10) === due) continue
    const daysLeft = Math.round((Date.parse(due) - Date.parse(today)) / 864e5)
    const threshold = rule.thresholds.find((t) => daysLeft <= t)
    if (threshold === undefined) continue
    try {
      app.findFirstRecordByFilter("alerts_sent", "deadline = {:d} && due_date = {:due} && threshold = {:t}",
        { d: d.id, due: d.getString("due_date"), t: threshold })
      continue
    } catch (_) {}
    items.push({
      deadline_id: d.id,
      item_type: d.getString("item_type"),
      item_id: d.getString("item_id"),
      kind: d.getString("kind"),
      title: d.getString("title"),
      due_date: due,
      days_left: daysLeft,
      threshold,
      amount: d.getFloat("amount"),
      currency: d.getString("currency"),
      visibility: d.getString("visibility"),
      owner: d.getString("owner"),
      household: hh,
    })
  }
  return items
}

function ack(app, items) {
  const collection = app.findCollectionByNameOrId("alerts_sent")
  let saved = 0
  for (const it of items) {
    let d
    try {
      d = app.findRecordById("deadlines", String(it.deadline_id))
    } catch (_) {
      continue
    }
    try {
      const rec = new Record(collection)
      rec.set("deadline", d.id)
      rec.set("due_date", d.getString("due_date"))
      rec.set("threshold", Number(it.threshold))
      rec.set("sent_at", new DateTime().string())
      app.save(rec)
      saved++
    } catch (_) {
      // Unique index: already recorded for this (deadline, due_date, threshold).
    }
  }
  return saved
}

module.exports = { TYPES, scope, canSee, sync, remove, resyncAll, dueItems, ack }
