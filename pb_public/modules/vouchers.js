import { h } from "../vendor/preact.mjs"
import { useEffect, useMemo, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Barcode, barcodeValue, hasBarcode } from "../core/barcode.js"
import { Icon, Avatar, toast, storeColor } from "../core/ui.js"
import { go } from "../core/router.js"
import { getMe, VISIBILITY } from "../core/me.js"
import { ItemForm } from "../components/ItemForm.js"
import {
  statusOf, isOpen, STATUS_LABEL, money, fmtDate, expiryShort, urgency, daysLeft, dateOnly, toPbDate, parseAmount, todayISO,
} from "../core/util.js"

const html = htm.bind(h)
const COLLECTION = "vouchers"
const SOON_DAYS = 30
const detailPath = (id) => `/m/vouchers/${id}`

/* ---------- Form config ---------- */

const CURRENCIES = [["ILS", "₪ שקל"], ["USD", "$ דולר"], ["EUR", "€ אירו"]]
const BARCODES = [["none", "ללא"], ["qr", "QR"], ["code128", "Code 128"], ["ean13", "EAN-13"], ["code39", "Code 39"]]

const FIELDS = [
  { key: "store", label: "חנות / רשת", attrs: { required: true } },
  { key: "amount", label: "ערך מקורי", row: "money", attrs: { inputmode: "decimal", dir: "ltr" } },
  { key: "balance", label: "יתרה", row: "money", attrs: { inputmode: "decimal", dir: "ltr" } },
  { key: "currency", label: "מטבע", type: "select", options: CURRENCIES, row: "when" },
  { key: "expires_at", label: "תוקף עד", row: "when", attrs: { type: "date", dir: "ltr" } },
  { key: "code", label: "קוד שובר", attrs: { dir: "ltr", autocomplete: "off" } },
  { key: "pin", label: "PIN / קוד סודי", attrs: { dir: "ltr", autocomplete: "off" } },
  { key: "barcode_type", label: "סוג ברקוד", type: "select", options: BARCODES, row: "barcode" },
  { key: "barcode_value", label: "ערך ברקוד (אם שונה מהקוד)", row: "barcode", attrs: { dir: "ltr", autocomplete: "off" } },
  { key: "notes", label: "הערות", type: "textarea" },
  { key: "visibility", label: "נראות", type: "select", options: VISIBILITY, multiOnly: true },
]

const EMPTY = {
  store: "", amount: "", balance: "", currency: "ILS", expires_at: "", code: "", pin: "",
  barcode_type: "none", barcode_value: "", notes: "", visibility: "shared",
}

function toForm(v) {
  return {
    ...EMPTY,
    ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, v[k] ?? EMPTY[k]])),
    amount: v.amount ?? "",
    balance: v.balance ?? "",
    currency: ["ILS", "USD", "EUR"].includes(v.currency) ? v.currency : "ILS",
    barcode_type: ["qr", "code128", "ean13", "code39"].includes(v.barcode_type) ? v.barcode_type : "none",
    visibility: v.visibility === "private" ? "private" : "shared",
    expires_at: dateOnly(v.expires_at),
  }
}

function fromForm(f, { withBalance }) {
  const out = {
    store: f.store.trim(),
    amount: parseAmount(f.amount),
    currency: f.currency,
    expires_at: toPbDate(f.expires_at),
    code: f.code.trim(),
    pin: f.pin.trim(),
    barcode_type: f.barcode_type,
    barcode_value: f.barcode_value.trim(),
    notes: f.notes.trim(),
    visibility: f.visibility,
  }
  if (withBalance) out.balance = parseAmount(f.balance) ?? out.amount ?? 0
  return out
}

const formExtras = {
  barcode_value: (v) => v.barcode_type !== "none" && html`<div class="barcode-box"><${Barcode} type=${v.barcode_type} value=${barcodeValue(v)} /></div>`,
}

// A machine-read barcode is exact; the AI's reading of the same digits is not.
function applyDecoded(form, decoded, single) {
  if (!single || decoded.length !== 1) return form
  const d = decoded[0]
  return { ...form, barcode_type: d.type, barcode_value: d.value, code: form.code || d.value }
}

function ReviewNotices({ ai, decoded, form, setForm }) {
  const mismatch = decoded.length === 1 && ai && [ai.barcode_value, ai.code].filter(Boolean).length
    && ![ai.barcode_value, ai.code].includes(decoded[0].value)
  return html`
    ${mismatch && html`<p class="notice danger">הברקוד שנסרק (<bdi dir="ltr">${decoded[0].value}</bdi>) שונה ממה שה-AI קרא. נבחר הערך הסרוק, בדוק.</p>`}
    ${decoded.length > 1 && html`<div class="notice">
      נמצאו כמה ברקודים, בחר את של השובר הזה:
      <div class="chips">${decoded.map((d) => html`<button class="chip" onClick=${() => setForm({ ...form, barcode_type: d.type, barcode_value: d.value, code: form.code || d.value })}>
        <bdi dir="ltr">${d.value}</bdi></button>`)}</div>
    </div>`}`
}

/* ---------- List ---------- */

const FILTERS = [
  ["open", "פעילים"],
  ["soon", "בקרוב"],
  ["used", "נוצלו"],
  ["expired", "פגי תוקף"],
  ["all", "הכל"],
]

function isSoon(v) {
  const d = daysLeft(v.expires_at)
  return isOpen(v.status) && d !== null && d <= SOON_DAYS
}

function List() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState("open")
  const [store, setStore] = useState("")

  useEffect(() => {
    api.listItems(COLLECTION, "expires_at").then(setItems).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const enriched = useMemo(() => (items || []).map((v) => ({ ...v, status: statusOf(v) })), [items])
  const stores = useMemo(() => [...new Set(enriched.map((v) => v.store))].sort((a, b) => a.localeCompare(b, "he")), [enriched])
  const open = useMemo(() => enriched.filter((v) => isOpen(v.status)), [enriched])
  const soonCount = useMemo(() => enriched.filter(isSoon).length, [enriched])

  const totals = useMemo(() => {
    const t = {}
    for (const v of open) t[v.currency] = (t[v.currency] || 0) + v.balance
    return Object.entries(t)
  }, [open])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return enriched
      .filter((v) => filter === "all" || (filter === "open" ? isOpen(v.status) : filter === "soon" ? isSoon(v) : v.status === filter))
      .filter((v) => !store || v.store === store)
      .filter((v) => !needle || [v.store, v.notes, v.code].some((s) => (s || "").toLowerCase().includes(needle)))
      .sort(byExpiry)
  }, [enriched, q, filter, store])

  return html`<main key="list">
    <div class="brand">
      <div class="brand-name"><span class="brand-logo"><${Icon} name="ticket" size=${20} /></span>השוברים שלי</div>
      <div>
        <a class="button primary add-circle" href="#/add?type=voucher" aria-label="שובר חדש"><${Icon} name="plus" size=${20} /></a>
        <a class="ghost icon-btn button" href="#/settings" aria-label="הגדרות"><${Icon} name="sliders" size=${20} /></a>
        <button class="ghost icon-btn" aria-label="יציאה" onClick=${() => confirm("להתנתק?") && api.logout()}><${Icon} name="logout" size=${20} /></button>
      </div>
    </div>

    <section class="summary">
      <div class="label">יתרה פעילה</div>
      <div class="total">
        ${totals.length ? totals.map(([c, n]) => html`<bdi dir="ltr">${money(n, c)}</bdi>`) : html`<bdi dir="ltr">${money(0)}</bdi>`}
      </div>
      <div class="summary-chips">
        <span class="summary-chip">${open.length} שוברים פעילים</span>
        ${soonCount > 0 && html`<button class="summary-chip alert" onClick=${() => setFilter("soon")}>${soonCount} פגים בחודש הקרוב</button>`}
      </div>
    </section>

    <div class="filters">
      <div class="search">
        <${Icon} name="search" size=${18} />
        <input type="search" placeholder="חיפוש חנות, קוד או הערה" value=${q} onInput=${(e) => setQ(e.target.value)} />
      </div>
      <div class="chips">
        ${FILTERS.map(([k, label]) => html`<button class=${"chip" + (filter === k ? " on" : "")} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
      ${stores.length > 1 && html`<select value=${store} onChange=${(e) => setStore(e.target.value)}>
        <option value="">כל החנויות</option>
        ${stores.map((s) => html`<option value=${s}>${s}</option>`)}
      </select>`}
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${items === null && !error && html`<div class="list"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`}
    ${items && !shown.length && (items.length
      ? html`<p class="muted center">אין שוברים שמתאימים לסינון</p>`
      : html`<div class="empty">
          <div class="badge-icon"><${Icon} name="wallet" size=${36} /></div>
          <h3>עוד אין שוברים</h3>
          <p>צלם שובר או העלה תמונה, והאפליקציה תמלא את הפרטים בשבילך.</p>
        </div>`)}

    <ul class="list">
      ${shown.map((v) => html`<li key=${v.id}><${VoucherCard} v=${v} /></li>`)}
    </ul>

    <div class="add-row"><a class="button primary add-btn" href="#/add?type=voucher"><${Icon} name="plus" size=${22} />שובר חדש</a></div>

  </main>`
}

function VoucherCard({ v }) {
  const d = daysLeft(v.expires_at)
  const tone = isOpen(v.status) && d !== null && d <= 7 ? "danger" : isOpen(v.status) && d !== null && d <= SOON_DAYS ? "warn" : ""
  const pct = v.amount > 0 ? Math.max(0, Math.min(100, (v.balance / v.amount) * 100)) : 0
  return html`<a class=${"voucher " + urgency(v)} href=${"#" + detailPath(v.id)}>
    <${Avatar} name=${v.store} />
    <strong>${v.store}</strong>
    <bdi dir="ltr" class="amount">${money(v.balance, v.currency)}</bdi>
    <div class="meta">
      ${tone ? html`<span class=${"pill " + tone}><${Icon} name="clock" size=${12} />${expiryShort(v.expires_at)}</span>` : html`<span>${expiryShort(v.expires_at)}</span>`}
      ${v.expires_at && html`<span>${fmtDate(v.expires_at)}</span>`}
    </div>
    <div class="meta side">
      ${v.visibility === "private" && html`<span class="pill">🔒 פרטי</span>`}
      ${v.status === "partially_used" ? html`<span>מתוך <bdi dir="ltr">${money(v.amount, v.currency)}</bdi></span>` : v.status === "used" || v.status === "expired" ? html`<span class=${"pill " + v.status}>${STATUS_LABEL[v.status]}</span>` : ""}
    </div>
    ${v.status === "partially_used" && html`<div class="progress" style=${`--c:${storeColor(v.store)}`}><i style=${`width:${pct}%`}></i></div>`}
  </a>`
}

const RANK = { active: 0, partially_used: 0, expired: 1, used: 2 }
function byExpiry(a, b) {
  if (RANK[a.status] !== RANK[b.status]) return RANK[a.status] - RANK[b.status]
  const da = dateOnly(a.expires_at) || "9999"
  const db = dateOnly(b.expires_at) || "9999"
  return da.localeCompare(db)
}

/* ---------- Detail ---------- */

function useVoucher(id) {
  const [v, setV] = useState(null)
  const [error, setError] = useState("")
  useEffect(() => {
    api.getItem(COLLECTION, id).then(setV).catch((err) => setError(api.errorMessage(err)))
  }, [id])
  return [v, setV, error]
}

function Detail({ id }) {
  const [v, setV, loadError] = useVoucher(id)
  const [usage, setUsage] = useState([])
  const [img, setImg] = useState("")
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [dialog, setDialog] = useState(null)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)

  const loadUsage = () => api.listUsage(id).then(setUsage).catch(() => {})
  useEffect(() => { loadUsage() }, [id])
  useEffect(() => { if (v) api.fileUrl(v).then(setImg).catch(() => {}) }, [v?.image])

  if (loadError) return html`<main key="detail-err"><a class="ghost" href="#/m/vouchers"><${Icon} name="back" size=${18} />חזרה</a><p class="error">${loadError}</p></main>`
  if (!v) return html`<main key="detail-load"><div class="skeleton" style="height:210px;margin-top:56px"></div><div class="skeleton" style="margin-top:12px"></div></main>`

  const status = statusOf(v)
  const d = daysLeft(v.expires_at)
  const tone = isOpen(status) && d !== null && d <= 7 ? "danger" : isOpen(status) && d !== null && d <= SOON_DAYS ? "warn" : ""
  const pct = v.amount > 0 ? Math.max(0, Math.min(100, (v.balance / v.amount) * 100)) : 0

  async function saveEdit(ev) {
    ev.preventDefault()
    setError("")
    try {
      const data = fromForm(form, { withBalance: false })
      if (v.owner !== getMe()?.id) delete data.visibility // only the owner may change it
      setV(await api.updateItem(COLLECTION, id, data))
      setEditing(false)
      toast("נשמר")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function toggleUsed() {
    try {
      const next = await api.updateItem(COLLECTION, id, { marked_used: !v.marked_used })
      setV(next)
      toast(next.marked_used ? "סומן כנוצל" : "הוחזר לפעיל")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function remove() {
    if (!confirm(`למחוק את השובר של ${v.store}? אי אפשר לבטל.`)) return
    try {
      await api.deleteItem(COLLECTION, id)
      go("/m/vouchers")
      toast("השובר נמחק")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(v.code)
    setCopied(true)
    toast("הקוד הועתק")
    setTimeout(() => setCopied(false), 1500)
  }

  const onBalance = (res) => {
    setV(res.voucher)
    setDialog(null)
    loadUsage()
    toast("היתרה עודכנה")
  }

  if (editing) {
    return html`<main key="edit">
      <header class="top"><button class="ghost" onClick=${() => setEditing(false)}>ביטול</button><h2>עריכה</h2><span style="width:48px"></span></header>
      <form onSubmit=${saveEdit}>
        <${ItemForm} fields=${FIELDS} value=${form} onChange=${setForm} hide=${v.owner === getMe()?.id ? ["balance"] : ["balance", "visibility"]} extras=${formExtras} />
        ${error && html`<p class="error">${error}</p>`}
        <div class="actions"><button class="primary"><${Icon} name="check" size=${18} />שמירה</button></div>
      </form>
    </main>`
  }

  return html`<main key="detail">
    <header class="top">
      <a class="ghost" href="#/m/vouchers"><${Icon} name="back" size=${18} />חזרה</a>
      <span></span>
      <button class="ghost" onClick=${() => { setForm(toForm(v)); setEditing(true) }}><${Icon} name="pencil" size=${16} />עריכה</button>
    </header>

    <section class="hero" style=${`--c:${storeColor(v.store)}`}>
      <div class="hero-top">
        <${Avatar} name=${v.store} size=${46} />
        <div>
          <div class="store">${v.store}</div>
          <div class="sub">${STATUS_LABEL[status]}</div>
        </div>
      </div>
      <div class="hero-divider"></div>
      <div class="hero-bottom">
        <div class="label">יתרה</div>
        <div class="big-amount"><bdi dir="ltr">${money(v.balance, v.currency)}</bdi></div>
        ${v.amount > 0 && html`<div class="progress"><i style=${`width:${pct}%`}></i></div>`}
        <div class="foot">
          <span>${v.amount ? html`מתוך <bdi dir="ltr">${money(v.amount, v.currency)}</bdi>` : ""}</span>
          <span class=${"pill " + tone}><${Icon} name="clock" size=${12} />${expiryShort(v.expires_at)}${v.expires_at ? " · " + fmtDate(v.expires_at) : ""}</span>
        </div>
      </div>
    </section>

    <div class="use-actions">
      <button class="primary" disabled=${v.balance <= 0} onClick=${() => setDialog("use")}>השתמשתי ב…</button>
      <button onClick=${() => setDialog("set")}>עדכון יתרה</button>
    </div>

    ${(v.code || hasBarcode(v)) && html`<section class="card">
      ${v.code && html`<div class="code-row">
        <bdi dir="ltr" class="code">${v.code}</bdi>
        <button class="small" onClick=${copy}><${Icon} name=${copied ? "check" : "copy"} size=${16} />${copied ? "הועתק" : "העתקה"}</button>
      </div>`}
      ${v.pin && html`<div class="muted small">PIN: <bdi dir="ltr">${v.pin}</bdi></div>`}
      ${hasBarcode(v) && html`<div class="barcode-box"><${Barcode} type=${v.barcode_type} value=${barcodeValue(v)} /></div>`}
      <a class="button primary block" href=${`#${detailPath(id)}/register`}><${Icon} name="scan" size=${20} />מצב קופה</a>
    </section>`}

    ${v.notes && html`<section class="card"><div class="muted small">הערות</div><p class="pre">${v.notes}</p></section>`}

    ${img && html`<section class="card">
      <div class="muted small">קובץ מקורי</div>
      ${v.image.toLowerCase().endsWith(".pdf")
        ? html`<a href=${img} target="_blank" rel="noopener">📄 פתיחת ה-PDF</a>`
        : html`<a href=${img} target="_blank" rel="noopener"><img class="preview" src=${img} alt="השובר המקורי" /></a>`}
    </section>`}

    <section class="card">
      <div class="muted small">היסטוריית שימוש</div>
      ${usage.length ? html`<ul class="history">${usage.map((u) => html`<li>
        <span>${fmtDate(u.used_at)}</span>
        <span>${u.kind === "use" ? "שימוש" : "עדכון"} <bdi dir="ltr">${u.kind === "use" || u.amount < 0 ? "-" : "+"}${money(Math.abs(u.amount), v.currency)}</bdi></span>
        <span class="muted">→ <bdi dir="ltr">${money(u.balance_after, v.currency)}</bdi></span>
        ${u.note && html`<span class="muted small full">${u.note}</span>`}
      </li>`)}</ul>` : html`<p class="muted small">אין עדיין שימושים</p>`}
    </section>

    ${error && html`<p class="error">${error}</p>`}
    <div class="actions">
      <button onClick=${toggleUsed}><${Icon} name="check" size=${18} />${v.marked_used ? "החזר לפעיל" : "סמן כנוצל"}</button>
      <button class="danger" onClick=${remove}><${Icon} name="trash" size=${18} />מחיקה</button>
    </div>

    ${dialog && html`<${BalanceDialog} voucher=${v} mode=${dialog} onDone=${onBalance} onClose=${() => setDialog(null)} />`}
  </main>`
}

function BalanceDialog({ voucher, mode, onDone, onClose }) {
  const [amount, setAmount] = useState(mode === "set" ? String(voucher.balance) : "")
  const [note, setNote] = useState("")
  const [date, setDate] = useState(todayISO())
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const n = parseAmount(amount)

  async function submit(ev) {
    ev.preventDefault()
    if (n === null) return setError("סכום לא תקין")
    setBusy(true)
    setError("")
    try {
      const usedAt = date === todayISO() ? new Date().toISOString() : `${date}T12:00:00.000Z`
      onDone(await api.changeBalance(voucher.id, { mode, amount: n, note, used_at: usedAt }))
    } catch (err) {
      setError(api.errorMessage(err))
      setBusy(false)
    }
  }

  return html`<div class="overlay" onClick=${(e) => e.target === e.currentTarget && onClose()}>
    <form class="sheet" onSubmit=${submit}>
      <h3>${mode === "use" ? "כמה השתמשת?" : "מה היתרה עכשיו?"}</h3>
      <input class="amount-input" inputmode="decimal" dir="ltr" autofocus value=${amount} onInput=${(e) => setAmount(e.target.value)} />
      ${mode === "use" && n > 0 && n <= voucher.balance && html`<p class="muted small">יתרה אחרי: <bdi dir="ltr">${money(voucher.balance - n, voucher.currency)}</bdi></p>`}
      <label>תאריך<input type="date" dir="ltr" value=${date} max=${todayISO()} onInput=${(e) => setDate(e.target.value)} /></label>
      <label>הערה<input value=${note} onInput=${(e) => setNote(e.target.value)} placeholder="לא חובה" /></label>
      ${error && html`<p class="error">${error}</p>`}
      <div class="actions">
        <button class="primary" disabled=${busy}>${busy ? "שומר…" : "אישור"}</button>
        <button type="button" class="ghost" onClick=${onClose}>ביטול</button>
      </div>
    </form>
  </div>`
}

/* ---------- Register mode ---------- */

function Register({ id }) {
  const [v, , error] = useVoucher(id)

  useEffect(() => {
    let lock
    const acquire = () => navigator.wakeLock?.request("screen").then((l) => { lock = l }).catch(() => {})
    acquire()
    const onVisible = () => document.visibilityState === "visible" && acquire()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      lock?.release().catch(() => {})
    }
  }, [])

  if (error) return html`<main key="reg-err"><p class="error">${error}</p></main>`
  if (!v) return html`<main class="register" key="reg-load"></main>`

  return html`<main class="register" key="register" onClick=${() => go(detailPath(id))}>
    <div class="register-store">${v.store} · <bdi dir="ltr">${money(v.balance, v.currency)}</bdi></div>
    <div class="register-code"><${Barcode} type=${v.barcode_type} value=${barcodeValue(v)} large /></div>
    ${v.code && html`<div class="register-text"><bdi dir="ltr">${v.code}</bdi></div>`}
    ${v.pin && html`<div class="register-pin">PIN <bdi dir="ltr">${v.pin}</bdi></div>`}
    <p class="register-hint">הגבר בהירות מסך · הקש לסגירה</p>
  </main>`
}

/* ---------- Module config ---------- */

export const vouchers = {
  type: "voucher",
  collection: COLLECTION,
  route: "vouchers",
  label: "שוברים",
  singular: "שובר",
  icon: "ticket",
  // Points the shared review flow at the voucher prompt; `null` would mean manual entry only (e.g. documents).
  extraction: { module: "voucher" },
  fields: FIELDS,
  empty: EMPTY,
  toForm,
  fromForm: (f) => fromForm(f, { withBalance: true }),
  formExtras,
  applyDecoded,
  ReviewNotices,
  savedToast: "השובר נשמר",
  addTitle: "שובר חדש",
  cameraLabel: "צילום שובר",
  readingText: "קורא את השובר…",
  issueText: {
    unreadable: "התמונה לא קריאה. אפשר לצלם שוב או למלא ידנית.",
    not_a_voucher: "לא נמצא שובר בקובץ. אפשר למלא ידנית.",
    partial: "רק חלק מהשובר קריא. מלא את החסר.",
  },
  detailPath,
  listPath: "/m/vouchers",
  List,
  Detail,
  Register,
}
