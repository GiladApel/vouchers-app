const MAX_EDGE = 2000
const MAX_PDF_BYTES = 8 * 1024 * 1024

export const isPdf = (file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name || "")

// Returns { file: what gets uploaded and stored, decoded: barcodes read from the original image }
export async function prepare(input) {
  if (isPdf(input)) {
    if (input.size > MAX_PDF_BYTES) throw new Error("קובץ ה-PDF גדול מ-8MB")
    return { file: new File([input], input.name || "voucher.pdf", { type: "application/pdf" }), decoded: [] }
  }

  let bitmap
  try {
    bitmap = await createImageBitmap(input)
  } catch (_) {
    throw new Error("פורמט התמונה לא נתמך. נסה צילום מסך או JPEG")
  }

  const decoded = await decodeBarcodes(bitmap, input).catch(() => [])

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
  return { file: new File([blob], "voucher.jpg", { type: "image/jpeg" }), decoded }
}

export function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(",")[1])
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

export async function readClipboardImage() {
  const items = await navigator.clipboard.read()
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"))
    if (type) {
      const blob = await item.getType(type)
      return new File([blob], "pasted." + type.split("/")[1], { type })
    }
  }
  throw new Error("אין תמונה בלוח")
}

const NATIVE_FORMATS = { qr_code: "qr", code_128: "code128", ean_13: "ean13", code_39: "code39" }
const ZXING_FORMATS = { QRCode: "qr", Code128: "code128", EAN13: "ean13", Code39: "code39" }

async function decodeBarcodes(bitmap, blob) {
  if ("BarcodeDetector" in window) {
    const supported = await BarcodeDetector.getSupportedFormats()
    const formats = Object.keys(NATIVE_FORMATS).filter((f) => supported.includes(f))
    if (formats.length) {
      const found = await new BarcodeDetector({ formats }).detect(bitmap)
      return unique(found.map((b) => ({ type: NATIVE_FORMATS[b.format], value: b.rawValue })))
    }
  }
  const zx = await loadZxing()
  const found = await zx.readBarcodes(blob, {
    formats: Object.keys(ZXING_FORMATS),
    tryHarder: true,
    maxNumberOfSymbols: 4,
  })
  return unique(found.filter((r) => r.isValid).map((r) => ({ type: ZXING_FORMATS[r.format] || "code128", value: r.text })))
}

const unique = (list) => list.filter((b, i) => b.value && list.findIndex((x) => x.value === b.value) === i)

let zxingPromise
function loadZxing() {
  zxingPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script")
    s.src = "/vendor/zxing-reader.js"
    s.onload = () => {
      const zx = window.ZXingWASM
      // Default would fetch the wasm from jsDelivr; serve our vendored copy instead.
      zx.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + path) },
      })
      resolve(zx)
    }
    s.onerror = () => reject(new Error("zxing load failed"))
    document.head.append(s)
  })
  return zxingPromise
}
