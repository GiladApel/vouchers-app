import { h } from "../vendor/preact.mjs"
import { useEffect, useMemo, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Icon, Avatar, toast, storeColor } from "../core/ui.js"
import { go } from "../core/router.js"
import { ItemForm } from "../components/ItemForm.js"
import { money, fmtDate, daysLeft, dateOnly, toPbDate, parseAmount } from "../core/util.js"

const html = htm.bind(h)
const COLLECTION = "warranties"
const LIST = "/m/warranties"
const SOON_DAYS = 30
const detailPath = (id) => `/m/warranties/${id}`

/* ---------- Form config ---------- */

const CURRENCIES = [["ILS", "₪ שקל"], ["USD", "$ דולר"], ["EUR", "€ אירו"]]

const FIELDS = [
  { key: "product", label: "מוצר", attrs: { required: true } },
  { key: "store", label: "חנות" },
  { key: "purchase_date", label: "תאריך קנייה", row: "buy", attrs: { type: "date", dir: "ltr" } },
  { key: "price", label: "מחיר", row: "buy", attrs: { inputmode: "decimal", dir: "ltr" } },
  { key: "warranty_end", label: "סוף אחריות", row: "ends", attrs: { type: "date", dir: "ltr" } },
  { key: "return_end", label: "סוף החזרה", row: "ends", attrs: { type: "date", dir: "ltr" } },
  { key: "currency", label: "מטבע", type: "select", options: CURRENCIES, row: "id" },
  { key: "serial", label: "מספר סידורי", row: "id", attrs: { dir: "ltr", autocomplete: "off" } },
  { key: "notes", label: "הערות", type: "textarea" },
]

const EMPTY = { product: "", store: "", purchase_date: "", price: "", warranty_end: "", return_end: "", currency: "ILS", serial: "", notes: "" }

function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  t.setUTCDate(Math.min(d, last))
  return t.toISOString().slice(0, 10)
}

const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10)

// Accepts a saved record or a raw AI item; the AI gives periods (months/days), the form needs end dates.
function toForm(w) {
  const valid = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "")
  const purchase = dateOnly(w.purchase_date)
  let warrantyEnd = valid(dateOnly(w.warranty_end)) ? dateOnly(w.warranty_end) : ""
  let returnEnd = valid(dateOnly(w.return_end)) ? dateOnly(w.return_end) : ""
  if (valid(purchase)) {
    if (!warrantyEnd && w.warranty_months > 0) warrantyEnd = addMonths(purchase, Math.round(w.warranty_months))
    if (!returnEnd && w.return_days > 0) returnEnd = addDays(purchase, Math.round(w.return_days))
  }
  return {
    ...EMPTY,
    product: w.product || "",
    store: w.store || "",
    purchase_date: valid(purchase) ? purchase : "",
    price: w.price ?? "",
    warranty_end: warrantyEnd,
    return_end: returnEnd,
    currency: ["ILS", "USD", "EUR"].includes(w.currency) ? w.currency : "ILS",
    serial: w.serial || "",
    notes: w.notes || "",
  }
}

const fromForm = (f) => ({
  product: f.product.trim(),
  store: f.store.trim(),
  purchase_date: toPbDate(f.purchase_date),
  price: parseAmount(f.price),
  currency: f.currency,
  warranty_end: toPbDate(f.warranty_end),
  return_end: toPbDate(f.return_end),
  serial: f.serial.trim(),
  notes: f.notes.trim(),
})

/* ---------- Status ---------- */

const returnOpen = (w) => !w.archived && daysLeft(w.return_end) !== null && daysLeft(w.return_end) >= 0
const warrantyOpen = (w) => !w.archived && (daysLeft(w.warranty_end) === null || daysLeft(w.warranty_end) >= 0)

function statusOf(w) {
  if (w.archived) return "archived"
  const d = daysLeft(w.warranty_end)
  if (d !== null && d < 0 && !returnOpen(w)) return "expired"
  if (d !== null && d >= 0 && d <= SOON_DAYS) return "soon"
  return "active"
}

function countdown(date, label) {
  const d = daysLeft(date)
  if (d === null) return ""
  if (d < 0) return `${label} הסתיימה`
  if (d === 0) return `${label} מסתיימת היום`
  if (d === 1) return `${label} מסתיימת מחר`
  return `${label} עוד ${d} ימים`
}

const tone = (date) => {
  const d = daysLeft(date)
  return d === null || d < 0 ? "" : d <= 7 ? "danger" : d <= SOON_DAYS ? "warn" : ""
}

const FILTERS = [["active", "פעילות"], ["soon", "בקרוב"], ["expired", "פגו"], ["archived", "ארכיון"], ["all", "הכל"]]

function nextDate(w) {
  const dates = [dateOnly(w.warranty_end), returnOpen(w) ? dateOnly(w.return_end) : ""].filter((d) => d && daysLeft(d) >= 0)
  return dates.sort()[0] || "9999"
}

function matches(w, filter) {
  const s = statusOf(w)
  if (filter === "all") return true
  if (filter === "active") return s === "active" || s === "soon"
  return s === filter
}

/* ---------- List ---------- */

function List() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState("active")

  useEffect(() => {
    api.listItems(COLLECTION, "warranty_end").then(setItems).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const all = items || []
  const active = useMemo(() => all.filter(warrantyOpen), [all])
  const returns = useMemo(() => all.filter(returnOpen), [all])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return all
      .filter((w) => matches(w, filter))
      .filter((w) => !needle || [w.product, w.store, w.serial, w.notes].some((s) => (s || "").toLowerCase().includes(needle)))
      .sort((a, b) => nextDate(a).localeCompare(nextDate(b)))
  }, [all, q, filter])

  return html`<main key="list">
    <div class="brand">
      <div class="brand-name"><span class="brand-logo"><${Icon} name="shield" size=${20} /></span>אחריות וקבלות</div>
      <a class="ghost icon-btn button" href="#/settings" aria-label="הגדרות"><${Icon} name="sliders" size=${20} /></a>
    </div>

    <section class="summary">
      <div class="label">אחריות פעילה</div>
      <div class="total"><bdi dir="ltr">${active.length}</bdi></div>
      <div class="summary-chips">
        ${returns.length > 0 && html`<span class="summary-chip alert">${returns.length} בחלון החזרה</span>`}
      </div>
    </section>

    <div class="filters">
      <div class="search">
        <${Icon} name="search" size=${18} />
        <input type="search" placeholder="חיפוש מוצר, חנות או מספר סידורי" value=${q} onInput=${(e) => setQ(e.target.value)} />
      </div>
      <div class="chips">
        ${FILTERS.map(([k, label]) => html`<button class=${"chip" + (filter === k ? " on" : "")} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${items === null && !error && html`<div class="list"><div class="skeleton"></div><div class="skeleton"></div></div>`}
    ${items && !shown.length && (items.length
      ? html`<p class="muted center">אין פריטים שמתאימים לסינון</p>`
      : html`<div class="empty">
          <div class="badge-icon"><${Icon} name="shield" size=${36} /></div>
          <h3>עוד אין קבלות</h3>
          <p>לחץ על + וצלם קבלה או תעודת אחריות. האפליקציה תזכיר לפני שהאחריות או חלון ההחזרה נסגרים.</p>
        </div>`)}

    <ul class="list">
      ${shown.map((w) => html`<li key=${w.id}><${WarrantyCard} w=${w} /></li>`)}
    </ul>

    <a class="fab" href="#/add?type=warranty"><${Icon} name="plus" size=${22} />קבלה חדשה</a>
  </main>`
}

function WarrantyCard({ w }) {
  const status = statusOf(w)
  const wt = tone(w.warranty_end)
  return html`<a class=${"voucher " + (status === "archived" || status === "expired" ? "muted" : wt)} href=${"#" + detailPath(w.id)}>
    <${Avatar} name=${w.product} />
    <strong>${w.product}</strong>
    ${w.price > 0 && html`<bdi dir="ltr" class="amount">${money(w.price, w.currency)}</bdi>`}
    <div class="meta">
      ${w.warranty_end
        ? html`<span class=${"pill " + wt}><${Icon} name="clock" size=${12} />${countdown(w.warranty_end, "אחריות")}</span>`
        : html`<span>ללא תאריך אחריות</span>`}
      ${w.store && html`<span>${w.store}</span>`}
    </div>
    <div class="meta side">
      ${returnOpen(w) && html`<span class=${"pill " + (tone(w.return_end) || "warn")}>${countdown(w.return_end, "החזרה")}</span>`}
      ${status === "archived" && html`<span class="pill used">בארכיון</span>`}
      ${status === "expired" && html`<span class="pill expired">האחריות הסתיימה</span>`}
    </div>
  </a>`
}

/* ---------- Detail ---------- */

function Detail({ id }) {
  const [w, setW] = useState(null)
  const [loadError, setLoadError] = useState("")
  const [img, setImg] = useState("")
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState("")

  useEffect(() => {
    api.getItem(COLLECTION, id).then(setW).catch((err) => setLoadError(api.errorMessage(err)))
  }, [id])
  useEffect(() => { if (w) api.fileUrl(w).then(setImg).catch(() => {}) }, [w?.image])

  if (loadError) return html`<main key="detail-err"><a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a><p class="error">${loadError}</p></main>`
  if (!w) return html`<main key="detail-load"><div class="skeleton" style="height:210px;margin-top:56px"></div></main>`

  async function saveEdit(ev) {
    ev.preventDefault()
    setError("")
    if (!form.product.trim()) return setError("חסר מוצר")
    try {
      setW(await api.updateItem(COLLECTION, id, fromForm(form)))
      setEditing(false)
      toast("נשמר")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function toggleArchive() {
    try {
      const next = await api.updateItem(COLLECTION, id, { archived: !w.archived })
      setW(next)
      toast(next.archived ? "הועבר לארכיון" : "הוחזר מהארכיון")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function remove() {
    if (!confirm(`למחוק את ${w.product}? אי אפשר לבטל.`)) return
    try {
      await api.deleteItem(COLLECTION, id)
      go(LIST)
      toast("נמחק")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  if (editing) {
    return html`<main key="edit">
      <header class="top"><button class="ghost" onClick=${() => setEditing(false)}>ביטול</button><h2>עריכה</h2><span style="width:48px"></span></header>
      <form onSubmit=${saveEdit}>
        <${ItemForm} fields=${FIELDS} value=${form} onChange=${setForm} />
        ${error && html`<p class="error">${error}</p>`}
        <div class="actions"><button class="primary"><${Icon} name="check" size=${18} />שמירה</button></div>
      </form>
    </main>`
  }

  return html`<main key="detail">
    <header class="top">
      <a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a>
      <span></span>
      <button class="ghost" onClick=${() => { setForm(toForm(w)); setEditing(true) }}><${Icon} name="pencil" size=${16} />עריכה</button>
    </header>

    <section class="hero" style=${`--c:${storeColor(w.product)}`}>
      <div class="hero-top">
        <${Avatar} name=${w.product} size=${46} />
        <div>
          <div class="store">${w.product}</div>
          <div class="sub">${[w.store, w.purchase_date && fmtDate(w.purchase_date)].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      <div class="hero-divider"></div>
      <div class="hero-bottom">
        ${w.price > 0 && html`<div class="label">מחיר</div><div class="big-amount"><bdi dir="ltr">${money(w.price, w.currency)}</bdi></div>`}
        <div class="foot">
          ${w.warranty_end ? html`<span class=${"pill " + tone(w.warranty_end)}><${Icon} name="clock" size=${12} />${countdown(w.warranty_end, "אחריות")} · ${fmtDate(w.warranty_end)}</span>` : html`<span>ללא תאריך אחריות</span>`}
          ${w.return_end && html`<span class=${"pill " + tone(w.return_end)}>${countdown(w.return_end, "החזרה")} · ${fmtDate(w.return_end)}</span>`}
        </div>
      </div>
    </section>

    ${w.serial && html`<section class="card"><div class="muted small">מספר סידורי</div><bdi dir="ltr" class="code">${w.serial}</bdi></section>`}
    ${w.notes && html`<section class="card"><div class="muted small">הערות</div><p class="pre">${w.notes}</p></section>`}

    ${img && html`<section class="card">
      <div class="muted small">קובץ מקורי</div>
      ${w.image.toLowerCase().endsWith(".pdf")
        ? html`<a href=${img} target="_blank" rel="noopener">📄 פתיחת ה-PDF</a>`
        : html`<a href=${img} target="_blank" rel="noopener"><img class="preview" src=${img} alt="הקבלה המקורית" /></a>`}
    </section>`}

    ${error && html`<p class="error">${error}</p>`}
    <div class="actions">
      <button onClick=${toggleArchive}><${Icon} name="check" size=${18} />${w.archived ? "החזר מהארכיון" : "העבר לארכיון"}</button>
      <button class="danger" onClick=${remove}><${Icon} name="trash" size=${18} />מחיקה</button>
    </div>
  </main>`
}

/* ---------- Module config ---------- */

export const warranties = {
  type: "warranty",
  collection: COLLECTION,
  route: "warranties",
  label: "אחריות",
  singular: "קבלה / אחריות",
  icon: "shield",
  extraction: { module: "warranty" },
  fields: FIELDS,
  empty: EMPTY,
  toForm,
  fromForm,
  savedToast: "נשמר",
  addTitle: "קבלה חדשה",
  cameraLabel: "צילום קבלה",
  readingText: "קורא את הקבלה…",
  issueText: {
    unreadable: "התמונה לא קריאה. אפשר לצלם שוב או למלא ידנית.",
    not_a_voucher: "לא נמצאה קנייה בקובץ. אפשר למלא ידנית.",
    partial: "רק חלק מהקבלה קריא. מלא את החסר.",
  },
  detailPath,
  listPath: LIST,
  List,
  Detail,
}
