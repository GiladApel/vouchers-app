// Subscription math and flags. normalizeKey must stay identical to pb_hooks/lib/subs.js (tests/subs-logic.test.mjs checks it).

const ALIASES = {
  "נטפליקס": "netflix", "ספוטיפיי": "spotify", "יס": "yes", "דיסני": "disney", "דיסניפלוס": "disneyplus",
  "אמזון": "amazon", "אמזוןפריים": "amazonprime", "גוגל": "google", "אפל": "apple", "יוטיוב": "youtube",
  "הוט": "hot", "סלקום": "cellcom", "פרטנר": "partner", "פלאפון": "pelephone", "מיקרוסופט": "microsoft",
}

export function normalizeKey(name) {
  let s = String(name || "").toLowerCase()
  s = s.replace(/בע"מ|בעמ/g, " ").replace(/\.(com|co\.il|net)\b/g, " ").replace(/\b(inc|ltd|llc|corp|co)\b\.?/g, " ")
  s = s.replace(/[^a-z0-9\u0590-\u05ff]/g, "")
  return ALIASES[s] || s
}

export const CYCLES = [["weekly", "שבועי"], ["monthly", "חודשי"], ["quarterly", "רבעוני"], ["semiannual", "חצי שנתי"], ["yearly", "שנתי"]]
export const CYCLE_LABEL = Object.fromEntries(CYCLES)

const PER_MONTH = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12 }
export const CYCLE_DAYS = { weekly: 7, monthly: 30, quarterly: 91, semiannual: 182, yearly: 365 }

export const monthlyCost = (amount, cycle) => (amount || 0) * (PER_MONTH[cycle] ?? 1)

// Active subscriptions only; one total per currency, no conversion.
export function totals(subs) {
  const monthly = {}
  for (const s of subs) {
    if (s.status !== "active") continue
    monthly[s.currency || "ILS"] = (monthly[s.currency || "ILS"] || 0) + monthlyCost(s.amount, s.cycle)
  }
  return { monthly, yearly: Object.fromEntries(Object.entries(monthly).map(([c, n]) => [c, n * 12])) }
}

const day = (s) => (s || "").slice(0, 10)

// [{ ids, reason: "duplicate" | "similar" | "unused" }]
export function flags(subs, today) {
  const active = subs.filter((s) => s.status === "active")
  const out = []
  const byKey = {}
  for (const s of active) (byKey[s.service_key || normalizeKey(s.service)] ||= []).push(s)
  for (const group of Object.values(byKey)) if (group.length > 1) out.push({ ids: group.map((s) => s.id), reason: "duplicate" })
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]
      const b = active[j]
      if ((a.service_key || normalizeKey(a.service)) === (b.service_key || normalizeKey(b.service))) continue
      if (a.cycle !== b.cycle || !a.payment_hint || a.payment_hint !== b.payment_hint) continue
      const hi = Math.max(a.amount, b.amount)
      if (hi > 0 && Math.abs(a.amount - b.amount) / hi <= 0.03) out.push({ ids: [a.id, b.id], reason: "similar" })
    }
  }
  for (const s of active) {
    const ref = day(s.last_seen) || day(s.created)
    if (ref && (Date.parse(today) - Date.parse(ref)) / 864e5 > 2 * CYCLE_DAYS[s.cycle]) out.push({ ids: [s.id], reason: "unused" })
  }
  return out
}
