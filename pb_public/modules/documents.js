import { h } from "../vendor/preact.mjs"
import { useEffect, useMemo, useRef, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Icon, Avatar, toast, storeColor } from "../core/ui.js"
import { HeaderMenu } from "../components/HeaderMenu.js"
import { go } from "../core/router.js"
import { getMe, VISIBILITY } from "../core/me.js"
import { ItemForm } from "../components/ItemForm.js"
import { fmtDate, daysLeft, dateOnly, toPbDate } from "../core/util.js"
import { prepare } from "../core/upload.js"

const html = htm.bind(h)
const COLLECTION = "documents"
const LIST = "/m/documents"
const SOON_DAYS = 60
const MAX_FILES = 10 // matches maxSelect of documents.file (migration 1771000000)
const detailPath = (id) => `/m/documents/${id}`

// Documents are never sent to any AI provider: this module has `extraction: null`, so the add flow is file + manual form.

const TYPES = [
  ["id", "תעודת זהות"], ["passport", "דרכון"], ["driving_license", "רישיון נהיגה"], ["vehicle_license", "רישיון רכב"],
  ["insurance", "ביטוח"], ["contract", "חוזה"], ["certificate", "תעודה"], ["medical", "רפואי"], ["tax", "מס"], ["other", "אחר"],
]
const TYPE_LABEL = Object.fromEntries(TYPES)

const FIELDS = [
  { key: "title", label: "שם המסמך", attrs: { required: true } },
  { key: "doc_type", label: "סוג", type: "select", options: TYPES, row: "meta" },
  { key: "expiry_date", label: "תוקף עד", row: "meta", attrs: { type: "date", dir: "ltr" } },
  { key: "issuer", label: "גורם מנפיק" },
  { key: "notes", label: "הערות", type: "textarea" },
  { key: "visibility", label: "נראות", type: "select", options: VISIBILITY, multiOnly: true },
]

const EMPTY = { title: "", doc_type: "other", issuer: "", expiry_date: "", notes: "", visibility: "shared" }

const toForm = (d) => ({
  ...EMPTY,
  title: d.title || "",
  doc_type: TYPE_LABEL[d.doc_type] ? d.doc_type : "other",
  issuer: d.issuer || "",
  expiry_date: dateOnly(d.expiry_date),
  notes: d.notes || "",
  visibility: d.visibility === "private" ? "private" : "shared",
})

const fromForm = (f) => ({
  title: f.title.trim(),
  doc_type: f.doc_type,
  issuer: f.issuer.trim(),
  expiry_date: toPbDate(f.expiry_date),
  notes: f.notes.trim(),
  visibility: f.visibility,
})

const fromFile = (file) => ({ title: (file?.name || "").replace(/\.[^.]+$/, "") })

/* ---------- Search and status ---------- */

// Every word typed must appear in title, issuer, notes or the type (key or Hebrew label).
export function matches(d, query) {
  const hay = [d.title, d.issuer, d.notes, d.doc_type, TYPE_LABEL[d.doc_type]].join(" ").toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}

function statusOf(d) {
  if (d.archived) return "archived"
  const left = daysLeft(d.expiry_date)
  if (left === null) return "active"
  if (left < 0) return "expired"
  return left <= SOON_DAYS ? "soon" : "active"
}

const tone = (d) => {
  if (d.archived) return ""
  const left = daysLeft(d.expiry_date)
  return left === null || left < 0 ? "" : left <= 30 ? "danger" : left <= SOON_DAYS ? "warn" : ""
}

function expiryText(d) {
  const left = daysLeft(d.expiry_date)
  if (left === null) return "ללא תוקף"
  if (left < 0) return "פג תוקף"
  if (left === 0) return "פג היום"
  if (left === 1) return "פג מחר"
  return `פג בעוד ${left} ימים`
}

const FILTERS = [["active", "פעילים"], ["soon", "בקרוב"], ["expired", "פגי תוקף"], ["archived", "ארכיון"], ["all", "הכל"]]

const RANK = { soon: 0, active: 0, expired: 1, archived: 2 }
function byExpiry(a, b) {
  const ra = RANK[statusOf(a)]
  const rb = RANK[statusOf(b)]
  if (ra !== rb) return ra - rb
  return (dateOnly(a.expiry_date) || "9999").localeCompare(dateOnly(b.expiry_date) || "9999")
}

/* ---------- List ---------- */

function List() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState("active")
  const [type, setType] = useState("")

  useEffect(() => {
    api.listItems(COLLECTION, "expiry_date").then(setItems).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const all = items || []
  const shown = useMemo(() => all
    .filter((d) => filter === "all" || (filter === "active" ? ["active", "soon"].includes(statusOf(d)) : statusOf(d) === filter))
    .filter((d) => !type || d.doc_type === type)
    .filter((d) => matches(d, q))
    .sort(byExpiry), [all, q, filter, type])
  const soon = all.filter((d) => statusOf(d) === "soon").length

  return html`<main key="list">
    <div class="brand">
      <div class="brand-name"><span class="brand-logo"><${Icon} name="folder" size=${20} /></span>מסמכים</div>
      <div>
        <a class="button primary add-circle" href="#/add?type=document" aria-label="מסמך חדש"><${Icon} name="plus" size=${20} /></a>
        <${HeaderMenu} />
      </div>
    </div>

    <section class="summary">
      <div class="label">מסמכים שמורים</div>
      <div class="total"><bdi dir="ltr">${all.filter((d) => !d.archived).length}</bdi></div>
      <div class="summary-chips">
        ${soon > 0 && html`<button class="summary-chip alert" onClick=${() => setFilter("soon")}>${soon} פגים בחודשיים הקרובים</button>`}
      </div>
    </section>

    <div class="filters">
      <div class="search">
        <${Icon} name="search" size=${18} />
        <input type="search" placeholder="חיפוש לפי שם, גורם מנפיק, הערה או סוג" value=${q} onInput=${(e) => setQ(e.target.value)} />
      </div>
      <div class="chips">
        ${FILTERS.map(([k, label]) => html`<button class=${"chip" + (filter === k ? " on" : "")} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
      <select value=${type} onChange=${(e) => setType(e.target.value)}>
        <option value="">כל הסוגים</option>
        ${TYPES.map(([k, label]) => html`<option value=${k}>${label}</option>`)}
      </select>
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${items === null && !error && html`<div class="list"><div class="skeleton"></div><div class="skeleton"></div></div>`}
    ${items && !shown.length && (items.length
      ? html`<p class="muted center">אין מסמכים שמתאימים לחיפוש</p>`
      : html`<div class="empty">
          <div class="badge-icon"><${Icon} name="folder" size=${36} /></div>
          <h3>עוד אין מסמכים</h3>
          <p>שמור כאן תעודות, רישיונות, פוליסות וחוזים. אפשר להגדיר תוקף ולקבל תזכורת לפני שהמסמך פג.</p>
        </div>`)}

    <ul class="list">
      ${shown.map((d) => html`<li key=${d.id}><${DocCard} d=${d} /></li>`)}
    </ul>

    <div class="add-row"><a class="button primary add-btn" href="#/add?type=document"><${Icon} name="plus" size=${22} />מסמך חדש</a></div>
  </main>`
}

function DocCard({ d }) {
  const status = statusOf(d)
  const t = tone(d)
  return html`<a class=${"voucher " + (status === "archived" || status === "expired" ? "muted" : t)} href=${"#" + detailPath(d.id)}>
    <${Avatar} name=${d.title} />
    <strong>${d.title}</strong>
    <span class="amount">${TYPE_LABEL[d.doc_type] || ""}</span>
    <div class="meta">
      ${d.expiry_date
        ? html`<span class=${"pill " + t}><${Icon} name="clock" size=${12} />${expiryText(d)}</span>`
        : html`<span>ללא תוקף</span>`}
      ${d.issuer && html`<span>${d.issuer}</span>`}
    </div>
    <div class="meta side">${d.visibility === "private" && html`<span class="pill">🔒 פרטי</span>`}${status === "archived" && html`<span class="pill used">בארכיון</span>`}</div>
  </a>`
}

/* ---------- Detail ---------- */

function Detail({ id }) {
  const [d, setD] = useState(null)
  const [loadError, setLoadError] = useState("")
  const [files, setFiles] = useState([])
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const addRef = useRef()
  const cameraRef = useRef()
  const names = d ? [].concat(d.file || []) : []

  useEffect(() => {
    api.getItem(COLLECTION, id).then(setD).catch((err) => setLoadError(api.errorMessage(err)))
  }, [id])
  useEffect(() => { if (d) api.fileUrls(d, "file").then(setFiles).catch(() => {}) }, [names.join()])

  if (loadError) return html`<main key="detail-err"><a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a><p class="error">${loadError}</p></main>`
  if (!d) return html`<main key="detail-load"><div class="skeleton" style="height:210px;margin-top:56px"></div></main>`

  async function saveEdit(ev) {
    ev.preventDefault()
    setError("")
    if (!form.title.trim()) return setError("חסר שם")
    try {
      const data = fromForm(form)
      if (d.owner !== getMe()?.id) delete data.visibility // only the owner may change it
      setD(await api.updateItem(COLLECTION, id, data))
      setEditing(false)
      toast("נשמר")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function toggleArchive() {
    try {
      const next = await api.updateItem(COLLECTION, id, { archived: !d.archived })
      setD(next)
      toast(next.archived ? "הועבר לארכיון" : "הוחזר מהארכיון")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function changeFiles(data, message) {
    setError("")
    setBusy(true)
    try {
      setD(await api.updateItem(COLLECTION, id, data))
      if (message) toast(message)
    } catch (err) {
      setError(api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function addFiles(list) {
    const picked = [...(list || [])]
    if (!picked.length) return
    if (names.length + picked.length > MAX_FILES) return setError(`אפשר לצרף עד ${MAX_FILES} קבצים למסמך`)
    try {
      const ready = []
      for (const f of picked) ready.push((await prepare(f)).file)
      await changeFiles({ "file+": ready }, ready.length > 1 ? "הקבצים נוספו" : "הקובץ נוסף")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  // Sending the existing names in a new order is how PocketBase reorders a multi-file field.
  function move(i, by) {
    const next = [...names]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    changeFiles({ file: next })
  }

  const removeFile = (name) => confirm("למחוק את הקובץ הזה מהמסמך?") && changeFiles({ "file-": [name] }, "הקובץ נמחק")

  async function remove() {
    if (!confirm(`למחוק את ${d.title}? ${names.length > 1 ? "כל הקבצים שלו יימחקו" : "הקובץ יימחק"} ואי אפשר לבטל.`)) return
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
        <${ItemForm} fields=${FIELDS} value=${form} onChange=${setForm} hide=${d.owner === getMe()?.id ? [] : ["visibility"]} />
        ${error && html`<p class="error">${error}</p>`}
        <div class="actions"><button class="primary"><${Icon} name="check" size=${18} />שמירה</button></div>
      </form>
    </main>`
  }

  return html`<main key="detail">
    <header class="top">
      <a class="ghost" href=${"#" + LIST}><${Icon} name="back" size=${18} />חזרה</a>
      <span></span>
      <button class="ghost" onClick=${() => { setForm(toForm(d)); setEditing(true) }}><${Icon} name="pencil" size=${16} />עריכה</button>
    </header>

    <section class="hero" style=${`--c:${storeColor(d.title)}`}>
      <div class="hero-top">
        <${Avatar} name=${d.title} size=${46} />
        <div>
          <div class="store">${d.title}</div>
          <div class="sub">${[TYPE_LABEL[d.doc_type], d.issuer].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      <div class="hero-divider"></div>
      <div class="hero-bottom">
        <div class="foot">
          <span>${d.expiry_date ? `תוקף עד ${fmtDate(d.expiry_date)}` : "ללא תוקף"}</span>
          ${d.expiry_date && html`<span class=${"pill " + tone(d)}><${Icon} name="clock" size=${12} />${expiryText(d)}</span>`}
        </div>
      </div>
    </section>

    ${d.notes && html`<section class="card"><div class="muted small">הערות</div><p class="pre">${d.notes}</p></section>`}

    ${files.length > 0 && html`<section class="card">
      <div class="muted small">${files.length > 1 ? `הקבצים (${files.length})` : "הקובץ"}</div>
      ${files.map((f, i) => html`<div class="doc-file" key=${f.name}>
        ${f.name.toLowerCase().endsWith(".pdf")
          ? html`<a class="button primary block" href=${f.url} target="_blank" rel="noopener">📄 פתיחת ה-PDF${files.length > 1 ? ` (${i + 1})` : ""}</a>`
          : html`<a href=${f.url} target="_blank" rel="noopener"><img class="preview" src=${f.url} alt=${`${d.title} ${i + 1}`} /></a>`}
        ${files.length > 1 && html`<div class="file-actions">
          <button class="ghost small" disabled=${busy || i === 0} aria-label="להזיז למעלה" onClick=${() => move(i, -1)}>↑</button>
          <button class="ghost small" disabled=${busy || i === files.length - 1} aria-label="להזיז למטה" onClick=${() => move(i, 1)}>↓</button>
          <button class="ghost small" disabled=${busy} aria-label="מחיקת הקובץ" onClick=${() => removeFile(f.name)}><${Icon} name="trash" size=${16} /></button>
        </div>`}
      </div>`)}
      ${files.length < MAX_FILES && html`<div class="actions">
        <button class="small" disabled=${busy} onClick=${() => cameraRef.current.click()}><${Icon} name="camera" size=${16} />צילום נוסף</button>
        <button class="small" disabled=${busy} onClick=${() => addRef.current.click()}><${Icon} name="plus" size=${16} />קובץ נוסף</button>
      </div>`}
      <input ref=${cameraRef} type="file" accept="image/*" capture="environment" hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = "" }} />
      <input ref=${addRef} type="file" accept="image/*,application/pdf" multiple hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = "" }} />
    </section>`}

    ${error && html`<p class="error">${error}</p>`}
    <div class="actions">
      <button onClick=${toggleArchive}><${Icon} name="check" size=${18} />${d.archived ? "החזר מהארכיון" : "העבר לארכיון"}</button>
      <button class="danger" onClick=${remove}><${Icon} name="trash" size=${18} />מחיקה</button>
    </div>
  </main>`
}

/* ---------- Module config ---------- */

export const documents = {
  type: "document",
  collection: COLLECTION,
  route: "documents",
  label: "מסמכים",
  singular: "מסמך",
  icon: "folder",
  extraction: null,
  fileField: "file",
  fileRequired: true,
  multiFile: MAX_FILES,
  fields: FIELDS,
  empty: EMPTY,
  toForm,
  fromForm,
  fromFile,
  savedToast: "המסמך נשמר",
  addTitle: "מסמך חדש",
  cameraLabel: "צילום מסמך",
  detailPath,
  listPath: LIST,
  List,
  Detail,
}
