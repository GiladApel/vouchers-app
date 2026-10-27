// Data for the home screen: what needs attention, totals, subscription flags. Pure reads; snooze/dismiss are the only writes.
// HOME_TYPES leaves out "warranty": the warranties tab was dropped, so those items must not show up without a screen.

const HOME_TYPES = ["voucher", "subscription", "document"]
const WEIGHT = { return_window: 3, voucher_expiry: 2, subscription_billing: 2, document_expiry: 1.5, warranty_end: 1 }
const OVERDUE_GRACE_DAYS = 7 // how long a passed document expiry stays on the screen

const dayStr = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10)
const round2 = (n) => Math.round(n * 100) / 100

// deps: { scope, subs }; `user` is the session user record. scope() limits everything to the user's household.
function build(app, deps, user, today, days) {
  const { subs } = deps
  const sc = deps.scope(user)
  const params = { ...sc.params, from: dayStr(today, -OVERDUE_GRACE_DAYS) + " 00:00:00.000Z", to: dayStr(today, days) + " 23:59:59.999Z" }

  const attention = []
  for (const d of app.findRecordsByFilter("deadlines", "status = 'open' && due_date >= {:from} && due_date <= {:to}" + sc.filter, "due_date", 1000, 0, params)) {
    const type = d.getString("item_type")
    if (!HOME_TYPES.includes(type)) continue
    const due = d.getString("due_date").slice(0, 10)
    if (d.getString("snoozed_until").slice(0, 10) > today) continue
    if (d.getString("dismissed_due").slice(0, 10) === due) continue
    const daysLeft = Math.round((Date.parse(due) - Date.parse(today)) / 864e5)
    // Only a passed document expiry is still actionable; an expired voucher can't be saved and subscription dates roll forward.
    if (daysLeft < 0 && d.getString("kind") !== "document_expiry") continue
    attention.push({
      deadline_id: d.id,
      item_type: type,
      item_id: d.getString("item_id"),
      kind: d.getString("kind"),
      title: d.getString("title"),
      due_date: due,
      days_left: daysLeft,
      amount: d.getFloat("amount"),
      currency: d.getString("currency"),
      score: round2((WEIGHT[d.getString("kind")] || 1) / (Math.max(daysLeft, 0) + 1)),
    })
  }
  // Overdue-but-open first (most overdue at the top), then by urgency.
  attention.sort((a, b) => (a.days_left < 0) !== (b.days_left < 0) ? (a.days_left < 0 ? -1 : 1) : a.days_left < 0 ? a.days_left - b.days_left : b.score - a.score || a.days_left - b.days_left)

  const voucherBalance = {}
  for (const v of app.findRecordsByFilter("vouchers", "marked_used = false && balance > 0 && (expires_at = '' || expires_at >= {:now})" + sc.filter, "", 10000, 0, { ...sc.params, now: today + " 00:00:00.000Z" })) {
    const c = v.getString("currency") || "ILS"
    voucherBalance[c] = round2((voucherBalance[c] || 0) + v.getFloat("balance"))
  }

  const subList = app.findRecordsByFilter("subscriptions", "id != ''" + sc.filter, "", 10000, 0, sc.params).map((r) => ({
    id: r.id, service: r.getString("service"), service_key: r.getString("service_key"), amount: r.getFloat("amount"),
    currency: r.getString("currency") || "ILS", cycle: r.getString("cycle"), status: r.getString("status"),
    payment_hint: r.getString("payment_hint"), last_seen: r.getString("last_seen").slice(0, 10), created: r.getString("created").slice(0, 10),
  }))
  const monthly = {}
  for (const s of subList) {
    if (s.status !== "active") continue
    monthly[s.currency] = (monthly[s.currency] || 0) + subs.monthlyCost(s.amount, s.cycle)
  }
  const monthlyR = Object.fromEntries(Object.entries(monthly).map(([c, n]) => [c, round2(n)]))
  const yearlyR = Object.fromEntries(Object.entries(monthly).map(([c, n]) => [c, round2(n * 12)]))
  const byId = Object.fromEntries(subList.map((s) => [s.id, s.service]))

  return {
    totals: {
      voucher_balance: voucherBalance,
      subs_monthly: monthlyR,
      subs_yearly: yearlyR,
      expiring_30d: attention.filter((a) => ["voucher_expiry", "document_expiry"].includes(a.kind) && a.days_left >= 0 && a.days_left <= 30).length,
    },
    attention,
    subscription_flags: subs.flags(subList, today).map((f) => ({ ...f, names: f.ids.map((id) => byId[id]) })),
  }
}

// Hides one deadline until `until` (YYYY-MM-DD).
function snooze(app, id, today, nDays, householdId) {
  const d = app.findRecordById("deadlines", id)
  if (d.getString("household") !== householdId) throw new Error("not in this household")
  d.set("snoozed_until", dayStr(today, nDays) + " 00:00:00.000Z")
  app.save(d)
  return d
}

// Dismisses the current due date only; a renewed (later) due date alerts and shows again.
function dismiss(app, id, householdId) {
  const d = app.findRecordById("deadlines", id)
  if (d.getString("household") !== householdId) throw new Error("not in this household")
  d.set("dismissed_due", d.getString("due_date"))
  app.save(d)
  return d
}

module.exports = { HOME_TYPES, build, snooze, dismiss }
