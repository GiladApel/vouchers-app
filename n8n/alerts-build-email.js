// n8n Code node "Build email" (Run Once for Each Item). Input: one digest from GET /api/internal/alerts/due, split out
// per recipient: { user, email, items }. The server never sends an empty digest.
const { user, email } = $input.item.json
const items = ($input.item.json.items || []).slice().sort((a, b) => a.days_left - b.days_left)

const APP = "https://vouchers.giladautomation.com"
const ROUTE = { voucher: "vouchers", warranty: "warranties", subscription: "subscriptions", document: "documents" }
const WHAT = {
  voucher_expiry: "פג",
  warranty_end: "האחריות נגמרת",
  return_window: "חלון ההחזרה נסגר",
  subscription_billing: "חיוב",
  document_expiry: "פג תוקף",
}
const SECTION = { voucher: "שוברים", subscription: "מנויים", document: "מסמכים", warranty: "אחריות" }
const SYMBOL = { ILS: "₪", USD: "$", EUR: "€" }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
const money = (n, cur) => `${SYMBOL[cur] || ""}${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}${SYMBOL[cur] || !cur ? "" : " " + cur}`
const date = (iso) => iso.split("-").reverse().join("/")
const when = (d) => (d === 0 ? "היום" : d === 1 ? "מחר" : `בעוד ${d} ימים`)
const allVouchers = items.every((i) => i.item_type === "voucher")

const first = items[0]
const subject = items.length === 1
  ? `⏰ ${first.title}${first.amount ? ` (${money(first.amount, first.currency)})` : ""} ${WHAT[first.kind] || "מועד"} ${when(first.days_left)}`
  : `⏰ ${items.length} ${allVouchers ? "שוברים עומדים לפוג" : "פריטים דורשים תשומת לב"}, הקרוב ${when(first.days_left)}`

const row = (i) => {
  const color = i.days_left <= 1 ? "#b91c1c" : i.days_left <= 7 ? "#b45309" : "#0f766e"
  const link = `${APP}/#/m/${ROUTE[i.item_type] || "vouchers"}/${esc(i.item_id)}`
  return `<tr>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0"><a href="${link}" style="color:#0f172a;font-weight:600;text-decoration:none">${esc(i.title)}</a>${allVouchers ? "" : `<br><span style="color:#64748b;font-size:13px">${WHAT[i.kind] || ""}</span>`}</td>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0" dir="ltr">${i.amount ? esc(money(i.amount, i.currency)) : ""}</td>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0;color:${color};font-weight:600">${when(i.days_left)}<br><span style="font-weight:400;color:#64748b">${date(i.due_date)}</span></td>
  </tr>`
}

// One section per module (in the app's tab order), each sorted by how soon it is. Vouchers-only mail keeps the original plain look.
const sections = Object.keys(SECTION).map((type) => [type, items.filter((i) => i.item_type === type)]).filter(([, list]) => list.length)
const rows = allVouchers
  ? items.map(row).join("")
  : sections.map(([type, list]) => `<tr><td colspan="3" style="padding:14px 8px 4px;color:#0f766e;font-weight:700;font-size:14px">${SECTION[type]}</td></tr>${list.map(row).join("")}`).join("")

const html = `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
  <h2 style="margin:0 0 4px">${allVouchers ? "שוברים שעומדים לפוג" : "דורש תשומת לב"}</h2>
  <p style="margin:0 0 16px;color:#64748b">כדאי לטפל לפני שהכסף הולך לאיבוד.</p>
  <table style="width:100%;border-collapse:collapse;text-align:right">
    <tr style="color:#64748b;font-size:13px"><th style="padding:6px 8px">פריט</th><th style="padding:6px 8px">סכום</th><th style="padding:6px 8px">מועד</th></tr>
    ${rows}
  </table>
  <p style="margin-top:20px"><a href="${APP}" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">פתיחת האפליקציה</a></p>
  <p style="margin-top:20px;color:#94a3b8;font-size:12px">אפשר לכבות את המייל היומי בהגדרות › החשבון שלי.</p>
</div>`

// `ack` is posted by "Mark as sent" only after this recipient's email went out.
return { json: { email, subject, html, ack: items.map((i) => ({ deadline_id: i.deadline_id, threshold: i.threshold, user })) } }
