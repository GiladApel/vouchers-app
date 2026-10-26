import { h } from "../vendor/preact.mjs"
import { useEffect, useRef, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { prepare, toBase64, readClipboardImage, isPdf } from "../core/upload.js"
import { Icon, toast } from "../core/ui.js"
import { go } from "../core/router.js"
import { ItemForm } from "./ItemForm.js"

const html = htm.bind(h)

const ISSUE_TEXT = {
  unreadable: "התמונה לא קריאה. אפשר לצלם שוב או למלא ידנית.",
  not_a_voucher: "לא נמצא פריט בקובץ. אפשר למלא ידנית.",
  partial: "רק חלק מהקובץ קריא. מלא את החסר.",
}

// Shared add flow: pick a file → (optional) AI extraction → review one or more items → save.
// A module with `extraction: null` skips the AI call and goes straight to the manual form with the file attached.
// `auto`: the user may pick the type up front or let the server classify the file; `modules` lists the choices.
export function ReviewFlow({ module: initial, auto = false, modules = [initial] }) {
  const [current, setCurrent] = useState(auto ? null : initial)
  const [choice, setChoice] = useState("auto")
  const module = current || modules[0]
  const [step, setStep] = useState("pick")
  const [error, setError] = useState("")
  const [prepared, setPrepared] = useState(null)
  const [preview, setPreview] = useState("")
  const [result, setResult] = useState(null)
  const [index, setIndex] = useState(0)
  const [form, setForm] = useState(module.empty)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef()
  const cameraRef = useRef()
  const applyDecoded = module.applyDecoded || ((f) => f)
  const listPath = module.listPath || "/"

  useEffect(() => {
    const onPaste = (ev) => {
      const file = [...(ev.clipboardData?.files || [])][0]
      if (file && step === "pick") handleFile(file)
    }
    addEventListener("paste", onPaste)
    return () => removeEventListener("paste", onPaste)
  }, [step])

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  // Runs the AI call for `target` ("auto" or a module type) and fills the review form from the first item.
  async function extractWith(p, target) {
    const res = await api.extract(target, p.file.type, await toBase64(p.file))
    const m = target === "auto" ? modules.find((x) => x.type === res.module) || modules[0] : modules.find((x) => x.extraction?.module === target) || module
    const items = res.items || res.vouchers || []
    setCurrent(m)
    setResult({ ...res, items })
    const decode = m.applyDecoded || ((f) => f)
    setForm(items.length ? decode(m.toForm(items[0]), p.decoded, items.length === 1) : decode({ ...m.empty }, p.decoded, true))
    setIndex(0)
    setStep("review")
  }

  async function handleFile(input) {
    if (!input) return
    setError("")
    setStep("extracting")
    let p
    try {
      p = await prepare(input)
      setPrepared(p)
      setPreview(isPdf(p.file) ? "" : URL.createObjectURL(p.file))
      const picked = auto ? (choice === "auto" ? null : modules.find((x) => x.type === choice)) : module
      if (picked && !picked.extraction) {
        setCurrent(picked)
        setResult({ readable: true, issue: null, items: [] })
        setForm({ ...picked.empty })
        setIndex(0)
        setStep("review")
        return
      }
      await extractWith(p, picked ? picked.extraction.module : "auto")
    } catch (err) {
      setError(p ? `${api.errorMessage(err)}. אפשר להזין ידנית, הקובץ יישמר.` : api.errorMessage(err))
      setStep("pick")
    }
  }

  // Wrong type picked by the classifier: re-run on the same file with the explicit module, no re-upload.
  async function switchType(type) {
    const m = modules.find((x) => x.type === type)
    if (!m || m === module) return
    setError("")
    if (!prepared || !m.extraction || !result?.module) {
      setCurrent(m)
      setResult({ readable: true, issue: null, items: [] })
      setForm({ ...m.empty })
      return
    }
    setStep("extracting")
    try {
      await extractWith(prepared, m.extraction.module)
    } catch (err) {
      setError(api.errorMessage(err))
      setStep("review")
    }
  }

  function manualEntry() {
    const m = auto && choice !== "auto" ? modules.find((x) => x.type === choice) || module : module
    setCurrent(m)
    setResult({ readable: false, issue: null, items: [] })
    setForm((m.applyDecoded || ((f) => f))({ ...m.empty }, prepared?.decoded || [], true))
    setStep("review")
  }

  async function paste() {
    try {
      handleFile(await readClipboardImage())
    } catch (err) {
      setError(err.message === "אין תמונה בלוח" ? err.message : "אין גישה ללוח. נסה Ctrl+V / הדבקה ארוכה")
    }
  }

  const ai = result?.items?.[index]
  const total = Math.max(1, result?.items?.length || 0)

  async function save(ev) {
    ev.preventDefault()
    const data = module.fromForm(form)
    const titleKey = module.fields[0].key
    if (!data[titleKey]) return setError(`חסר ${module.fields[0].label}`)
    setSaving(true)
    setError("")
    try {
      const body = { ...data }
      if (module.extraction) body.extraction = ai || null
      if (prepared) body[module.fileField || "image"] = prepared.file
      const saved = await api.createItem(module.collection, body)
      toast(module.savedToast || "נשמר")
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
      setForm(applyDecoded(module.toForm(result.items[i]), prepared?.decoded || [], false))
      scrollTo(0, 0)
    } else if (total === 1 && savedId) {
      go(module.detailPath(savedId))
    } else {
      go(listPath)
    }
  }

  if (step === "pick" || step === "extracting") {
    return html`<main key="add">
      <header class="top"><a class="ghost" href=${"#" + listPath}><${Icon} name="back" size=${18} />חזרה</a><h2>${auto && !current ? "הוספה חדשה" : module.addTitle || "שובר חדש"}</h2><span style="width:64px"></span></header>
      ${auto && step === "pick" && html`<div class="chips type-pick">
        ${[["auto", "זיהוי אוטומטי"], ...modules.map((m) => [m.type, m.singular])].map(([k, label]) => html`<button type="button" class=${"chip" + (choice === k ? " on" : "")} onClick=${() => setChoice(k)}>${label}</button>`)}
      </div>`}
      ${step === "extracting"
        ? html`<div class="card center"><div class="spinner"></div><p>${module.extraction ? module.readingText || "קורא את הקובץ…" : "מכין את הקובץ…"}</p></div>`
        : html`<div class="pick">
            <button class="primary big" onClick=${() => cameraRef.current.click()}><${Icon} name="camera" size=${34} />${module.cameraLabel || "צילום"}</button>
            <div class="pick-row">
              <button onClick=${() => fileRef.current.click()}><${Icon} name="image" size=${26} />תמונה או PDF</button>
              <button onClick=${paste}><${Icon} name="clipboard" size=${26} />הדבקה</button>
            </div>
            <button class="ghost" onClick=${manualEntry}><${Icon} name="pencil" size=${16} />הזנה ידנית</button>
            ${!auto && modules.length > 1 && html`<a class="ghost center" href="#/add">לא בטוח מה זה? זיהוי אוטומטי</a>`}
          </div>`}
      ${error && html`<p class="error">${error}</p>`}
      <input ref=${cameraRef} type="file" accept="image/*" capture="environment" hidden onChange=${(e) => handleFile(e.target.files[0])} />
      <input ref=${fileRef} type="file" accept="image/*,application/pdf" hidden onChange=${(e) => handleFile(e.target.files[0])} />
    </main>`
  }

  const decoded = prepared?.decoded || []
  const Notices = module.ReviewNotices

  return html`<main key="review">
    <header class="top">
      <a class="ghost" href=${"#" + listPath}>ביטול</a>
      <h2>${total > 1 ? `בדיקה ${index + 1} מתוך ${total}` : "בדיקה ושמירה"}</h2>
      <span style="width:48px"></span>
    </header>

    ${auto && html`<div class="chips type-pick">
      ${modules.map((m) => html`<button type="button" class=${"chip" + (m === module ? " on" : "")} onClick=${() => switchType(m.type)}>${m.singular}</button>`)}
    </div>`}
    ${auto && result?.module_confidence && result.module_confidence !== "high" && html`<p class="notice warn">לא בטוח לגבי סוג הקובץ. בדוק שהסוג שנבחר נכון.</p>`}

    ${preview && html`<img class="preview" src=${preview} alt="הקובץ שהועלה" />`}
    ${prepared && !preview && html`<p class="muted small center">📄 PDF</p>`}

    ${module.extraction && result && !result.readable && html`<p class="notice warn">${{ ...ISSUE_TEXT, ...module.issueText }[result.issue] || "לא הצלחתי לקרוא את הקובץ. מלא ידנית."}</p>`}
    ${result?.readable && result.issue === "partial" && html`<p class="notice warn">חלק מהקובץ לא קריא. בדוק את השדות המסומנים.</p>`}
    ${ai?.confidence === "low" && html`<p class="notice warn">ביטחון נמוך בקריאה. בדוק הכל לפני שמירה.</p>`}
    ${Notices && html`<${Notices} ai=${ai} decoded=${decoded} form=${form} setForm=${setForm} />`}

    <form onSubmit=${save}>
      <${ItemForm} fields=${module.fields} value=${form} onChange=${setForm} low=${ai?.low_fields || []} extras=${module.formExtras || {}} />
      ${error && html`<p class="error">${error}</p>`}
      <div class="actions">
        <button class="primary" disabled=${saving}><${Icon} name="check" size=${18} />${saving ? "שומר…" : "שמירה"}</button>
        ${total > 1 && html`<button type="button" class="ghost" onClick=${() => next()}>דלג</button>`}
      </div>
    </form>
  </main>`
}
