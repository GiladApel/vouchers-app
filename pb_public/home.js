import { h } from "./vendor/preact.mjs"
import { useEffect, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./core/api.js"
import { Icon, toast } from "./core/ui.js"
import { money } from "./core/util.js"
import { byType } from "./modules/index.js"

const html = htm.bind(h)

const WHAT = { voucher_expiry: "השובר פג", subscription_billing: "חיוב מנוי", document_expiry: "המסמך פג תוקף", warranty_end: "האחריות נגמרת", return_window: "חלון ההחזרה נסגר" }

function countdown(d) {
  if (d < 0) return `עבר לפני ${-d} ימים`
  if (d === 0) return "היום"
  if (d === 1) return "מחר"
  return `בעוד ${d} ימים`
}

const GROUPS = [
  ["היום ומה שעבר", (a) => a.days_left <= 0],
  ["השבוע", (a) => a.days_left >= 1 && a.days_left <= 7],
  ["החודש", (a) => a.days_left >= 8 && a.days_left <= 30],
  ["בהמשך", (a) => a.days_left > 30],
]

const moneyList = (obj) => Object.entries(obj || {}).map(([c, n]) => money(Math.round(n), c))

export function Home() {
  const [data, setData] = useState(null)
  const [error, setError] = useState("")
  const [open, setOpen] = useState("")

  useEffect(() => {
    api.getHome().then(setData).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const remove = (id) => setData((cur) => ({ ...cur, attention: cur.attention.filter((a) => a.deadline_id !== id) }))

  async function snooze(item, days) {
    try {
      await api.snoozeDeadline(item.deadline_id, days)
      remove(item.deadline_id)
      toast(days === 1 ? "נדחה ליום אחד" : `נדחה ל-${days} ימים`)
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function dismiss(item) {
    try {
      await api.dismissDeadline(item.deadline_id)
      remove(item.deadline_id)
      toast("הוסר")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  const t = data?.totals
  return html`<main key="home">
    <div class="brand">
      <div class="brand-name"><span class="brand-logo"><${Icon} name="home" size=${20} /></span>הבית שלי</div>
      <div>
        <a class="ghost icon-btn button" href="#/guide" aria-label="מדריך"><${Icon} name="help" size=${20} /></a>
        <a class="ghost icon-btn button" href="#/settings" aria-label="הגדרות"><${Icon} name="sliders" size=${20} /></a>
        <button class="ghost icon-btn" aria-label="יציאה" onClick=${() => confirm("להתנתק?") && api.logout()}><${Icon} name="logout" size=${20} /></button>
      </div>
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${!data && !error && html`<div class="list"><div class="skeleton"></div><div class="skeleton"></div></div>`}

    ${data && html`
      <section class="stats">
        <a class="stat" href="#/m/vouchers">
          <div class="label">יתרת שוברים</div>
          <div class="value">${moneyList(t.voucher_balance).length ? moneyList(t.voucher_balance).map((m) => html`<bdi dir="ltr">${m}</bdi>`) : html`<bdi dir="ltr">${money(0)}</bdi>`}</div>
        </a>
        <a class="stat" href="#/m/subscriptions">
          <div class="label">מנויים בחודש</div>
          <div class="value">${moneyList(t.subs_monthly).length ? moneyList(t.subs_monthly).map((m) => html`<bdi dir="ltr">${m}</bdi>`) : html`<bdi dir="ltr">${money(0)}</bdi>`}</div>
          ${moneyList(t.subs_yearly).length > 0 && html`<div class="muted small">בשנה: <bdi dir="ltr">${moneyList(t.subs_yearly).join(" · ")}</bdi></div>`}
        </a>
        <div class=${"stat" + (t.expiring_30d ? " alert" : "")}>
          <div class="label">פגים ב-30 ימים</div>
          <div class="value"><bdi dir="ltr">${t.expiring_30d}</bdi></div>
        </div>
      </section>

      ${data.subscription_flags.length > 0 && html`<section class="card flag-card">
        <h3 class="section-title">מנויים: כדאי לבדוק</h3>
        ${data.subscription_flags.map((f) => html`<a class="flag-row" key=${f.reason + f.ids.join()} href="#/m/subscriptions">
          ${f.reason === "duplicate" && html`<span>כפל: ${f.names.join(" + ")}</span>`}
          ${f.reason === "similar" && html`<span>דומים, אולי אותו דבר: ${f.names.join(" ו-")}</span>`}
          ${f.reason === "unused" && html`<span>${f.names[0]}: עדיין בשימוש?</span>`}
        </a>`)}
      </section>`}

      <h2 class="section-title">דורש תשומת לב</h2>
      ${!data.attention.length && html`<div class="empty">
        <div class="badge-icon"><${Icon} name="check" size=${36} /></div>
        <h3>הכל בשליטה</h3>
        <p>אין שום דבר שפג או מתחדש בחודשיים הקרובים.</p>
      </div>`}

      ${GROUPS.map(([label, test]) => {
        const rows = data.attention.filter(test)
        return rows.length > 0 && html`<section key=${label}>
          <div class="group-title">${label}</div>
          <ul class="list">
            ${rows.map((a) => {
              const m = byType(a.item_type)
              const tone = a.days_left <= 1 ? "danger" : a.days_left <= 7 ? "warn" : ""
              return html`<li key=${a.deadline_id}>
                <div class=${"voucher attention " + tone}>
                  <a class="attention-main" href=${"#" + (m ? m.detailPath(a.item_id) : "/")}>
                    <span class="attention-icon"><${Icon} name=${m?.icon || "clock"} size=${20} /></span>
                    <span class="attention-text"><strong>${a.title}</strong><span class="muted small">${WHAT[a.kind] || ""}</span></span>
                    ${a.amount > 0 && html`<bdi dir="ltr" class="amount">${money(a.amount, a.currency)}</bdi>`}
                    <span class=${"pill " + tone}>${countdown(a.days_left)}</span>
                  </a>
                  <button class="ghost small attention-menu" aria-label="אפשרויות" onClick=${() => setOpen(open === a.deadline_id ? "" : a.deadline_id)}>⋯</button>
                  ${open === a.deadline_id && html`<div class="attention-actions">
                    <button class="small" onClick=${() => snooze(a, 1)}>דחה ליום</button>
                    <button class="small" onClick=${() => snooze(a, 7)}>דחה לשבוע</button>
                    <button class="small" onClick=${() => snooze(a, 30)}>דחה לחודש</button>
                    <button class="small" onClick=${() => dismiss(a)}>התעלם</button>
                  </div>`}
                </div>
              </li>`
            })}
          </ul>
        </section>`
      })}
    `}
  </main>`
}
