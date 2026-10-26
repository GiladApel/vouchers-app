// Screenshots of the main screens in light and dark. Usage: node design-shots.mjs <outDir>
// Needs puppeteer-core and the local PocketBase from api.test.mjs (user me@test.local exists).
import puppeteer from "puppeteer-core"

const B = process.env.PB_URL || "http://127.0.0.1:8095"
const EDGE = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
const out = process.argv[2] || "."
const USER = { email: "me@test.local", password: "UserPassw0rd!x" }

const token = (await (await fetch(`${B}/api/collections/users/auth-with-password`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identity: USER.email, password: USER.password }),
})).json()).token
const api = (method, path, body) => fetch(B + path, { method, headers: { "content-type": "application/json", Authorization: token }, body: body && JSON.stringify(body) }).then((r) => r.text()).then((t) => (t ? JSON.parse(t) : null))

const existing = await api("GET", "/api/collections/vouchers/records?perPage=500")
for (const v of existing.items) await api("DELETE", `/api/collections/vouchers/records/${v.id}`)

const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10) + " 00:00:00.000Z"
const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ["--no-first-run"] })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function session(scheme) {
  const page = await browser.newPage()
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }])
  const shot = async (name, opts = {}) => { await wait(450); await page.screenshot({ path: `${out}/${scheme}-${name}.png`, ...opts }) }
  return { page, shot }
}

async function login(page) {
  await page.goto(B + "/", { waitUntil: "networkidle0" })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: "networkidle0" })
}

for (const scheme of ["light", "dark"]) {
  const { page, shot } = await session(scheme)
  await login(page)
  await shot("1-login")

  await page.type('input[type="email"]', USER.email)
  await page.type('input[type="password"]', USER.password)
  await page.click("button.primary")
  await page.waitForSelector(".empty, .list li")
  await shot("2-empty")

  if (scheme === "light") {
    const seeds = [
      { store: "BuyMe", amount: 500, balance: 500, currency: "ILS", expires_at: d(3), code: "9988776655", barcode_type: "code128", notes: "לא כולל מבצעים" },
      { store: "שופרסל", amount: 200, balance: 80, currency: "ILS", expires_at: d(20), code: "1234567890128", barcode_type: "ean13" },
      { store: "Amazon", amount: 50, balance: 50, currency: "USD", expires_at: "", code: "https://amzn.example/gc?id=1", barcode_type: "qr" },
      { store: "Terminal X", amount: 300, balance: 300, currency: "ILS", expires_at: d(140), code: "5544", barcode_type: "none" },
      { store: "Expired Shop", amount: 100, balance: 100, currency: "ILS", expires_at: d(-5), code: "000", barcode_type: "none" },
    ]
    for (const s of seeds) await api("POST", "/api/collections/vouchers/records", s)
  }
  await page.reload({ waitUntil: "networkidle0" })
  await page.waitForSelector(".list li")
  await shot("3-list")
  await shot("3-list-full", { fullPage: true })

  const first = await page.$eval(".list li a", (a) => a.getAttribute("href"))
  await page.goto(B + "/" + first, { waitUntil: "networkidle0" })
  await page.waitForSelector(".hero")
  await shot("4-detail", { fullPage: true })

  await page.goto(B + "/#/add", { waitUntil: "networkidle0" })
  await page.waitForSelector(".pick")
  await shot("5-add")

  await page.click(".pick .ghost")
  await page.waitForSelector(".form")
  await shot("6-review")
  await page.close()
}

await browser.close()
console.log("done")
