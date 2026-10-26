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

module.exports = { normalizeKey, advance, rollForward }
