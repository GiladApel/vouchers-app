// The daily digest builder (n8n Code node) on sample data: node tests/email.test.mjs
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const run = new Function("$input", readFileSync(fileURLToPath(new URL("../n8n/alerts-build-email.js", import.meta.url)), "utf8"))
const out = (items, user = "u1", email = "a@example.com") => [run({ item: { json: { user, email, items } } })]

let pass = 0
let fail = 0
const check = (name, ok, extra = "") => {
  ok ? pass++ : fail++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra)
}

const base = { visibility: "shared", owner: "u", currency: "ILS", amount: 0 }
const items = [
  { ...base, deadline_id: "1", item_type: "document", item_id: "doc1", kind: "document_expiry", title: "דרכון", due_date: "2026-11-01", days_left: 6, threshold: 7 },
  { ...base, deadline_id: "2", item_type: "voucher", item_id: "vou1", kind: "voucher_expiry", title: "BuyMe <ALL>", amount: 379.5, due_date: "2026-10-27", days_left: 1, threshold: 1 },
  { ...base, deadline_id: "3", item_type: "subscription", item_id: "sub1", kind: "subscription_billing", title: "Cloud", amount: 400, due_date: "2026-11-02", days_left: 7, threshold: 7 },
  { ...base, deadline_id: "4", item_type: "voucher", item_id: "vou2", kind: "voucher_expiry", title: "שופרסל", amount: 80, due_date: "2026-10-30", days_left: 4, threshold: 7 },
]
const mixed = out(items)[0].json
check("addressed to the digest's recipient", mixed.email === "a@example.com")
check("mixed digest: subject counts items and names the nearest", /^⏰ 4 פריטים דורשים תשומת לב, הקרוב מחר/.test(mixed.subject), mixed.subject)
const order = ["שוברים", "מנויים", "מסמכים"].map((s) => mixed.html.indexOf(`>${s}</td>`))
check("sections follow the tab order: vouchers, subscriptions, documents", order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], order.join())
check("within a section the nearest comes first", mixed.html.indexOf("BuyMe") < mixed.html.indexOf("שופרסל"))
check("links point at each module's detail route", ["#/m/vouchers/vou1", "#/m/subscriptions/sub1", "#/m/documents/doc1"].every((l) => mixed.html.includes(l)))
check("titles are HTML-escaped", mixed.html.includes("BuyMe &lt;ALL&gt;") && !mixed.html.includes("<ALL>"))
check("ack rows cover every item, for this recipient only", mixed.ack.length === 4 && mixed.ack.every((a) => a.user === "u1" && a.deadline_id && a.threshold) && !("items" in mixed))
check("footer says how to turn the email off", mixed.html.includes("החשבון שלי"))
const only = out([items[1], items[3]])[0].json
check("vouchers-only digest keeps the plain layout (no section rows)", !only.html.includes('colspan="3"') && /שוברים עומדים לפוג/.test(only.subject), only.subject)
const one = out([items[0]])[0].json
check("single document: subject uses the document wording", /דרכון.*פג תוקף בעוד 6 ימים/.test(one.subject), one.subject)
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
