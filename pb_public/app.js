import { h, render } from "./vendor/preact.mjs"
import { useEffect, useMemo, useRef, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./api.js"
import { Barcode, barcodeValue, hasBarcode } from "./barcode.js"
import { prepare, toBase64, readClipboardImage, isPdf } from "./upload.js"
import {
  statusOf, isOpen, STATUS_LABEL, money, fmtDate, expiryText, urgency, dateOnly, toPbDate, parseAmount, todayISO,
} from "./util.js"

const html = htm.bind(h)

function useRoute() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener("hashchange", on)
    return () => removeEventListener("hashchange", on)
  }, [])
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean)
  return parts
}

const go = (path) => { location.hash = path }

function App() {
  const [authed, setAuthed] = useState(api.pb.authStore.isValid)
  useEffect(() => {
    api.refreshAuth().then(setAuthed)
    return api.pb.authStore.onChange(() => setAuthed(api.pb.authStore.isValid))
  }, [])
  const route = useRoute()

  if (!authed) return html`<${Login} />`
  const [page, id, sub] = route
  if (page === "add") return html`<${Add} />`
  if (page === "v" && id && sub === "register") return html`<${Register} id=${id} />`
  if (page === "v" && id) return html`<${Detail} id=${id} />`
  return html`<${List} />`
}

/* ---------- Login ---------- */

function Login() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(ev) {
    ev.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api.login(email.trim(), password)
    } catch (err) {
      setError(err.status === 400 ? "אימייל או סיסמה שגויים" : api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return html`<main class="login">
    <form class="card" onSubmit=${submit}>
      <h1>השוברים שלי</h1>
      <label>אימייל
        <input type="email" dir="ltr" autocomplete="username" required value=${email} onInput=${(e) => setEmail(e.target.value)} />
      </label>
      <label>סיסמה
        <input type="password" dir="ltr" autocomplete="current-password" required value=${password}
          onInput=${(e) => setPassword(e.target.value)} />
      </label>
      ${error && html`<p class="error">${error}</p>`}
      <button class="primary" disabled=${busy}>${busy ? "מתחבר…" : "כניסה"}</button>
    </form>
  </main>`
}

/* ---------- List ---------- */

const FILTERS = [
  ["open", "פעילים"],
  ["used", "נוצלו"],
  ["expired", "פגי תוקף"],
  ["all", "הכל"],
]

function List() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState("open")
  const [store, setStore] = useState("")

  useEffect(() => {
    api.listVouchers().then(setItems).catch((err) => setError(api.errorMessage(err)))
  }, [])

  const enriched = useMemo(() => (items || []).map((v) => ({ ...v, status: statusOf(v) })), [items])
  const stores = useMemo(() => [...new Set(enriched.map((v) => v.store))].sort((a, b) => a.localeCompare(b, "he")), [enriched])

  const totals = useMemo(() => {
    const t = {}
    for (const v of enriched) if (isOpen(v.status)) t[v.currency] = (t[v.currency] || 0) + v.balance
    return Object.entries(t)
  }, [enriched])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return enriched
      .filter((v) => filter === "all" || (filter === "open" ? isOpen(v.status) : v.status === filter))
      .filter((v) => !store || v.store === store)
      .filter((v) => !needle || [v.store, v.notes, v.code].some((s) => (s || "").toLowerCase().includes(needle)))
      .sort(byExpiry)
  }, [enriched, q, filter, store])

  return html`<main>
    <header class="top">
      <div>
        <div class="muted small">יתרה פעילה</div>
        <div class="total">
          ${totals.length ? totals.map(([c, n]) => html`<bdi dir="ltr">${money(n, c)}</bdi>`) : money(0)}
        </div>
      </div>
      <button class="ghost small" onClick=${() => confirm("להתנתק?") && api.logout()}>יציאה</button>
    </header>

    <div class="filters">
      <input type="search" placeholder="חיפוש חנות, קוד או הערה" value=${q} onInput=${(e) => setQ(e.target.value)} />
      <div class="chips">
        ${FILTERS.map(([k, label]) => html`<button class=${"chip" + (filter === k ? " on" : "")} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
      ${stores.length > 1 && html`<select value=${store} onChange=${(e) => setStore(e.target.value)}>
        <option value="">כל החנויות</option>
        ${stores.map((s) => html`<option value=${s}>${s}</option>`)}
      </select>`}
    </div>

    ${error && html`<p class="error">${error}</p>`}
    ${items === null && !error && html`<p class="muted center">טוען…</p>`}
    ${items && !shown.length && html`<p class="muted center">${items.length ? "אין שוברים שמתאימים לסינון" : "עוד אין שוברים. הוסף את הראשון ↓"}</p>`}

    <ul class="list">
      ${shown.map((v) => html`<li>
        <a class=${"voucher " + urgency(v)} href=${"#/v/" + v.id}>
          <div class="row">
            <strong>${v.store}</strong>
            <bdi dir="ltr" class="amount">${money(v.balance, v.currency)}</bdi>
          </div>
          <div class="row small">
            <span>${expiryText(v.expires_at)}</span>
            <span class=${"badge " + v.status}>${STATUS_LABEL[v.status]}${v.amount && v.status === "partially_used" ? html` · מתוך <bdi dir="ltr">${money(v.amount, v.currency)}</bdi>` : ""}</span>
          </div>
        </a>
      </li>`)}
    </ul>

    <a class="fab" href="#/add" aria-label="הוספת שובר">＋</a>
  </main>`
}

const RANK = { active: 0, partially_used: 0, expired: 1, used: 2 }
function byExpiry(a, b) {
  if (RANK[a.status] !== RANK[b.status]) return RANK[a.status] - RANK[b.status]
  const da = dateOnly(a.expires_at) || "9999"
  const db = dateOnly(b.expires_at) || "9999"
  return da.localeCompare(db)
}

/* ---------- Voucher form (review + edit) ---------- */

const EMPTY = {
  store: "", amount: "", balance: "", currency: "ILS", expires_at: "", code: "", pin: "",
  barcode_type: "none", barcode_value: "", notes: "",
}

function toForm(v) {
  return {
    ...EMPTY,
    ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, v[k] ?? EMPTY[k]])),
    amount: v.amount ?? "",
    balance: v.balance ?? "",
    currency: ["ILS", "USD", "EUR"].includes(v.currency) ? v.currency : "ILS",
    barcode_type: ["qr", "code128", "ean13", "code39"].includes(v.barcode_type) ? v.barcode_type : "none",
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
  }
  if (withBalance) out.balance = parseAmount(f.balance) ?? out.amount ?? 0
  return out
}

function VoucherForm({ value, onChange, low = [], showBalance }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value })
  const cls = (k) => (low.includes(k) ? "low" : "")
  const field = (k, label, attrs = {}) => html`<label class=${cls(k)}>${label}
    <input value=${value[k]} onInput=${set(k)} ...${attrs} />
  </label>`

  return html`<div class="form">
    ${field("store", "חנות / רשת", { required: true })}
    <div class="grid2">
      ${field("amount", "ערך מקורי", { inputmode: "decimal", dir: "ltr" })}
      ${showBalance ? field("balance", "יתרה", { inputmode: "decimal", dir: "ltr" }) : html`<label class=${cls("currency")}>מטבע
        <select value=${value.currency} onChange=${set("currency")}>
          <option value="ILS">₪ שקל</option><option value="USD">$ דולר</option><option value="EUR">€ אירו</option>
        </select>
      </label>`}
    </div>
    <div class="grid2">
      ${showBalance && html`<label class=${cls("currency")}>מטבע
        <select value=${value.currency} onChange=${set("currency")}>
          <option value="ILS">₪ שקל</option><option value="USD">$ דולר</option><option value="EUR">€ אירו</option>
        </select>
      </label>`}
      ${field("expires_at", "תוקף עד", { type: "date", dir: "ltr" })}
    </div>
    ${field("code", "קוד שובר", { dir: "ltr", autocomplete: "off" })}
    ${field("pin", "PIN / קוד סודי", { dir: "ltr", autocomplete: "off" })}
    <div class="grid2">
      <label class=${cls("barcode_type")}>סוג ברקוד
        <select value=${value.barcode_type} onChange=${set("barcode_type")}>
          <option value="none">ללא</option><option value="qr">QR</option><option value="code128">Code 128</option>
          <option value="ean13">EAN-13</option><option value="code39">Code 39</option>
        </select>
      </label>
      ${field("barcode_value", "ערך ברקוד (אם שונה מהקוד)", { dir: "ltr", autocomplete: "off" })}
    </div>
    ${value.barcode_type !== "none" && html`<div class="barcode-box"><${Barcode} type=${value.barcode_type} value=${barcodeValue(value)} /></div>`}
    <label class=${cls("notes")}>הערות
      <textarea rows="3" value=${value.notes} onInput=${set("notes")}></textarea>
    </label>
  </div>`
}

/* ---------- Add: pick → extract → review → save ---------- */

function Add() {
  const [step, setStep] = useState("pick")
  const [error, setError] = useState("")
  const [prepared, setPrepared] = useState(null)
  const [preview, setPreview] = useState("")
  const [result, setResult] = useState(null)
  const [index, setIndex] = useState(0)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef()
  const cameraRef = useRef()

  useEffect(() => {
    const onPaste = (ev) => {
      const file = [...(ev.clipboardData?.files || [])][0]
      if (file && step === "pick") handleFile(file)
    }
    addEventListener("paste", onPaste)
    return () => removeEventListener("paste", onPaste)
  }, [step])

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  async function handleFile(input) {
    if (!input) return
    setError("")
    setStep("extracting")
    let p
    try {
      p = await prepare(input)
      setPrepared(p)
      setPreview(isPdf(p.file) ? "" : URL.createObjectURL(p.file))
      const res = await api.extract(p.file.type, await toBase64(p.file))
      setResult(res)
      if (!res.vouchers.length) {
        setForm(applyDecoded({ ...EMPTY }, p.decoded, true))
      } else {
        setForm(applyDecoded(toForm(res.vouchers[0]), p.decoded, res.vouchers.length === 1))
      }
      setIndex(0)
      setStep("review")
    } catch (err) {
      setError(p ? `${api.errorMessage(err)}. אפשר להזין ידנית, הקובץ יישמר.` : api.errorMessage(err))
      setStep("pick")
    }
  }

  function manualEntry() {
    setResult({ readable: false, issue: null, vouchers: [] })
    setForm(applyDecoded({ ...EMPTY }, prepared?.decoded || [], true))
    setStep("review")
  }

  async function paste() {
    try {
      handleFile(await readClipboardImage())
    } catch (err) {
      setError(err.message === "אין תמונה בלוח" ? err.message : "אין גישה ללוח. נסה Ctrl+V / הדבקה ארוכה")
    }
  }

  const ai = result?.vouchers?.[index]
  const total = Math.max(1, result?.vouchers?.length || 0)

  async function save(ev) {
    ev.preventDefault()
    const data = fromForm(form, { withBalance: true })
    if (!data.store) return setError("חסר שם חנות")
    setSaving(true)
    setError("")
    try {
      const body = { ...data, extraction: ai || null }
      if (prepared) body.image = prepared.file
      const saved = await api.createVoucher(body)
      next(saved.id)
    } catch (err) {
      setError(api.errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  function next(savedId) {
    if (index + 1 < total) {
      const i = index + 1
      setIndex(i)
      setForm(applyDecoded(toForm(result.vouchers[i]), prepared?.decoded || [], false))
      scrollTo(0, 0)
    } else if (total === 1 && savedId) {
      go("/v/" + savedId)
    } else {
      go("/")
    }
  }

  if (step === "pick" || step === "extracting") {
    return html`<main>
      <header class="top"><a class="ghost" href="#/">→ חזרה</a><h2>שובר חדש</h2><span></span></header>
      ${step === "extracting"
        ? html`<div class="card center"><div class="spinner"></div><p>קורא את השובר…</p></div>`
        : html`<div class="pick">
            <button class="primary big" onClick=${() => cameraRef.current.click()}>📷 צילום</button>
            <button class="big" onClick=${() => fileRef.current.click()}>🖼️ תמונה או PDF</button>
            <button class="big" onClick=${paste}>📋 הדבקה</button>
            <button class="ghost" onClick=${manualEntry}>הזנה ידנית</button>
          </div>`}
      ${error && html`<p class="error">${error}</p>`}
      <input ref=${cameraRef} type="file" accept="image/*" capture="environment" hidden onChange=${(e) => handleFile(e.target.files[0])} />
      <input ref=${fileRef} type="file" accept="image/*,application/pdf" hidden onChange=${(e) => handleFile(e.target.files[0])} />
    </main>`
  }

  const decoded = prepared?.decoded || []
  const mismatch = decoded.length === 1 && ai && [ai.barcode_value, ai.code].filter(Boolean).length
    && ![ai.barcode_value, ai.code].includes(decoded[0].value)

  return html`<main>
    <header class="top">
      <a class="ghost" href="#/">ביטול</a>
      <h2>${total > 1 ? `בדיקה ${index + 1} מתוך ${total}` : "בדיקה ושמירה"}</h2>
      <span></span>
    </header>

    ${preview && html`<img class="preview" src=${preview} alt="השובר שהועלה" />`}
    ${prepared && !preview && html`<p class="muted small center">📄 PDF</p>`}

    ${result && !result.readable && html`<p class="notice warn">${ISSUE_TEXT[result.issue] || "לא הצלחתי לקרוא את השובר. מלא ידנית."}</p>`}
    ${result?.readable && result.issue === "partial" && html`<p class="notice warn">חלק מהשובר לא קריא. בדוק את השדות המסומנים.</p>`}
    ${ai?.confidence === "low" && html`<p class="notice warn">ביטחון נמוך בקריאה. בדוק הכל לפני שמירה.</p>`}
    ${mismatch && html`<p class="notice danger">הברקוד שנסרק (<bdi dir="ltr">${decoded[0].value}</bdi>) שונה ממה שה-AI קרא. נבחר הערך הסרוק, בדוק.</p>`}
    ${decoded.length > 1 && html`<div class="notice">
      נמצאו כמה ברקודים, בחר את של השובר הזה:
      <div class="chips">${decoded.map((d) => html`<button class="chip" onClick=${() => setForm({ ...form, barcode_type: d.type, barcode_value: d.value, code: form.code || d.value })}>
        <bdi dir="ltr">${d.value}</bdi></button>`)}</div>
    </div>`}

    <form onSubmit=${save}>
      <${VoucherForm} value=${form} onChange=${setForm} low=${ai?.low_fields || []} showBalance />
      ${error && html`<p class="error">${error}</p>`}
      <div class="actions">
        <button class="primary" disabled=${saving}>${saving ? "שומר…" : "שמירה"}</button>
        ${total > 1 && html`<button type="button" class="ghost" onClick=${() => next()}>דלג</button>`}
      </div>
    </form>
  </main>`
}

const ISSUE_TEXT = {
  unreadable: "התמונה לא קריאה. אפשר לצלם שוב או למלא ידנית.",
  not_a_voucher: "לא נמצא שובר בקובץ. אפשר למלא ידנית.",
  partial: "רק חלק מהשובר קריא. מלא את החסר.",
}

// A machine-read barcode is exact; the AI's reading of the same digits is not.
function applyDecoded(form, decoded, single) {
  if (!single || decoded.length !== 1) return form
  const d = decoded[0]
  return { ...form, barcode_type: d.type, barcode_value: d.value, code: form.code || d.value }
}

/* ---------- Detail ---------- */

function useVoucher(id) {
  const [v, setV] = useState(null)
  const [error, setError] = useState("")
  const reload = () => api.getVoucher(id).then(setV).catch((err) => setError(api.errorMessage(err)))
  useEffect(() => { reload() }, [id])
  return [v, setV, error, reload]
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

  if (loadError) return html`<main><a href="#/">→ חזרה</a><p class="error">${loadError}</p></main>`
  if (!v) return html`<main><p class="muted center">טוען…</p></main>`

  const status = statusOf(v)

  async function saveEdit(ev) {
    ev.preventDefault()
    setError("")
    try {
      setV(await api.updateVoucher(id, fromForm(form, { withBalance: false })))
      setEditing(false)
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function toggleUsed() {
    try {
      setV(await api.updateVoucher(id, { marked_used: !v.marked_used }))
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function remove() {
    if (!confirm(`למחוק את השובר של ${v.store}? אי אפשר לבטל.`)) return
    try {
      await api.deleteVoucher(id)
      go("/")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(v.code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const onBalance = (res) => {
    setV(res.voucher)
    setDialog(null)
    loadUsage()
  }

  if (editing) {
    return html`<main>
      <header class="top"><button class="ghost" onClick=${() => setEditing(false)}>ביטול</button><h2>עריכה</h2><span></span></header>
      <form onSubmit=${saveEdit}>
        <${VoucherForm} value=${form} onChange=${setForm} />
        ${error && html`<p class="error">${error}</p>`}
        <div class="actions"><button class="primary">שמירה</button></div>
      </form>
    </main>`
  }

  return html`<main>
    <header class="top">
      <a class="ghost" href="#/">→ חזרה</a>
      <h2>${v.store}</h2>
      <button class="ghost" onClick=${() => { setForm(toForm(v)); setEditing(true) }}>עריכה</button>
    </header>

    <section class=${"card balance " + urgency(v)}>
      <div class="muted small">יתרה</div>
      <div class="big-amount"><bdi dir="ltr">${money(v.balance, v.currency)}</bdi></div>
      ${v.amount ? html`<div class="muted small">מתוך <bdi dir="ltr">${money(v.amount, v.currency)}</bdi></div>` : ""}
      <div class="row small">
        <span>${expiryText(v.expires_at)}</span>
        <span class=${"badge " + status}>${STATUS_LABEL[status]}</span>
      </div>
      <div class="actions">
        <button class="primary" disabled=${v.balance <= 0} onClick=${() => setDialog("use")}>השתמשתי ב…</button>
        <button onClick=${() => setDialog("set")}>עדכון יתרה</button>
      </div>
    </section>

    ${(v.code || hasBarcode(v)) && html`<section class="card">
      ${v.code && html`<div class="code-row">
        <bdi dir="ltr" class="code">${v.code}</bdi>
        <button class="small" onClick=${copy}>${copied ? "הועתק ✓" : "העתקה"}</button>
      </div>`}
      ${v.pin && html`<div class="muted small">PIN: <bdi dir="ltr">${v.pin}</bdi></div>`}
      ${hasBarcode(v) && html`<div class="barcode-box"><${Barcode} type=${v.barcode_type} value=${barcodeValue(v)} /></div>`}
      <a class="button primary block" href=${`#/v/${id}/register`}>מצב קופה</a>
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
      <button onClick=${toggleUsed}>${v.marked_used ? "החזר לפעיל" : "סמן כנוצל"}</button>
      <button class="danger" onClick=${remove}>מחיקה</button>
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

  if (error) return html`<main><p class="error">${error}</p></main>`
  if (!v) return html`<main class="register"></main>`

  return html`<main class="register" onClick=${() => go("/v/" + id)}>
    <div class="register-store">${v.store} · <bdi dir="ltr">${money(v.balance, v.currency)}</bdi></div>
    <div class="register-code"><${Barcode} type=${v.barcode_type} value=${barcodeValue(v)} large /></div>
    ${v.code && html`<div class="register-text"><bdi dir="ltr">${v.code}</bdi></div>`}
    ${v.pin && html`<div class="register-pin">PIN <bdi dir="ltr">${v.pin}</bdi></div>`}
    <p class="register-hint">הגבר בהירות מסך · הקש לסגירה</p>
  </main>`
}

render(html`<${App} />`, document.getElementById("app"))

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {})
