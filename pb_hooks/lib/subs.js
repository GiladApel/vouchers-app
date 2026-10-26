// Subscription helpers shared by hooks and the daily roll-forward. Pure functions: no PocketBase globals at load time.
// core/subs-logic.js in the frontend has the same normalizeKey; tests/subs-logic.test.mjs keeps them identical.

const ALIASES = {
  "נטפליקס": "netflix", "ספוטיפיי": "spotify", "יס": "yes", "דיסני": "disney", "דיסניפלוס": "disneyplus",
  "אמזון": "amazon", "אמזוןפריים": "amazonprime", "גוגל": "google", "אפל": "apple", "יוטיוב": "youtube",
  "הוט": "hot", "סלקום": "cellcom", "פרטנר": "partner", "פלאפון": "pelephone", "מיקרוסופט": "microsoft",
}

function normalizeKey(name) {
  let s = String(name || "").toLowerCase()
  s = s.replace(/בע"מ|בעמ/g, " ").replace(/\.(com|co\.il|net)\b/g, " ").replace(/\b(inc|ltd|llc|corp|co)\b\.?/g, " ")
  s = s.replace(/[^a-z0-9֐-׿]/g, "")
  return ALIASES[s] || s
}

const CYCLE_MONTHS = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 }

// Next billing date after `iso` (YYYY-MM-DD) for the cycle; month ends clamp (31 Jan + 1 month = 28/29 Feb).
function advance(iso, cycle) {
  const t = new Date(iso + "T00:00:00Z")
  if (cycle === "weekly") return new Date(t.getTime() + 7 * 864e5).toISOString().slice(0, 10)
  const n = CYCLE_MONTHS[cycle] || 1
  const day = t.getUTCDate()
  const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(day, last))
  return first.toISOString().slice(0, 10)
}

// Rolls active subscriptions whose billing date has passed forward to the next future date. Returns how many changed.
function rollForward(app, today) {
  let rolled = 0
  for (const r of app.findRecordsByFilter("subscriptions", "status = 'active' && next_billing != '' && next_billing < {:t}", "", 10000, 0, { t: today + " 00:00:00.000Z" })) {
    let d = r.getString("next_billing").slice(0, 10)
    const cycle = r.getString("cycle")
    for (let i = 0; i < 1000 && d < today; i++) d = advance(d, cycle)
    r.set("next_billing", d + " 00:00:00.000Z")
    app.save(r)
    rolled++
  }
  return rolled
}

const PER_MONTH = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12 }
const CYCLE_DAYS = { weekly: 7, monthly: 30, quarterly: 91, semiannual: 182, yearly: 365 }

const monthlyCost = (amount, cycle) => (amount || 0) * (PER_MONTH[cycle] === undefined ? 1 : PER_MONTH[cycle])

// Same rules as flags() in core/subs-logic.js (tests/subs-logic.test.mjs compares them): [{ ids, reason: duplicate | similar | unused }].
function flags(subs, today) {
  const active = subs.filter((s) => s.status === "active")
  const out = []
  const keyOf = (s) => s.service_key || normalizeKey(s.service)
  const byKey = {}
  for (const s of active) (byKey[keyOf(s)] = byKey[keyOf(s)] || []).push(s)
  for (const k of Object.keys(byKey)) if (byKey[k].length > 1) out.push({ ids: byKey[k].map((s) => s.id), reason: "duplicate" })
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]
      const b = active[j]
      if (keyOf(a) === keyOf(b)) continue
      if (a.cycle !== b.cycle || !a.payment_hint || a.payment_hint !== b.payment_hint) continue
      const hi = Math.max(a.amount, b.amount)
      if (hi > 0 && Math.abs(a.amount - b.amount) / hi <= 0.03) out.push({ ids: [a.id, b.id], reason: "similar" })
    }
  }
  for (const s of active) {
    const ref = (s.last_seen || "").slice(0, 10) || (s.created || "").slice(0, 10)
    if (ref && (Date.parse(today) - Date.parse(ref)) / 864e5 > 2 * CYCLE_DAYS[s.cycle]) out.push({ ids: [s.id], reason: "unused" })
  }
  return out
}

module.exports = { normalizeKey, advance, rollForward, monthlyCost, flags }
