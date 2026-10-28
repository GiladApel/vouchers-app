import { h } from "../vendor/preact.mjs"
import { useEffect, useRef, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Icon, toast } from "../core/ui.js"
import { prepare } from "../core/upload.js"

const html = htm.bind(h)
export const MAX_FILES = 10 // matches maxSelect of documents.file (migration 1771000000)
const COLLECTION = "documents"
const isPdfName = (n) => n.toLowerCase().endsWith(".pdf")
const extOf = (n) => (n.match(/\.[a-z0-9]+$/i) || [""])[0]

const HOLD_MS = 350 // touch: hold this long before a drag starts; moving earlier is a normal scroll

// The files of one document as a 2-column grid. Tap opens a viewer, a long press drags to reorder, ⋯ renames,
// shares or deletes one file. Titles live in `file_titles`, keyed by stored file name, so they survive
// reordering.
export function DocFiles({ doc, onChange }) {
  const names = [].concat(doc.file || [])
  const titles = doc.file_titles || {}
  const [urls, setUrls] = useState({})
  const [menu, setMenu] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const gridRef = useRef()
  const addRef = useRef()
  const cameraRef = useRef()
  const blobs = useRef({})
  const current = useRef(names)
  current.current = names
  const [order, setOrderState] = useState(null) // live order while dragging; null otherwise
  const orderRef = useRef(null)
  const setOrder = (next) => { orderRef.current = next; setOrderState(next) }
  const [dragging, setDragging] = useState(null)
  const drag = useRef(null)
  const lastDrag = useRef(0)
  const shown = order || names

  useEffect(() => {
    let alive = true
    api.fileUrls(doc, "file").then((list) => {
      if (!alive) return
      setUrls(Object.fromEntries(list.map((f) => [f.name, f])))
      // Fetched up front: iOS only opens the share sheet when the file is ready at the moment of the tap.
      for (const f of list) {
        if (!blobs.current[f.name]) fetch(f.url).then((r) => r.blob()).then((b) => { blobs.current[f.name] = b }).catch(() => {})
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [names.join()])

  // Own drag instead of a library: SortableJS mis-sorts right-to-left grids. The tile under the finger takes the
  // dragged file's place live; the order is saved when the finger lifts.
  useEffect(() => {
    const grid = gridRef.current
    if (!grid || names.length < 2) return
    const point = (e) => (e.touches ? e.touches[0] : e)
    const start = () => {
      const d = drag.current
      if (!d) return
      d.active = true
      setDragging(d.name)
      navigator.vibrate?.(15)
    }
    const cancel = () => {
      clearTimeout(drag.current?.timer)
      drag.current = null
    }
    const begin = (e, touch) => {
      const tile = e.target.closest(".file-tile")
      if (!tile || e.target.closest(".tile-menu, .tile-pop") || (touch && e.touches.length > 1) || (!touch && e.button !== 0)) return
      const p = point(e)
      drag.current = { name: tile.dataset.name, x: p.clientX, y: p.clientY, touch, timer: touch ? setTimeout(start, HOLD_MS) : null }
    }
    const move = (e) => {
      const d = drag.current
      if (!d) return
      const p = point(e)
      if (!d.active) {
        if (Math.hypot(p.clientX - d.x, p.clientY - d.y) < 8) return
        if (d.touch) return cancel()
        start()
      }
      e.preventDefault()
      const over = document.elementFromPoint(p.clientX, p.clientY)?.closest(".file-tile")?.dataset.name
      if (!over || over === d.name) return
      const next = [...(orderRef.current || current.current)]
      const from = next.indexOf(d.name)
      const to = next.indexOf(over)
      next.splice(to, 0, next.splice(from, 1)[0])
      setOrder(next)
    }
    const end = () => {
      const d = drag.current
      cancel()
      if (!d?.active) return
      lastDrag.current = Date.now()
      setDragging(null)
      const final = orderRef.current
      if (final && final.join() !== current.current.join()) change({ file: final }).finally(() => setOrder(null))
      else setOrder(null)
    }
    const onTouchStart = (e) => begin(e, true)
    const onMouseDown = (e) => begin(e, false)
    grid.addEventListener("touchstart", onTouchStart, { passive: true })
    grid.addEventListener("mousedown", onMouseDown)
    document.addEventListener("touchmove", move, { passive: false })
    document.addEventListener("mousemove", move)
    for (const t of ["touchend", "touchcancel", "mouseup"]) document.addEventListener(t, end)
    return () => {
      cancel()
      grid.removeEventListener("touchstart", onTouchStart)
      grid.removeEventListener("mousedown", onMouseDown)
      document.removeEventListener("touchmove", move)
      document.removeEventListener("mousemove", move)
      for (const t of ["touchend", "touchcancel", "mouseup"]) document.removeEventListener(t, end)
    }
  }, [names.length >= 2])

  useEffect(() => {
    if (!menu) return
    const onClick = (e) => { if (!e.target.closest(".tile-pop, .tile-menu, .add-menu")) setMenu(null) }
    document.addEventListener("click", onClick)
    return () => document.removeEventListener("click", onClick)
  }, [menu])

  const label = (n, i) => titles[n] || `קובץ ${i + 1}`

  async function change(data, message) {
    setError("")
    setBusy(true)
    try {
      onChange(await api.updateItem(COLLECTION, doc.id, data))
      if (message) toast(message)
    } catch (err) {
      setError(api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function addFiles(list) {
    setMenu(null)
    const picked = [...(list || [])]
    if (!picked.length) return
    if (names.length + picked.length > MAX_FILES) return setError(`אפשר לצרף עד ${MAX_FILES} קבצים למסמך`)
    try {
      const ready = []
      for (const f of picked) ready.push((await prepare(f)).file)
      await change({ "file+": ready }, ready.length > 1 ? "הקבצים נוספו" : "הקובץ נוסף")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  function rename(n) {
    setMenu(null)
    const title = prompt("כותרת לקובץ", titles[n] || "")
    if (title === null) return
    const next = { ...titles }
    if (title.trim()) next[n] = title.trim().slice(0, 80)
    else delete next[n]
    change({ file_titles: next }, "הכותרת נשמרה")
  }

  function removeFile(n) {
    setMenu(null)
    if (names.length === 1) return setError("למסמך חייב להיות לפחות קובץ אחד. אפשר למחוק את כל המסמך.")
    if (!confirm("למחוק את הקובץ הזה מהמסמך?")) return
    const next = { ...titles }
    delete next[n]
    change({ "file-": [n], file_titles: next }, "הקובץ נמחק")
  }

  // "Passport - front.jpg": the name the other side sees in WhatsApp or mail.
  const shareName = (n) => {
    const i = names.indexOf(n)
    const suffix = titles[n] ? ` - ${titles[n]}` : names.length > 1 ? ` ${i + 1}` : ""
    return `${doc.title}${suffix}${extOf(n)}`.replace(/[\\/:*?"<>|]/g, "")
  }

  async function share(list) {
    setMenu(null)
    setError("")
    try {
      const files = []
      for (const n of list) {
        const blob = blobs.current[n] || (blobs.current[n] = await (await fetch(urls[n].url)).blob())
        files.push(new File([blob], shareName(n), { type: blob.type }))
      }
      if (navigator.canShare?.({ files })) return await navigator.share({ files, title: doc.title })
      // No share sheet (desktop): download instead.
      for (const f of files) {
        const a = document.createElement("a")
        a.href = URL.createObjectURL(f)
        a.download = f.name
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10000)
      }
    } catch (err) {
      if (err?.name === "AbortError") return
      setError(err?.name === "NotAllowedError" ? "לחץ שוב על שיתוף" : "השיתוף נכשל. נסה שוב.")
    }
  }

  const viewIndex = names.indexOf(viewing)

  return html`<section class="card doc-files">
    <div class="doc-files-head">
      <div class="muted small">${names.length > 1 ? `הקבצים (${names.length})` : "הקובץ"}</div>
      <div class="doc-files-actions">
        <button class="small" onClick=${() => share(names)}><${Icon} name="share" size=${16} />${names.length > 1 ? "שיתוף הכל" : "שיתוף"}</button>
        ${names.length < MAX_FILES && html`<span class="add-wrap">
          <button class="small add-menu" disabled=${busy} onClick=${() => setMenu(menu === "add" ? null : "add")}><${Icon} name="plus" size=${16} />הוספה</button>
          ${menu === "add" && html`<div class="menu add-pop" role="menu">
            <button role="menuitem" onClick=${() => cameraRef.current.click()}><${Icon} name="camera" size=${18} />צילום</button>
            <button role="menuitem" onClick=${() => addRef.current.click()}><${Icon} name="image" size=${18} />תמונה או PDF</button>
          </div>`}
        </span>`}
      </div>
    </div>

    <div class="file-grid" ref=${gridRef}>
      ${shown.map((n, i) => html`<div class=${`file-tile${dragging === n ? " dragging" : ""}`} key=${n} data-name=${n} onContextMenu=${(e) => e.preventDefault()}>
        <button type="button" class="tile-thumb" aria-label=${`פתיחת ${label(n, i)}`} onClick=${() => { if (Date.now() - lastDrag.current > 400) setViewing(n) }}>
          ${isPdfName(n) ? html`<span class="pdf-thumb">PDF</span>` : urls[n] && html`<img src=${urls[n].thumb} alt="" draggable="false" />`}
        </button>
        <button type="button" class="tile-menu" aria-label=${`אפשרויות: ${label(n, i)}`} onClick=${() => setMenu(menu === n ? null : n)}>⋯</button>
        <div class="tile-title">${label(n, i)}</div>
        ${menu === n && html`<div class="menu tile-pop" role="menu">
          <button role="menuitem" onClick=${() => rename(n)}><${Icon} name="pencil" size=${18} />שינוי כותרת</button>
          <button role="menuitem" onClick=${() => share([n])}><${Icon} name="share" size=${18} />שיתוף</button>
          <hr />
          <button role="menuitem" class="danger-item" onClick=${() => removeFile(n)}><${Icon} name="trash" size=${18} />מחיקת הקובץ</button>
        </div>`}
      </div>`)}
    </div>
    ${names.length > 1 && html`<p class="muted small center">לחיצה ארוכה וגרירה לשינוי הסדר</p>`}
    ${error && html`<p class="error">${error}</p>`}

    <input ref=${cameraRef} type="file" accept="image/*" capture="environment" hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = "" }} />
    <input ref=${addRef} type="file" accept="image/*,application/pdf" multiple hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = "" }} />

    ${viewing && urls[viewing] && html`<div class="overlay viewer" onClick=${() => setViewing(null)}>
      <div class="viewer-box" onClick=${(e) => e.stopPropagation()}>
        <div class="viewer-head"><b>${label(viewing, viewIndex)}</b><button class="ghost" onClick=${() => setViewing(null)}>סגירה</button></div>
        ${isPdfName(viewing)
          ? html`<a class="button primary block" href=${urls[viewing].url} target="_blank" rel="noopener">📄 פתיחת ה-PDF</a>`
          : html`<img src=${urls[viewing].url} alt=${label(viewing, viewIndex)} />`}
        <div class="actions"><button class="primary" onClick=${() => share([viewing])}><${Icon} name="share" size=${18} />שיתוף</button></div>
      </div>
    </div>`}
  </section>`
}
