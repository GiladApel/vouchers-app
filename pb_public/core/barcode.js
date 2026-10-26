import { h } from "../vendor/preact.mjs"
import { useEffect, useRef, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import qrcode from "../vendor/qrcode.mjs"

const html = htm.bind(h)

const JS_FORMAT = { code128: "CODE128", ean13: "EAN13", code39: "CODE39" }

// The library's default encoder is Latin-1, which corrupts Hebrew in QR payloads.
const utf8 = new TextEncoder()
qrcode.stringToBytes = (s) => Array.from(utf8.encode(s))

export const hasBarcode = (v) => Boolean(v.barcode_type && v.barcode_type !== "none" && barcodeValue(v))

export const barcodeValue = (v) => v.barcode_value || v.code || ""

export function Barcode({ type, value, large }) {
  if (!value || !type || type === "none") return null
  if (type === "qr") return html`<${QR} value=${value} />`
  return html`<${Linear} type=${type} value=${value} large=${large} />`
}

function QR({ value }) {
  let qr
  try {
    qr = qrcode(0, "M")
    qr.addData(value)
    qr.make()
  } catch (_) {
    return html`<p class="barcode-error">לא ניתן ליצור QR מהערך הזה</p>`
  }
  const n = qr.getModuleCount()
  let d = ""
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`
  return html`<svg class="qr" viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR">
    <rect x="-4" y="-4" width=${n + 8} height=${n + 8} fill="#fff" />
    <path d=${d} fill="#000" />
  </svg>`
}

function Linear({ type, value, large }) {
  const ref = useRef()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    try {
      window.JsBarcode(ref.current, value, {
        format: JS_FORMAT[type] || "CODE128",
        displayValue: false,
        margin: 12,
        width: large ? 3 : 2,
        height: large ? 160 : 80,
        background: "#fff",
        lineColor: "#000",
      })
    } catch (_) {
      setFailed(true)
    }
  }, [type, value, large])
  if (failed) return html`<p class="barcode-error">הקוד לא תקין לפורמט ${type}</p>`
  return html`<svg ref=${ref} class="linear" role="img" aria-label="ברקוד"></svg>`
}
