// n8n Code node "Build email" (Run Once for All Items). Returns nothing when there is nothing to report, which ends the run.
const items = ($input.first().json.items || []).slice().sort((a, b) => a.days_left - b.days_left)
if (!items.length) return []

const APP = "https://vouchers.giladautomation.com"
const SYMBOL = { ILS: "₪", USD: "$", EUR: "€" }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
const money = (n, cur) => `${SYMBOL[cur] || ""}${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}${SYMBOL[cur] ? "" : " " + cur}`
const date = (iso) => iso.split("-").reverse().join("/")
const when = (d) => (d === 0 ? "היום" : d === 1 ? "מחר" : `בעוד ${d} ימים`)

const subject = items.length === 1
  ? `⏰ ${items[0].store} (${money(items[0].balance, items[0].currency)}) פג ${when(items[0].days_left)}`
  : `⏰ ${items.length} שוברים עומדים לפוג, הקרוב ${when(items[0].days_left)}`

const rows = items.map((i) => {
  const color = i.days_left <= 1 ? "#b91c1c" : i.days_left <= 7 ? "#b45309" : "#0f766e"
  return `<tr>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0"><a href="${APP}/#/v/${esc(i.id)}" style="color:#0f172a;font-weight:600;text-decoration:none">${esc(i.store)}</a></td>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0" dir="ltr">${esc(money(i.balance, i.currency))}</td>
    <td style="padding:12px 8px;border-bottom:1px solid #e2e8f0;color:${color};font-weight:600">${when(i.days_left)}<br><span style="font-weight:400;color:#64748b">${date(i.expires_at)}</span></td>
  </tr>`
}).join("")

const html = `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
  <h2 style="margin:0 0 4px">שוברים שעומדים לפוג</h2>
  <p style="margin:0 0 16px;color:#64748b">כדאי לממש לפני שהכסף הולך לאיבוד.</p>
  <table style="width:100%;border-collapse:collapse;text-align:right">
    <tr style="color:#64748b;font-size:13px"><th style="padding:6px 8px">חנות</th><th style="padding:6px 8px">יתרה</th><th style="padding:6px 8px">תוקף</th></tr>
    ${rows}
  </table>
  <p style="margin-top:20px"><a href="${APP}" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">פתיחת האפליקציה</a></p>
</div>`

return [{ json: { subject, html, items } }]
