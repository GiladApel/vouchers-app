const TZ = "Asia/Jerusalem"

export const todayISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date())

// PocketBase stores dates as "YYYY-MM-DD HH:MM:SS.sssZ"; expiry is date-only, always saved as midnight UTC.
export const dateOnly = (s) => (s ? s.slice(0, 10) : "")
export const toPbDate = (iso) => (iso ? `${iso} 00:00:00.000Z` : "")

export function daysLeft(expires) {
  const d = dateOnly(expires)
  if (!d) return null
  return Math.round((Date.parse(d) - Date.parse(todayISO())) / 864e5)
}

export function statusOf(v) {
  if (v.marked_used || v.balance <= 0) return "used"
  const d = daysLeft(v.expires_at)
  if (d !== null && d < 0) return "expired"
  if (v.amount && v.balance < v.amount) return "partially_used"
  return "active"
}

export const isOpen = (status) => status === "active" || status === "partially_used"

export const STATUS_LABEL = {
  active: "פעיל",
  partially_used: "נוצל חלקית",
  used: "נוצל",
  expired: "פג תוקף",
}

export function money(n, currency) {
  const value = n || 0
  return new Intl.NumberFormat("he-IL", {
    style: "currency", currency: currency || "ILS", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2,
  }).format(value)
}

export function fmtDate(s) {
  const d = dateOnly(s)
  if (!d) return ""
  const [y, m, day] = d.split("-")
  return `${day}/${m}/${y}`
}

export function expiryText(expires) {
  const d = daysLeft(expires)
  if (d === null) return "ללא תוקף"
  if (d < 0) return `פג ב-${fmtDate(expires)}`
  if (d === 0) return "פג היום"
  if (d === 1) return "פג מחר"
  return `בעוד ${d} ימים · ${fmtDate(expires)}`
}

export function expiryShort(expires) {
  const d = daysLeft(expires)
  if (d === null) return "ללא תוקף"
  if (d < 0) return "פג תוקף"
  if (d === 0) return "פג היום"
  if (d === 1) return "פג מחר"
  return `בעוד ${d} ימים`
}

export function urgency(v) {
  const status = statusOf(v)
  if (!isOpen(status)) return "muted"
  const d = daysLeft(v.expires_at)
  if (d === null) return ""
  if (d <= 7) return "danger"
  if (d <= 30) return "warn"
  return ""
}

export const parseAmount = (s) => {
  if (s === "" || s === null || s === undefined) return null
  const n = Number(String(s).replace(",", ".").replace(/[^\d.-]/g, ""))
  return isFinite(n) ? Math.round(n * 100) / 100 : null
}
