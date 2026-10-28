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
const extractCalls = []
page.on("request", (r) => r.url().includes("/api/extract") && extractCalls.push(r.url()))

const text = () => page.evaluate(() => document.body.innerText)
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` })
const clickText = async (sel, t) => {
  const handles = await page.$$(sel)
  // DOM click, not a mouse click at the element's position: the fixed bottom nav can sit over a button scrolled to the viewport edge.
  for (const h of handles) if ((await h.evaluate((e) => e.textContent)).includes(t)) return h.evaluate((e) => e.click())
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
// --- Phase 4: home screen (seeds so far: BuyMe expires in 3 days, שופרסל in 20, others without a deadline)
await page.waitForSelector(".stats")
let t = await text()
await shot("0-home")
check("login lands on the home screen with summary cards", t.includes("הבית שלי") && t.includes("יתרת שוברים") && t.includes("מנויים בחודש") && t.includes("פגים ב-30 ימים"), t)
check("home: attention groups with BuyMe this week and שופרסל this month", t.includes("השבוע") && t.includes("החודש") && t.includes("BuyMe") && t.includes("בעוד 3 ימים") && t.includes("השובר פג"), t)
check("home: voucher balance totals shown", t.includes("580") && t.includes("50"), t)
check("home tab is marked", (await page.$eval(".bottom-nav a.on", (e) => e.textContent)).includes("בית"))
check("header menu: one ☰ button on home, closed, no loose settings/logout icons", (await page.$$(".brand .menu-wrap")).length === 1 && !(await page.$(".menu")) && !(await page.$('.brand a[href="#/settings"]')))
await page.click('button[aria-label="תפריט"]')
await page.waitForSelector(".menu")
t = await text()
check("header menu: opens with the email, guide, settings and sign out", t.includes(USER.email) && ["מדריך", "הגדרות", "התנתקות"].every((s) => t.includes(s)))
await page.click(".brand-name")
check("header menu: a tap outside closes it", !(await page.$(".menu")))
await page.click('button[aria-label="תפריט"]')
await clickText(".menu a", "מדריך")
await page.waitForSelector(".guide details")
t = await text()
check("guide: opens from the menu with the usage topics, collapsed", ["מסך הבית", "הוספת שובר", "מנויים", "מסמכים", "המייל היומי", "התקנה על הטלפון"].every((s) => t.includes(s)) && !t.includes("מצב קופה"), t.slice(0, 300))
await clickText(".guide summary", "מסמכים")
check("guide: a topic opens on tap and says dates are optional", (await text()).includes("תאריך תוקף לא חובה"))
await page.click("header.top a.ghost")
await page.waitForSelector(".attention-menu")
for (const tab of ["שוברים", "מנויים", "מסמכים"]) {
  await clickText(".bottom-nav a", tab)
  await page.waitForSelector(".add-circle")
  check(`header menu: ${tab} has the + button and the ☰ menu`, (await page.$$(".brand .menu-wrap")).length === 1 && (await page.$$(".brand .add-circle")).length === 1)
}
await page.click('button[aria-label="תפריט"]')
await clickText(".menu a", "הגדרות")
await page.waitForFunction(() => document.body.innerText.includes("החשבון שלי"))
check("header menu: settings opens from a module tab", true)
await page.click("header.top a.ghost")
await page.waitForSelector(".attention-menu")
await page.click(".attention-menu")
await page.waitForSelector(".attention-actions")
await clickText(".attention-actions button", "דחה לשבוע")
await page.waitForFunction(() => !document.body.innerText.includes("BuyMe"))
check("snooze hides the item from home", true)
await page.reload({ waitUntil: "networkidle0" })
await page.waitForSelector(".stats")
check("snooze persists after a reload", !(await text()).includes("BuyMe") && (await text()).includes("שופרסל"))
await page.click(".attention-menu")
await clickText(".attention-actions button", "התעלם")
await page.waitForFunction(() => document.body.innerText.includes("הכל בשליטה"))
await shot("0b-home-empty")
check("dismissing the last item shows the all-clear state", true)
await clickText(".stat", "יתרת שוברים")
await page.waitForFunction(() => document.body.innerText.includes("יתרה פעילה") && document.querySelector(".list li"))
check("summary card opens the vouchers list", (await page.$$(".list li")).length === 3)

await shot("1-list")
t = await text()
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
let promptAnswer = ""
page.on("dialog", (dlg) => dlg.accept(dlg.type() === "prompt" ? promptAnswer : undefined))
await clickText("button.danger", "מחיקה")
await page.waitForSelector(".list")
check("delete returns to list", true)

// --- Phase 2: subscriptions, bottom nav, add flow with type picker
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
const pngPath = `${out}/pixel.png`
writeFileSync(pngPath, png)
const sub = (body) => api("POST", "/api/collections/subscriptions/records", { status: "active", currency: "ILS", cycle: "monthly", ...body })
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
const netflix = await sub({ service: "Netflix", amount: 50, next_billing: d(5), last_seen: d(0), payment_hint: "כרטיס 1111" })
await sub({ service: "Hulu", amount: 30, next_billing: d(9), last_seen: d(0) })
await sub({ service: "Hulu Inc", amount: 30, next_billing: d(9), last_seen: d(0) })
const gym = await sub({ service: "מכון כושר", amount: 1200, cycle: "yearly", next_billing: d(200), last_seen: d(-800) })

await page.goto(`${B}/#/m/vouchers`, { waitUntil: "networkidle0" })
await page.waitForSelector(".bottom-nav")
check("bottom nav: home plus module tabs, no add button", (await page.$$(".bottom-nav a")).length === 4 && (await page.$(".bottom-nav a.add")) === null && (await page.$(".add-btn")) !== null && (await page.$(".add-circle")) !== null)
check("bottom nav marks the vouchers tab", (await page.$eval(".bottom-nav a.on", (e) => e.textContent)).includes("שוברים"))
await clickText(".bottom-nav a", "מנויים")
await page.waitForFunction(() => document.body.innerText.includes("עלות חודשית") && document.querySelector(".list li"))
t = await text()
await shot("9-subscriptions")
check("subscriptions list: monthly total, yearly total and cards", t.includes("210") && t.includes("2,520") && t.includes("Netflix") && t.includes("חיוב בעוד 5 ימים"), t)
check("flags card: duplicate and still-using questions", t.includes("כפל: Hulu + Hulu Inc") && t.includes("מכון כושר: עדיין בשימוש?"), t)
check("bottom nav marks the subscriptions tab", (await page.$eval(".bottom-nav a.on", (e) => e.textContent)).includes("מנויים"))
await clickText("button.small", "כן")
await page.waitForFunction(() => !document.body.innerText.includes("עדיין בשימוש?"))
check("answering 'still using' clears the flag and saves last_seen", (await api("GET", `/api/collections/subscriptions/records/${gym.id}`)).last_seen.slice(0, 10) === day(0))

await clickText("a.voucher", "Netflix")
await page.waitForSelector(".hero")
t = await text()
await shot("10-subscription-detail")
check("subscription detail: amount, cycle, payment hint", t.includes("50") && t.includes("חודשי") && t.includes("כרטיס 1111"), t)
await clickText("button", "השהה")
await page.waitForFunction(() => document.body.innerText.includes("הפעל מחדש"))
await clickText("button", "הפעל מחדש")
await page.waitForFunction(() => document.body.innerText.includes("בטל מנוי"))
check("pause and reactivate work", true)

// add by pasting a statement: Netflix twice (already exists) + Spotify (new)
await clickText(".bottom-nav a", "מנויים")
await page.waitForSelector(".add-btn")
await page.click(".add-btn")
await page.waitForSelector(".pick")
check("subscription add screen offers pasted text and auto-detect", (await text()).includes("הדבקת טקסט") && (await text()).includes("זיהוי אוטומטי"))
await clickText("button", "הדבקת טקסט")
await page.waitForSelector("textarea.paste-text")
await page.type("textarea.paste-text", "SUBS-STATEMENT netflix spotify")
await clickText("button.primary", "קריאה")
await page.waitForFunction(() => document.body.innerText.includes("בדיקה 1 מתוך 3"))
check("statement review: 3 items, first matches the existing Netflix", (await text()).includes('כבר קיים "Netflix"'), await text())
await clickText("button.primary", "שמירה")
await page.waitForFunction(() => document.body.innerText.includes("בדיקה 2 מתוך 3"))
check("second item (Spotify) is new, no match notice", !(await text()).includes("כבר קיים"))
await clickText("button.primary", "שמירה")
await page.waitForFunction(() => document.body.innerText.includes("בדיקה 3 מתוך 3"))
check("third item (Hebrew Netflix) matches the same subscription", (await text()).includes('כבר קיים "Netflix"'))
await clickText("button.primary", "שמירה")
await page.waitForFunction(() => document.querySelector(".list li") && document.body.innerText.includes("עלות חודשית"))
const subsNow = (await api("GET", "/api/collections/subscriptions/records?perPage=100")).items
check("statement import: Netflix updated not duplicated, Spotify added", subsNow.filter((x) => x.service_key === "netflix").length === 1 && subsNow.some((x) => x.service === "Spotify" && x.source === "email"), JSON.stringify(subsNow.map((x) => [x.service, x.service_key])))

await page.goto(`${B}/#/add`, { waitUntil: "networkidle0" })
await page.waitForSelector(".type-pick")
check("add: type picker with auto-detect", (await text()).includes("זיהוי אוטומטי") && (await text()).includes("מנוי"))
await (await page.$("input[type=file]:not([capture])")).uploadFile(pngPath)
await page.waitForSelector("form .form")
check("auto-detect: mock classifies the file as a voucher, picker shows it selected", (await page.$eval(".type-pick .chip.on", (e) => e.textContent)) === "שובר" && (await page.$eval(".form input", (i) => i.value)) === "Test")
await clickText(".type-pick .chip", "מנוי")
await page.waitForFunction(() => document.body.innerText.includes("חיוב הבא"))
check("switching the type re-extracts the same file as a subscription", (await page.$eval(".type-pick .chip.on", (e) => e.textContent)) === "מנוי" && (await page.$eval(".form input", (i) => i.value)) === "Netflix")

await page.goto(`${B}/#/add?type=subscription`, { waitUntil: "networkidle0" })
await page.waitForSelector(".pick")
await clickText("button", "הזנה ידנית")
await page.waitForSelector(".form")
await page.type(".form input", "ידני")
await clickText("button.primary", "שמירה")
await page.waitForFunction(() => document.body.innerText.includes("חסר סכום"))
check("manual subscription without an amount is refused with a message", true)

// --- Phase 3: documents (manual only; the page must never call /api/extract)
const extractCallsBefore = extractCalls.length
const doc = async (title, extra = {}) => {
  const f = new FormData()
  f.append("title", title)
  for (const [k, v] of Object.entries(extra)) f.append(k, v)
  f.append("file", new Blob([png], { type: "image/png" }), "doc.png")
  return (await fetch(`${B}/api/collections/documents/records`, { method: "POST", headers: { Authorization: token }, body: f })).json()
}
await doc("דרכון ישראלי", { doc_type: "passport", issuer: "משרד הפנים", expiry_date: d(40) })
await doc("פוליסת ביטוח רכב", { doc_type: "insurance", issuer: "הראל", notes: "מספר פוליסה 998877", expiry_date: d(200) })
await doc("חוזה שכירות", { doc_type: "contract", expiry_date: d(400) })
await page.goto(`${B}/#/m/vouchers`, { waitUntil: "networkidle0" })
await clickText(".bottom-nav a", "מסמכים")
await page.waitForFunction(() => document.body.innerText.includes("מסמכים שמורים") && document.querySelector(".list li"))
t = await text()
await shot("12-documents")
check("documents list: all three, soonest expiry first", t.includes("דרכון ישראלי") && t.includes("חוזה שכירות") && (await page.$$eval(".list li strong", (e) => e.map((x) => x.textContent))).join() === "דרכון ישראלי,פוליסת ביטוח רכב,חוזה שכירות")
check("documents list: expiring within 60 days is flagged", t.includes("1 פגים בחודשיים הקרובים") && t.includes("פג בעוד 40 ימים"))
const searchCount = async (term) => {
  await page.click('input[type="search"]', { clickCount: 3 })
  await page.keyboard.press("Backspace")
  if (term) await page.type('input[type="search"]', term)
  return (await page.$$(".list li")).length
}
check("search by title", (await searchCount("שכירות")) === 1)
check("search by issuer", (await searchCount("הראל")) === 1)
check("search by notes", (await searchCount("998877")) === 1)
check("search by type label", (await searchCount("דרכון")) === 1)
check("search by type key", (await searchCount("contract")) === 1)
check("search needs every word", (await searchCount("הראל שכירות")) === 0)
await searchCount("")
await page.select("select", "insurance")
check("type filter", (await page.$$(".list li")).length === 1)
await page.select("select", "")

await page.click(".add-btn")
await page.waitForSelector(".pick")
t = await text()
check("document add screen: camera label, no manual shortcut, no auto-detect", t.includes("צילום מסמך") && !t.includes("הזנה ידנית") && !t.includes("זיהוי אוטומטי"), t)
await (await page.$("input[type=file]:not([capture])")).uploadFile(pngPath)
await page.waitForSelector("form .form")
check("review form: title prefilled from the file name, no AI notices", (await page.$eval(".form input", (i) => i.value)) === "pixel" && !(await text()).includes("ביטחון"))
check("review form: lists the attached file with options to add more", (await text()).includes("קבצים מצורפים (1)") && (await text()).includes("קובץ נוסף"))
await page.type(".file-title-input", "צד קדמי")
await (await page.$("input[type=file][multiple]:not([capture])")).uploadFile(pngPath)
await page.waitForFunction(() => document.querySelectorAll(".file-title-input").length === 2)
await (await page.$$(".file-title-input"))[1].type("צד אחורי")
check("review form: a second file and a title per file before saving", (await text()).includes("קבצים מצורפים (2)"))
await clickText("button.primary", "שמירה")
await page.waitForSelector(".hero")
await page.waitForFunction(() => document.querySelectorAll(".file-tile").length === 2)
const tileTitles = () => page.$$eval(".tile-title", (e) => e.map((x) => x.textContent))
check("document saved with both files and their titles", (await text()).includes("pixel") && (await text()).includes("הקבצים (2)") && (await tileTitles()).join() === "צד קדמי,צד אחורי", (await tileTitles()).join())
check("document: files show two per row", (await page.$eval(".file-grid", (g) => getComputedStyle(g).gridTemplateColumns.split(" ").length)) === 2)
await page.click(".tile-thumb")
await page.waitForSelector(".overlay.viewer img")
check("document: tapping a file opens it large with a share button", (await page.$eval(".viewer-head b", (e) => e.textContent)) === "צד קדמי" && (await text()).includes("שיתוף"))
await clickText(".viewer-head button", "סגירה")
await page.waitForFunction(() => !document.querySelector(".overlay.viewer"))
// drag the first tile onto the second (SortableJS fallback mode, so plain mouse events work)
const [t1, t2] = await page.$$(".file-tile .tile-thumb")
const b1 = await t1.boundingBox()
const b2 = await t2.boundingBox()
await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2)
await page.mouse.down()
// Slow moves with pauses: in fallback mode Sortable checks the pointer position on a 50 ms timer.
for (let i = 1; i <= 12; i++) {
  await page.mouse.move(b1.x + b1.width / 2 + ((b2.x - b1.x) * i) / 12, b1.y + b1.height / 2, { steps: 3 })
  await new Promise((r) => setTimeout(r, 60))
}
await new Promise((r) => setTimeout(r, 400))
await page.mouse.up()
await page.waitForFunction(() => document.querySelector(".tile-title")?.textContent === "צד אחורי", { timeout: 8000 })
check("document: dragging a file changes the order", (await tileTitles()).join() === "צד אחורי,צד קדמי")
{
  // Touch: a quick swipe only scrolls; a long press then a drag swaps the files back.
  const c1 = await (await page.$(".file-tile .tile-thumb")).boundingBox()
  const x1 = c1.x + c1.width / 2
  const y1 = c1.y + c1.height / 2
  await page.touchscreen.touchStart(x1, y1)
  for (let i = 1; i <= 6; i++) await page.touchscreen.touchMove(x1, y1 - i * 20)
  await page.touchscreen.touchEnd()
  await new Promise((r) => setTimeout(r, 600))
  check("document: a quick swipe over the files doesn't reorder them", (await tileTitles()).join() === "צד אחורי,צד קדמי")
  await page.evaluate(() => scrollTo(0, 0))
  const [v1, v2] = await page.$$(".file-tile .tile-thumb")
  const d1 = await v1.boundingBox()
  const d2 = await v2.boundingBox()
  await page.touchscreen.touchStart(d1.x + d1.width / 2, d1.y + d1.height / 2)
  await new Promise((r) => setTimeout(r, 450))
  for (let i = 1; i <= 12; i++) {
    await page.touchscreen.touchMove(d1.x + d1.width / 2 + ((d2.x - d1.x) * i) / 12, d1.y + d1.height / 2)
    await new Promise((r) => setTimeout(r, 30))
  }
  await page.touchscreen.touchEnd()
  await page.waitForFunction(() => document.querySelector(".tile-title")?.textContent === "צד קדמי", { timeout: 8000 })
  check("document: long press and drag with a finger reorders the files", (await tileTitles()).join() === "צד קדמי,צד אחורי")
}
await page.evaluate(() => {
  navigator.canShare = () => true
  navigator.share = async (data) => { window.__shared = data.files.map((f) => f.name) }
})
await page.click(".file-tile:nth-child(1) .tile-menu")
await clickText(".tile-pop button", "שיתוף")
await page.waitForFunction(() => window.__shared)
check("document: sharing one file hands it to the share sheet named after the document and file", (await page.evaluate(() => window.__shared)).join().startsWith("pixel - צד קדמי."), await page.evaluate(() => window.__shared?.join()))
await page.evaluate(() => { window.__shared = null })
await clickText(".doc-files-actions button", "שיתוף הכל")
await page.waitForFunction(() => window.__shared)
check("document: share all hands over every file", (await page.evaluate(() => window.__shared.length)) === 2)
promptAnswer = "צד א׳"
await page.click(".file-tile:nth-child(1) .tile-menu")
await clickText(".tile-pop button", "שינוי כותרת")
await page.waitForFunction(() => document.querySelector(".tile-title")?.textContent === "צד א׳")
check("document: a file can be renamed from its ⋯ menu", true)
await page.click(".file-tile:nth-child(1) .tile-menu")
await clickText(".tile-pop button", "מחיקת הקובץ")
await page.waitForFunction(() => document.querySelectorAll(".file-tile").length === 1)
check("document: one file can be deleted and the document stays", (await text()).includes("הקובץ") && !(await text()).includes("הקבצים (") && (await tileTitles()).join() === "צד אחורי")
check("no /api/extract request was made anywhere in the documents flow", extractCalls.length === extractCallsBefore, extractCalls.slice(extractCallsBefore).join())

await page.goto(`${B}/#/add`, { waitUntil: "networkidle0" })
await page.waitForSelector(".type-pick")
check("auto-detect picker never offers documents", !(await page.$$eval(".type-pick .chip", (c) => c.map((x) => x.textContent))).includes("מסמך"))

await page.goto(`${B}/#/m/vouchers/${ids[1]}`, { waitUntil: "networkidle0" })
await page.waitForSelector(".big-amount")
check("new detail route works", (await text()).includes("שופרסל"))

// --- M2: the private/shared control appears once the household has two members
const adminToken = (await (await fetch(`${B}/api/collections/_superusers/auth-with-password`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identity: "admin@test.local", password: process.env.PB_ADMIN_PASSWORD || "TestPassw0rd!x" }),
})).json()).token
const meRow = (await (await fetch(`${B}/api/collections/users/records?filter=${encodeURIComponent(`email="${USER.email}"`)}`, { headers: { Authorization: adminToken } })).json()).items[0]
const spouse = { email: "spouse@test.local", password: "SpousePassw0rd!x" }
await fetch(`${B}/api/collections/users/records`, { method: "POST", headers: { "content-type": "application/json", Authorization: adminToken }, body: JSON.stringify({ email: spouse.email, password: spouse.password, passwordConfirm: spouse.password, household: meRow.household }) })
const mine = (await api("POST", "/api/collections/vouchers/records", { store: "וויזיביליטי", currency: "ILS", amount: 20, balance: 20, expires_at: d(40) })).id
await page.goto(`${B}/#/m/vouchers/${mine}`, { waitUntil: "networkidle0" })
await page.waitForFunction(() => document.querySelector(".hero .store")?.textContent === "וויזיביליטי")
await clickText("button", "עריכה")
await page.waitForSelector(".form")
await page.waitForFunction(() => document.body.innerText.includes("נראות"), { timeout: 5000 }).catch(() => {})
check("visibility control shows up in the form (two members in the household)", (await text()).includes("נראות") && (await text()).includes("פרטי, רק אני"))
const visSelect = await page.evaluateHandle(() => [...document.querySelectorAll(".form label")].find((l) => l.textContent.includes("נראות")).querySelector("select"))
await visSelect.select("private")
await clickText("button.primary", "שמירה")
await page.waitForSelector(".hero")
const spouseToken = (await (await fetch(`${B}/api/collections/users/auth-with-password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identity: spouse.email, password: spouse.password }) })).json()).token
const asSpouse = (await (await fetch(`${B}/api/collections/vouchers/records/${mine}`, { headers: { Authorization: spouseToken } })).json())
check("a private voucher is hidden from the other household member", asSpouse.status === 404 || asSpouse.code === 404, JSON.stringify(asSpouse))
await page.goto(`${B}/#/m/vouchers`, { waitUntil: "networkidle0" })
await page.waitForSelector(".list li")
check("the private voucher shows a lock badge for its owner", (await text()).includes("🔒 פרטי"))

// --- M3: admin creates an invite in settings; a stranger opens the link on another device and signs up
await fetch(`${B}/api/collections/users/records/${meRow.id}`, { method: "PATCH", headers: { "content-type": "application/json", Authorization: adminToken }, body: JSON.stringify({ is_admin: true }) })
await page.goto(`${B}/#/settings`, { waitUntil: "networkidle0" })
await page.reload({ waitUntil: "networkidle0" })
await page.waitForFunction(() => document.body.innerText.includes("משתמשים והזמנות"))
t = await text()
check("settings: account section and admin section for the admin", t.includes("החשבון שלי") && t.includes("שינוי סיסמה") && t.includes("משתמשים והזמנות") && t.includes("spouse@test.local"), t.slice(0, 400))
await page.evaluate(() => { location.hash = "#/guide" })
await page.waitForSelector(".guide details")
t = await text()
check("guide: the admin with a spouse also sees private/shared and inviting people", t.includes("פרטי ומשותף") && t.includes("הזמנת אנשים"))
await page.evaluate(() => { location.hash = "#/settings" })
await page.waitForFunction(() => document.body.innerText.includes("משתמשים והזמנות"))
await clickText("button", "הזמנה לחשבון נפרד")
await page.waitForSelector(".invite-link")
const inviteUrl = await page.$eval(".invite-link", (e) => e.textContent)
check("invite link is shown once, with the join route", /\/#\/join\/[A-Za-z0-9]{40,}$/.test(inviteUrl), inviteUrl)
await shot("13-admin")
const ctx = await browser.createBrowserContext()
const stranger = await ctx.newPage()
await stranger.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
await stranger.goto(inviteUrl, { waitUntil: "networkidle0" })
await stranger.waitForSelector("form.card")
const sText = () => stranger.evaluate(() => document.body.innerText)
check("join screen: new account form with the Gemini consent text", (await sText()).includes("הצטרפות") && (await sText()).includes("Gemini") && (await sText()).includes("מסמכים לא נשלחים"))
await stranger.type('input[type="email"]', "stranger@test.local")
const pws = await stranger.$$('input[type="password"]')
await pws[0].type("StrangerPassw0rd")
await pws[1].type("StrangerPassw0rd")
await stranger.evaluate(() => [...document.querySelectorAll("button.primary")].find((b) => b.textContent.includes("יצירת")).click())
await stranger.waitForFunction(() => document.body.innerText.includes("צריך לאשר"))
check("join screen: consent is required", true)
await stranger.evaluate(() => document.querySelector('.notice input[type="checkbox"]').click())
await stranger.screenshot({ path: `${out}/14-join.png` })
await stranger.evaluate(() => [...document.querySelectorAll("button.primary")].find((b) => b.textContent.includes("יצירת")).click())
await stranger.waitForFunction(() => document.body.innerText.includes("הבית שלי") && document.querySelector(".stats"))
check("join: the new user lands on their own empty home screen", (await sText()).includes("הכל בשליטה") && !(await sText()).includes("BuyMe"))
await stranger.evaluate(() => document.querySelector('button[aria-label="תפריט"]').click())
await stranger.waitForSelector(".menu")
await stranger.evaluate(() => [...document.querySelectorAll(".menu a")].find((a) => a.textContent.includes("מדריך")).click())
await stranger.waitForSelector(".guide details")
check("guide: a single non-admin user doesn't see the private/shared or invite topics", (await sText()).includes("מסך הבית") && !(await sText()).includes("פרטי ומשותף") && !(await sText()).includes("הזמנת אנשים"))
await stranger.goto(inviteUrl, { waitUntil: "networkidle0" })
await stranger.waitForFunction(() => document.body.innerText.includes("הקישור לא בתוקף"))
check("join: the same link can't be used again", true)
await ctx.close()

await page.goto(`${B}/#/`, { waitUntil: "networkidle0" })
await page.waitForSelector(".stats")
await page.click('button[aria-label="תפריט"]')
await clickText(".menu a", "הגדרות")
await page.waitForSelector(".rule-row")
t = await text()
check("settings: alert thresholds, quota and backup sections", t.includes("התראות במייל") && (await page.$$eval(".rule-row", (rows) => rows.map((r) => r.querySelector("input").value))).join("|").includes("14, 7, 1") && t.includes("מכסת") && t.includes("ייצוא") && t.includes("מנויים"), t.slice(0, 300))
await shot("8-settings")

// The deliberate wrong-password login produces exactly one 400.
const unexpected = errors.filter((e) => !e.includes("status of 400"))
check("no unexpected console / network errors", unexpected.length === 0 && errors.length <= 1, errors.join("\n"))
await browser.close()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
