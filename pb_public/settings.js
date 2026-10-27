import { h } from "./vendor/preact.mjs"
import { useEffect, useRef, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./core/api.js"
import { Icon, toast } from "./core/ui.js"
import { todayISO } from "./core/util.js"
import { MODULES, KIND_LABEL } from "./modules/index.js"
import { useMe } from "./core/me.js"
import { Account, Admin } from "./admin.js"

const html = htm.bind(h)

const fmtDateTime = (s) => {
  const d = new Date(s.replace(" ", "T"))
  return d.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

export function Settings() {
  return html`<main key="settings">
    <header class="top"><a class="ghost" href="#/"><${Icon} name="back" size=${18} />חזרה</a><h2>הגדרות</h2><span style="width:64px"></span></header>
    <${Account} />
    <${AlertRules} />
    <${Quota} />
    <${Backup} />
    <${Admin} />
  </main>`
}

function AlertRules() {
  const [rules, setRules] = useState(null)
  const [error, setError] = useState("")
  const kinds = MODULES.flatMap((m) => m.alertKinds || [])

  useEffect(() => {
    api.listAlertRules()
      .then((all) => setRules(all.filter((r) => kinds.includes(r.kind)).map((r) => ({ ...r, text: (r.thresholds || []).join(", ") }))))
      .catch((err) => setError(api.errorMessage(err)))
  }, [])

  async function save(rule) {
    const thresholds = rule.text.split(/[,\s]+/).filter(Boolean).map(Number)
    if (!thresholds.length || thresholds.some((t) => !Number.isInteger(t) || t < 0 || t > 365)) {
      return setError("ימים חייבים להיות מספרים שלמים בין 0 ל-365, מופרדים בפסיקים")
    }
    setError("")
    try {
      await api.updateAlertRule(rule.id, { thresholds: [...new Set(thresholds)].sort((a, b) => b - a), enabled: rule.enabled })
      toast("ההתראות עודכנו")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  const update = (id, patch) => setRules((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  return html`<section class="card">
    <h3 class="section-title">התראות במייל</h3>
    <p class="muted small">כמה ימים לפני כל מועד לשלוח תזכורת (למשל 14, 7, 1).</p>
    ${rules === null && !error && html`<div class="skeleton" style="height:56px"></div>`}
    ${(rules || []).map((r) => html`<div class="rule-row">
      <label>${KIND_LABEL[r.kind] || r.kind}
        <input dir="ltr" inputmode="numeric" value=${r.text} onInput=${(e) => update(r.id, { text: e.target.value })} />
      </label>
      <label class="check"><input type="checkbox" checked=${r.enabled} onChange=${(e) => update(r.id, { enabled: e.target.checked })} />פעיל</label>
      <button class="small" onClick=${() => save(r)}>שמירה</button>
    </div>`)}
    ${error && html`<p class="error">${error}</p>`}
  </section>`
}

function Quota() {
  const me = useMe()
  const [q, setQ] = useState(null)
  const [error, setError] = useState("")
  useEffect(() => { api.getQuota().then(setQ).catch((err) => setError(api.errorMessage(err))) }, [])

  async function enable() {
    if (!confirm("להפעיל מצב העלאה מרובה ל-24 שעות? המכסה היומית תעלה ל-300 חילוצים.")) return
    try {
      setQ(await api.enableBulkMode())
      toast("מצב העלאה מרובה פעיל ל-24 שעות")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  return html`<section class="card">
    <h3 class="section-title">מכסת קריאה אוטומטית (AI)</h3>
    ${q && html`<p>היום: <b>${q.used}</b> מתוך <b>${q.cap}</b></p>`}
    ${q?.until
      ? html`<p class="notice">מצב העלאה מרובה פעיל עד ${fmtDateTime(q.until)}. הוא יכבה לבד.</p>`
      : me?.is_admin && html`<button onClick=${enable}>הפעלת מצב העלאה מרובה ל-24 שעות</button>`}
    ${error && html`<p class="error">${error}</p>`}
  </section>`
}

function Backup() {
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const fileRef = useRef()

  async function doExport() {
    setError("")
    try {
      const data = await api.exportData()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = `vouchers-export-${todayISO()}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      toast("הקובץ ירד")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function pick(file) {
    if (!file) return
    setError("")
    setPending(null)
    try {
      const data = JSON.parse(await file.text())
      const summary = await api.importData(data, true)
      setPending({ data, summary })
    } catch (err) {
      const s = err?.response
      setError(s?.errors?.length ? `הקובץ לא תקין: ${s.errors.slice(0, 3).join(" · ")}` : err instanceof SyntaxError ? "זה לא קובץ JSON תקין" : api.errorMessage(err))
    }
  }

  async function confirmImport() {
    setBusy(true)
    try {
      const s = await api.importData(pending.data, false)
      toast(`יובאו ${s.created.vouchers} שוברים`)
      setPending(null)
    } catch (err) {
      setError(api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return html`<section class="card">
    <h3 class="section-title">גיבוי ידני</h3>
    <p class="muted small">קובץ JSON עם כל הנתונים, בלי תמונות. גיבוי מלא עם תמונות נשמר אוטומטית בדרייב כל שבוע.</p>
    <div class="actions">
      <button onClick=${doExport}><${Icon} name="download" size=${18} />ייצוא</button>
      <button onClick=${() => fileRef.current.click()}><${Icon} name="upload" size=${18} />ייבוא</button>
    </div>
    <input ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${(e) => { pick(e.target.files[0]); e.target.value = "" }} />
    ${pending && html`<div class="notice">
      ייווצרו ${pending.summary.created.vouchers} שוברים ו-${pending.summary.created.voucher_usage} רשומות שימוש.
      ${pending.summary.skipped_existing.vouchers > 0 ? ` ${pending.summary.skipped_existing.vouchers} שוברים כבר קיימים וידולגו.` : ""}
      <div class="actions"><button class="primary" disabled=${busy} onClick=${confirmImport}>ייבוא</button><button class="ghost" onClick=${() => setPending(null)}>ביטול</button></div>
    </div>`}
    ${error && html`<p class="error">${error}</p>`}
  </section>`
}
