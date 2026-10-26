// Drives the real UI in headless Edge. Needs puppeteer-core (npm i --no-save puppeteer-core) and the same local PocketBase as api.test.mjs.
// Usage: node tests/e2e.mjs <outDir>
import puppeteer from "puppeteer-core"
import { writeFileSync } from "node:fs"

const B = process.env.PB_URL || "http://127.0.0.1:8095"
const EDGE = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
const out = process.argv[2] || "."
const USER = { email: "me@test.local", password: "UserPassw0rd!x" }

let pass = 0
let fail = 0
const check = (name, ok, extra = "") => {
  ok ? pass++ : fail++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra)
}

const token = (await (await fetch(`${B}/api/collections/users/auth-with-password`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identity: USER.email, password: USER.password }),
})).json()).token
const api = (method, path, body) => fetch(B + path, { method, headers: { "content-type": "application/json", Authorization: token }, body: JSON.stringify(body) }).then((r) => r.json())

const existing = await fetch(`${B}/api/collections/vouchers/records?perPage=500`, { headers: { Authorization: token } }).then((r) => r.json())
for (const v of existing.items) await fetch(`${B}/api/collections/vouchers/records/${v.id}`, { method: "DELETE", headers: { Authorization: token } })

const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10) + " 00:00:00.000Z"
const seeds = [
  { store: "BuyMe", amount: 500, balance: 500, currency: "ILS", expires_at: d(3), code: "9988776655", barcode_type: "code128", notes: "לא כולל מבצעים" },
  { store: "שופרסל", amount: 200, balance: 80, currency: "ILS", expires_at: d(20), code: "1234567890128", barcode_type: "ean13" },
  { store: "Amazon", amount: 50, balance: 50, currency: "USD", expires_at: "", code: "https://amzn.example/gc?id=שלום", barcode_type: "qr" },
  { store: "Expired Shop", amount: 100, balance: 100, currency: "ILS", expires_at: d(-5), code: "000" , barcode_type: "none" },
]
const ids = []
for (const s of seeds) ids.push((await api("POST", "/api/collections/vouchers/records", s)).id)

const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ["--no-first-run"] })
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
const errors = []
page.on("pageerror", (e) => errors.push("pageerror: " + e.message))
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()))
page.on("requestfailed", (r) => errors.push("requestfailed: " + r.url()))

const text = () => page.evaluate(() => document.body.innerText)
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` })
const clickText = async (sel, t) => {
  const handles = await page.$$(sel)
  for (const h of handles) if ((await h.evaluate((e) => e.textContent)).includes(t)) return h.click()
  throw new Error(`no ${sel} with "${t}"`)
}

await page.goto(B + "/", { waitUntil: "networkidle0" })
check("login screen shown", (await text()).includes("כניסה"))

await page.type('input[type="email"]', USER.email)
await page.type('input[type="password"]', "wrong")
await page.click("button.primary")
await page.waitForSelector(".error")
check("wrong password shows Hebrew error", (await text()).includes("אימייל או סיסמה שגויים"))
await new Promise((r) => setTimeout(r, 11000))

await page.click('input[type="password"]', { clickCount: 3 })
await page.type('input[type="password"]', USER.password)
await page.click("button.primary")
await page.waitForSelector(".list li")
await shot("1-list")
let t = await text()
check("list shows 3 open vouchers", (await page.$$(".list li")).length === 3, t)
check("total in ILS and USD", t.includes("₪") && t.includes("$"), t)
const order = await page.$$eval(".list li strong", (els) => els.map((e) => e.textContent))
check("sorted by expiry (soonest first, no-expiry last)", order.join() === "BuyMe,שופרסל,Amazon", order.join())
check("urgent card highlighted", (await page.$$(".voucher.danger")).length === 1)

await clickText(".chip", "פגי תוקף")
check("expired filter", (await page.$$eval(".list li strong", (e) => e.map((x) => x.textContent))).join() === "Expired Shop")
await clickText(".chip", "פעילים")
await page.type('input[type="search"]', "שופ")
check("search filters", (await page.$$(".list li")).length === 1)
await page.click('input[type="search"]', { clickCount: 3 }); await page.keyboard.press("Backspace")

await page.goto(`${B}/#/v/${ids[0]}`, { waitUntil: "networkidle0" })
await page.waitForSelector(".big-amount")
await shot("2-detail")
check("detail shows balance and code", (await text()).includes("9988776655") && (await page.$(".barcode-box svg")) !== null)

await clickText("button", "השתמשתי")
await page.waitForSelector(".amount-input")
await page.type(".amount-input", "120,5")
await page.click(".sheet .primary")
await page.waitForFunction(() => document.querySelector(".history li"))
await shot("3-after-use")
t = await text()
check("balance updated after use", t.includes("379.50") || t.includes("379.5"), t)
check("history entry", (await page.$$(".history li")).length === 1)

await clickText("a.button", "מצב קופה")
await page.waitForSelector(".register svg")
await shot("4-register")
check("register mode renders barcode", (await page.$(".register-code svg")) !== null)
await page.click(".register")
await page.waitForSelector(".big-amount")

await page.goto(`${B}/#/v/${ids[2]}`, { waitUntil: "networkidle0" })
await page.waitForSelector("svg.qr")
await shot("5-qr")
check("QR renders", (await page.$("svg.qr path")) !== null)

await clickText("button", "עריכה")
await page.waitForSelector(".form")
await shot("6-edit")
await clickText("button", "ביטול")

await page.goto(`${B}/#/add`, { waitUntil: "networkidle0" })
await clickText("button", "הזנה ידנית")
await page.waitForSelector(".form")
await page.type(".form input", "חנות ידנית")
await shot("7-add-manual")
await clickText("button.primary", "שמירה")
await page.waitForSelector(".big-amount")
check("manual add saves and opens detail", (await text()).includes("חנות ידנית"))

await clickText("button", "סמן כנוצל")
await page.waitForFunction(() => document.body.innerText.includes("החזר לפעיל"))
check("mark used toggles", true)

// delete uses confirm()
page.on("dialog", (dlg) => dlg.accept())
await clickText("button.danger", "מחיקה")
await page.waitForSelector(".list")
check("delete returns to list", true)

// --- Phase 1: warranties, bottom nav, add flow with type picker
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
const pngPath = `${out}/pixel.png`
writeFileSync(pngPath, png)
await page.goto(`${B}/#/`, { waitUntil: "networkidle0" })
await page.waitForSelector(".bottom-nav")
check("bottom nav: voucher and warranty tabs, no add button", (await page.$$(".bottom-nav a")).length === 2 && (await page.$(".bottom-nav a.add")) === null && (await page.$(".fab")) !== null)
check("bottom nav marks the vouchers tab", (await page.$eval(".bottom-nav a.on", (e) => e.textContent)).includes("שוברים"))
const wid = (await api("POST", "/api/collections/warranties/records", {
  product: "מקרר סמסונג", store: "מחסני חשמל", price: 3200, currency: "ILS", purchase_date: d(-10), warranty_end: d(20), return_end: d(3), serial: "SN-12345",
})).id
await clickText(".bottom-nav a", "אחריות")
await page.waitForFunction(() => document.body.innerText.includes("אחריות וקבלות") && document.querySelector(".list li"))
t = await text()
await shot("9-warranties")
check("warranties list: product, warranty and return countdowns", t.includes("מקרר סמסונג") && t.includes("אחריות עוד 20 ימים") && t.includes("החזרה עוד 3 ימים"), t)
check("bottom nav marks the warranties tab", (await page.$eval(".bottom-nav a.on", (e) => e.textContent)).includes("אחריות"))
await page.click(".list li a")
await page.waitForSelector(".hero")
t = await text()
await shot("10-warranty-detail")
check("warranty detail: price, serial and both deadlines", t.includes("SN-12345") && t.includes("3,200") && t.includes("אחריות עוד 20 ימים") && t.includes("החזרה עוד 3 ימים"), t)
await clickText("button", "העבר לארכיון")
await page.waitForFunction(() => document.body.innerText.includes("החזר מהארכיון"))
await clickText(".bottom-nav a", "אחריות")
await page.waitForSelector(".filters")
check("archived warranty leaves the active list", (await page.$$(".list li")).length === 0)
await clickText(".chip", "ארכיון")
check("archive filter shows it", (await page.$$(".list li")).length === 1)

await clickText(".bottom-nav a", "אחריות")
await page.waitForSelector(".fab")
await page.click(".fab")
await page.waitForSelector(".pick")
check("warranty add button opens the warranty add flow with an auto-detect link", (await text()).includes("קבלה חדשה") && (await text()).includes("זיהוי אוטומטי"))
await clickText("a.ghost", "זיהוי אוטומטי")
await page.waitForSelector(".type-pick")
check("add: type picker with auto-detect", (await text()).includes("זיהוי אוטומטי") && (await text()).includes("קבלה / אחריות"))
await clickText(".type-pick .chip", "קבלה / אחריות")
await clickText("button", "הזנה ידנית")
await page.waitForSelector(".form")
check("manual warranty form shows warranty fields", (await text()).includes("סוף אחריות") && (await text()).includes("סוף החזרה"))
await page.type(".form input", "טלוויזיה")
await shot("11-add-warranty")
await clickText("button.primary", "שמירה")
await page.waitForSelector(".hero")
check("manual warranty saves and opens its detail", (await text()).includes("טלוויזיה"))

await page.goto(`${B}/#/add`, { waitUntil: "networkidle0" })
await page.waitForSelector(".type-pick")
await (await page.$('input[type=file]:not([capture])')).uploadFile(pngPath)
await page.waitForSelector("form .form")
check("auto-detect: mock classifies the file as a voucher, picker shows it selected", (await page.$eval(".type-pick .chip.on", (e) => e.textContent)) === "שובר" && (await page.$eval(".form input", (i) => i.value)) === "Test")
await clickText(".type-pick .chip", "קבלה / אחריות")
await page.waitForFunction(() => document.body.innerText.includes("סוף אחריות"))
check("switching the type re-extracts the same file as a warranty", (await page.$eval(".type-pick .chip.on", (e) => e.textContent)) === "קבלה / אחריות" && (await page.$eval(".form input", (i) => i.value)) === "Test")
await clickText("button.primary", "שמירה")
await page.waitForSelector(".hero")
await page.waitForSelector("img.preview")
check("extracted warranty is saved with its receipt", (await text()).includes("Test"))

await page.goto(`${B}/#/m/vouchers/${ids[1]}`, { waitUntil: "networkidle0" })
await page.waitForSelector(".big-amount")
check("new detail route works", (await text()).includes("שופרסל"))

await page.goto(`${B}/#/`, { waitUntil: "networkidle0" })
await page.waitForSelector(".summary")
await page.click('a[href="#/settings"]')
await page.waitForSelector(".rule-row")
t = await text()
check("settings: alert thresholds, quota and backup sections", t.includes("התראות במייל") && (await page.$$eval(".rule-row", (rows) => rows.map((r) => r.querySelector("input").value))).join("|").includes("14, 7, 1") && t.includes("מכסת") && t.includes("ייצוא") && t.includes("אחריות"), t.slice(0, 300))
await shot("8-settings")

// The deliberate wrong-password login produces exactly one 400.
const unexpected = errors.filter((e) => !e.includes("status of 400"))
check("no unexpected console / network errors", unexpected.length === 0 && errors.length <= 1, errors.join("\n"))
await browser.close()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
