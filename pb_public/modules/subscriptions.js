import { h } from "../vendor/preact.mjs"
import { useEffect, useMemo, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Icon, Avatar, toast, storeColor } from "../core/ui.js"
import { go } from "../core/router.js"
import { getMe, VISIBILITY } from "../core/me.js"
import { ItemForm } from "../components/ItemForm.js"
import { money, fmtDate, daysLeft, dateOnly, toPbDate, parseAmount, todayISO } from "../core/util.js"
import { CYCLES, CYCLE_LABEL, monthlyCost, totals, flags, normalizeKey } from "../core/subs-logic.js"

const html = htm.bind(h)
const COLLECTION = "subscriptions"
const LIST = "/m/subscriptions"
const detailPath = (id) => `/m/subscriptions/${id}`

/* ---------- Form config ---------- */

const CURRENCIES = [["ILS", "₪ שקל"], ["USD", "$ דולר"], ["EUR", "€ אירו"]]
const STATUSES = [["active", "פעיל"], ["paused", "מושהה"], ["cancelled", "מבוטל"]]
const CATEGORIES = [
  ["streaming", "סטרימינג"], ["software", "תוכנה"], ["telecom", "תקשורת"], ["insurance", "ביטוח"],
  ["fitness", "כושר"], ["news", "חדשות"], ["cloud", "ענן"], ["other", "אחר"],
]
const UNIT = { weekly: "שבוע", monthly: "חודש", quarterly: "רבעון", semiannual: "חצי שנה", yearly: "שנה" }

const FIELDS = [
  { key: "service", label: "שירות", attrs: { required: true } },
  { key: "amount", label: "סכום לחיוב", row: "money", attrs: { inputmode: "decimal", dir: "ltr" } },
  { key: "currency", label: "מטבע", type: "select", options: CURRENCIES, row: "money" },
  { key: "cycle", label: "תדירות", type: "select", options: CYCLES, row: "when" },
  { key: "next_billing", label: "חיוב הבא", row: "when", attrs: { type: "date", dir: "ltr" } },
  { key: "status", label: "סטטוס", type: "select", options: STATUSES, row: "kind" },
  { key: "category", label: "קטגוריה", type: "select", options: CATEGORIES, row: "kind" },
  { key: "payment_hint", label: "אמצעי תשלום (למשל כרטיס 1234)" },
  { key: "notes", label: "הערות", type: "textarea" },
  { key: "visibility", label: "נראות", type: "select", options: VISIBILITY, multiOnly: true },
]

const EMPTY = {
  service: "", amount: "", currency: "ILS", cycle: "monthly", next_billing: "", status: "active", category: "other",
  payment_hint: "", notes: "", last_seen: "", visibility: "shared",
}

const pick = (value, allowed, fallback) => (allowed.some(([k]) => k === value) ? value : fallback)

// Accepts a saved record or a raw AI item (which also has last_charge).
function toForm(s) {
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(dateOnly(v)) ? dateOnly(v) : "")
  return {
    ...EMPTY,
    service: s.service || "",
    amount: s.amount ?? "",
    currency: pick(s.currency, CURRENCIES, "ILS"),
    cycle: pick(s.cycle, CYCLES, "monthly"),
    next_billing: date(s.next_billing),
    status: pick(s.status, STATUSES, "active"),
    category: pick(s.category, CATEGORIES, "other"),
    payment_hint: s.payment_hint || "",
    notes: s.notes || "",
    visibility: s.visibility === "private" ? "private" : "shared",
    last_seen: date(s.last_charge) || date(s.last_seen) || todayISO(),
  }
}

function fromForm(f, ctx) {
  const out = {
    service: f.service.trim(),
    amount: parseAmount(f.amount),
    currency: f.currency,
    cycle: f.cycle,
    next_billing: toPbDate(f.next_billing),
    status: f.status,
    category: f.category,
    payment_hint: f.payment_hint.trim(),
    notes: f.notes.trim(),
    visibility: f.visibility,
  }
  if (f.last_seen) out.last_seen = toPbDate(f.last_seen)
  if (ctx?.source) out.source = ctx.source
  return out
}

const validate = (data) => (data.amount > 0 ? "" : "חסר סכום לחיוב")

/* ---------- Matching a new item to an existing subscription (statements, repeat screenshots) ---------- */

const keyOf = (s) => s.service_key || normalizeKey(s.service)

function matchOf(form, existing) {
  const key = normalizeKey(form.service)
  if (!key) return null
  const same = existing.filter((s) => keyOf(s) === key)
  const amount = parseAmount(form.amount)
  return same.find((s) => s.amount === amount) || same[0] || null
}

function updateFromMatch(match, data) {
  const patch = { amount: data.amount, currency: data.currency, cycle: data.cycle, status: "active", last_seen: data.last_seen, source: data.source }
  if (data.next_billing) patch.next_billing = data.next_billing
  if (data.payment_hint) patch.payment_hint = data.payment_hint
  return patch
}

const matchNotice = (m) => `כבר קיים "${m.service}" (${money(m.amount, m.currency)}). השמירה תעדכן אותו ולא תיצור כפל.`

/* ---------- Helpers ---------- */

const RANK = { active: 0, paused: 1, cancelled: 2 }
function byNextBilling(a, b) {
  if (RANK[a.status] !== RANK[b.status]) return RANK[a.status] - RANK[b.status]
  return (dateOnly(a.next_billing) || "9999").localeCompare(dateOnly(b.next_billing) || "9999")
}

const billingTone = (s) => {
  if (s.status !== "active") return ""
  const d = daysLeft(s.next_billing)
  return d === null ? "" : d <= 3 ? "danger" : d <= 7 ? "warn" : ""
}

function billingText(s) {
  const d = daysLeft(s.next_billing)
  if (d === null) return "ללא תאריך חיוב"
  if (d < 0) return `חיוב ב-${fmtDate(s.next_billing)}`
  if (d === 0) return "חיוב היום"
  if (d === 1) return "חיוב מחר"
  return `חיוב בעוד ${d} ימים`
}

const FILTERS = [["active", "פעילים"], ["paused", "מושהים"], ["cancelled", "מבוטלים"], ["all", "הכל"]]

const moneyList = (obj) => Object.entries(obj).map(([c, n]) => money(Math.round(n * 100) / 100, c))

/* ---------- List ---------- */

function List() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState("active")

  useEffect(() => {
    api.listItems(COLLECTION, "next_billing").then(setItems).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const all = items || []
  const t = useMemo(() => totals(all), [all])
  const found = useMemo(() => flags(all, todayISO()), [all])
  const byId = useMemo(() => Object.fromEntries(all.map((s) => [s.id, s])), [all])
  const flagged = useMemo(() => new Set(found.flatMap((f) => f.ids)), [found])
  const activeCount = all.filter((s) => s.status === "active").length

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return all
      .filter((s) => filter === "all" || s.status === filter)
      .filter((s) => !needle || [s.service, s.notes, s.payment_hint].some((x) => (x || "").toLowerCase().includes(needle)))
      .sort(byNextBilling)
  }, [all, q, filter])

  const patch = async (id, data, message) => {
    try {
      const next = await api.updateItem(COLLECTION, id, data)
      setItems((cur) => cur.map((s) => (s.id === id ? next : s)))
      toast(message)
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  const name = (id) => byId[id]?.service || ""

  return html`<main key="list">
    <div class="brand">
      <div class="brand-name"><span class="brand-logo"><${Icon} name="repeat" size=${20} /></span>מנויים</div>
      <div>
        <a class="button primary add-circle" href="#/add?type=subscription" aria-label="מנוי חדש"><${Icon} name="plus" size=${20} /></a>
        <a class="ghost icon-btn button" href="#/settings" aria-label="הגדרות"><${Icon} name="sliders" size=${20} /></a>
      </div>
    </div>

    <section class="summary">
      <div class="label">עלות חודשית</div>
      <div class="total">
        ${moneyList(t.monthly).length ? Object.entries(t.monthly).map(([c, n]) => html`<bdi dir="ltr">${money(Math.round(n), c)}</bdi>`) : html`<bdi dir="ltr">${money(0)}</bdi>`}
      </div>
      <div class="summary-chips">
        <span class="summary-chip">${activeCount} מנויים פעילים</span>
        ${Object.keys(t.yearly).length > 0 && html`<span class="summary-chip">בשנה: <bdi dir="ltr">${moneyList(Object.fromEntries(Object.entries(t.yearly).map(([c, n]) => [c, Math.round(n)]))).join(" · ")}</bdi></span>`}
      </div>
    </section>

    ${found.length > 0 && html`<section class="card flag-card">
      <h3 class="section-title">כדאי לבדוק</h3>
      ${found.map((f) => html`<div class="flag-row" key=${f.reason + f.ids.join()}>
        ${f.reason === "duplicate" && html`<span>כפל: ${f.ids.map(name).join(" + ")} פעילים יחד</span>`}
        ${f.reason === "similar" && html`<span>דומים, אולי אותו דבר: ${f.ids.map(name).join(" ו-")}</span>`}
        ${f.reason === "unused" && html`<span>${name(f.ids[0])}: עדיין בשימוש?</span>`}
        ${f.reason === "unused" && html`<span>
          <button class="small" onClick=${() => patch(f.ids[0], { last_seen: toPbDate(todayISO()) }, "נשמר")}>כן</button>
          <button class="small danger" onClick=${() => patch(f.ids[0], { status: "cancelled" }, "סומן כמבוטל")}>בטל מנוי</button>
        </span>`}
      </div>`)}
    </section>`}

    <div class="filters">
      <div class="search">
        <${Icon} name="search" size=${18} />
        <input type="search" placeholder="חיפוש שירות" value=${q} onInput=${(e) => setQ(e.target.value)} />
      </div>
      <div class="chips">
        ${FILTERS.map(([k, label]) => html`<button class=${"chip" + (filter === k ? " on" : "")} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${items === null && !error && html`<div class="list"><div class="skeleton"></div><div class="skeleton"></div></div>`}
    ${items && !shown.length && (items.length
      ? html`<p class="muted center">אין מנויים שמתאימים לסינון</p>`
      : html`<div class="empty">
          <div class="badge-icon"><${Icon} name="repeat" size=${36} /></div>
          <h3>עוד אין מנויים</h3>
          <p>העלה צילום מסך של חיוב, הדבק מייל, או העלה פירוט כרטיס אשראי, והאפליקציה תמצא את המנויים.</p>
        </div>`)}

    <ul class="list">
      ${shown.map((s) => html`<li key=${s.id}><${SubCard} s=${s} flagged=${flagged.has(s.id)} /></li>`)}
    </ul>

    <div class="add-row"><a class="button primary add-btn" href="#/add?type=subscription"><${Icon} name="plus" size=${22} />מנוי חדש</a></div>
  </main>`
}

function SubCard({ s, flagged }) {
  const tone = billingTone(s)
  return html`<a class=${"voucher " + (s.status !== "active" ? "muted" : tone)} href=${"#" + detailPath(s.id)}>
    <${Avatar} name=${s.service} />
    <strong>${s.service}</strong>
    <span class="amount"><bdi dir="ltr">${money(s.amount, s.currency)}</bdi> / ${UNIT[s.cycle]}</span>
    <div class="meta">
      ${s.status === "active"
        ? html`<span class=${"pill " + tone}><${Icon} name="clock" size=${12} />${billingText(s)}</span>`
        : html`<span class="pill used">${s.status === "paused" ? "מושהה" : "מבוטל"}</span>`}
      ${s.next_billing && html`<span>${fmtDate(s.next_billing)}</span>`}
    </div>
    <div class="meta side">${s.visibility === "private" && html`<span class="pill">🔒 פרטי</span>`}${flagged && html`<span class="pill warn">לבדוק</span>`}</div>
  </a>`
}

/* ---------- Detail ---------- */

function Detail({ id }) {
  const [s, setS] = useState(null)
  const [loadError, setLoadError] = useState("")
  const [img, setImg] = useState("")
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState("")

  useEffect(() => {
    api.getItem(COLLECTION, id).then(setS).catch((err) => setLoadError(api.errorMessage(err)))
  }, [id])
  useEffect(() => { if (s) api.fileUrl(s).then(setImg).catch(() => {}) }, [s?.image])

  if (loadError) return html`<main key="detail-err"><a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a><p class="error">${loadError}</p></main>`
  if (!s) return html`<main key="detail-load"><div class="skeleton" style="height:210px;margin-top:56px"></div></main>`

  const patch = async (data, message) => {
    try {
      setS(await api.updateItem(COLLECTION, id, data))
      toast(message)
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function saveEdit(ev) {
    ev.preventDefault()
    setError("")
    const data = fromForm(form)
    if (s.owner !== getMe()?.id) delete data.visibility // only the owner may change it
    if (!data.service) return setError("חסר שירות")
    const problem = validate(data)
    if (problem) return setError(problem)
    try {
      setS(await api.updateItem(COLLECTION, id, data))
      setEditing(false)
      toast("נשמר")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function remove() {
    if (!confirm(`למחוק את ${s.service}? אי אפשר לבטל.`)) return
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
        <${ItemForm} fields=${FIELDS} value=${form} onChange=${setForm} hide=${s.owner === getMe()?.id ? [] : ["visibility"]} />
        ${error && html`<p class="error">${error}</p>`}
        <div class="actions"><button class="primary"><${Icon} name="check" size=${18} />שמירה</button></div>
      </form>
    </main>`
  }

  const monthly = monthlyCost(s.amount, s.cycle)
  return html`<main key="detail">
    <header class="top">
      <a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a>
      <span></span>
      <button class="ghost" onClick=${() => { setForm({ ...toForm(s), last_seen: dateOnly(s.last_seen) }); setEditing(true) }}><${Icon} name="pencil" size=${16} />עריכה</button>
    </header>

    <section class="hero" style=${`--c:${storeColor(s.service)}`}>
      <div class="hero-top">
        <${Avatar} name=${s.service} size=${46} />
        <div>
          <div class="store">${s.service}</div>
          <div class="sub">${STATUSES.find(([k]) => k === s.status)?.[1]} · ${CYCLE_LABEL[s.cycle]}</div>
        </div>
      </div>
      <div class="hero-divider"></div>
      <div class="hero-bottom">
        <div class="label">לחיוב</div>
        <div class="big-amount"><bdi dir="ltr">${money(s.amount, s.currency)}</bdi></div>
        <div class="foot">
          <span>${s.cycle !== "monthly" && html`<bdi dir="ltr">${money(Math.round(monthly * 100) / 100, s.currency)}</bdi> לחודש`}</span>
          ${s.status === "active" && html`<span class=${"pill " + billingTone(s)}><${Icon} name="clock" size=${12} />${billingText(s)}${s.next_billing ? " · " + fmtDate(s.next_billing) : ""}</span>`}
        </div>
      </div>
    </section>

    ${(s.payment_hint || s.last_seen) && html`<section class="card">
      ${s.payment_hint && html`<div class="muted small">אמצעי תשלום: ${s.payment_hint}</div>`}
      ${s.last_seen && html`<div class="muted small">נראה לאחרונה: ${fmtDate(s.last_seen)}</div>`}
    </section>`}
    ${s.notes && html`<section class="card"><div class="muted small">הערות</div><p class="pre">${s.notes}</p></section>`}

    ${img && html`<section class="card">
      <div class="muted small">קובץ מקורי</div>
      ${s.image.toLowerCase().endsWith(".pdf")
        ? html`<a href=${img} target="_blank" rel="noopener">📄 פתיחת ה-PDF</a>`
        : html`<a href=${img} target="_blank" rel="noopener"><img class="preview" src=${img} alt="המקור" /></a>`}
    </section>`}

    ${error && html`<p class="error">${error}</p>`}
    <div class="actions">
      ${s.status === "active"
        ? html`<button onClick=${() => patch({ status: "paused" }, "המנוי הושהה")}>השהה</button>
               <button onClick=${() => patch({ status: "cancelled" }, "המנוי סומן כמבוטל")}>בטל מנוי</button>`
        : html`<button onClick=${() => patch({ status: "active", last_seen: toPbDate(todayISO()) }, "המנוי הופעל")}>הפעל מחדש</button>`}
      <button class="danger" onClick=${remove}><${Icon} name="trash" size=${18} />מחיקה</button>
    </div>
  </main>`
}

/* ---------- Module config ---------- */

export const subscriptions = {
  type: "subscription",
  collection: COLLECTION,
  route: "subscriptions",
  label: "מנויים",
  singular: "מנוי",
  icon: "repeat",
  extraction: { module: "subscription" },
  textInput: true,
  fields: FIELDS,
  empty: EMPTY,
  toForm,
  fromForm,
  validate,
  matchOf,
  updateFromMatch,
  matchNotice,
  matchedToast: "המנוי הקיים עודכן",
  savedToast: "המנוי נשמר",
  addTitle: "מנוי חדש",
  cameraLabel: "צילום חיוב או חשבונית",
  readingText: "מחפש מנויים…",
  issueText: {
    unreadable: "הקובץ לא קריא. אפשר לנסות שוב או למלא ידנית.",
    not_a_voucher: "לא נמצאו מנויים בקובץ. אפשר למלא ידנית.",
    partial: "רק חלק מהקובץ קריא. מלא את החסר.",
  },
  detailPath,
  listPath: LIST,
  List,
  Detail,
}
