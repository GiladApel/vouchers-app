// Integration tests against a local PocketBase. See README "Tests".
// Env: PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD; mock n8n must expect secret "testsecret" and echo media_type.
const B = process.env.PB_URL || "http://127.0.0.1:8095"
const ADMIN = { identity: process.env.PB_ADMIN_EMAIL || "admin@test.local", password: process.env.PB_ADMIN_PASSWORD || "TestPassw0rd!x" }
const USER = { email: "me@test.local", password: "UserPassw0rd!x" }

let pass = 0
let fail = 0
const check = (name, ok, extra = "") => {
  ok ? pass++ : fail++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra)
}

async function call(method, path, { token, body, form } = {}) {
  const headers = {}
  if (token) headers.Authorization = token
  let payload
  if (form) payload = form
  else if (body !== undefined) {
    headers["content-type"] = "application/json"
    payload = JSON.stringify(body)
  }
  const r = await fetch(B + path, { method, headers, body: payload })
  let j = null
  try { j = await r.json() } catch (_) {}
  return { s: r.status, j }
}

const su = await call("POST", "/api/collections/_superusers/auth-with-password", { body: ADMIN })
const admin = su.j.token
const mk = await call("POST", "/api/collections/users/records", {
  token: admin, body: { email: USER.email, password: USER.password, passwordConfirm: USER.password },
})
check("superuser can create the user", mk.s === 200, JSON.stringify(mk.j))

// --- unauthenticated access
for (const c of ["vouchers", "voucher_usage", "alert_log", "users"]) {
  const r = await call("GET", `/api/collections/${c}/records`)
  check(`anon list ${c} blocked`, r.s === 403 || (r.s === 200 && r.j.items.length === 0), `${r.s}`)
}
const anonCreate = await call("POST", "/api/collections/vouchers/records", { body: { store: "x", currency: "ILS", balance: 1 } })
check("anon create voucher blocked", anonCreate.s === 400 || anonCreate.s === 403, `${anonCreate.s}`)
const signup = await call("POST", "/api/collections/users/records", {
  body: { email: "evil@test.local", password: "Passw0rd!xxxx", passwordConfirm: "Passw0rd!xxxx" },
})
check("signup blocked", signup.s === 400 || signup.s === 403, `${signup.s}`)
check("anon extract blocked", (await call("POST", "/api/vouchers/extract", { body: { media_type: "image/jpeg", data: "AAAA" } })).s === 401)
check("anon balance blocked", (await call("POST", "/api/vouchers/abc/balance", { body: { mode: "use", amount: 1 } })).s === 401)

// --- login
const bad = await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER.email, password: "wrong" } })
check("wrong password rejected", bad.s === 400, `${bad.s}`)
const ok = await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER.email, password: USER.password } })
check("login works", ok.s === 200 && Boolean(ok.j.token))
const token = ok.j.token

// --- create with file
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
const form = new FormData()
const fields = {
  store: "בדיקה", amount: "100", balance: "100", currency: "ILS", expires_at: "2027-01-31 00:00:00.000Z",
  code: "1234-5678", barcode_type: "code128", marked_used: "false",
}
for (const [k, v] of Object.entries(fields)) form.append(k, v)
form.append("extraction", JSON.stringify({ a: 1 }))
form.append("image", new Blob([png], { type: "image/png" }), "v.png")
const created = await call("POST", "/api/collections/vouchers/records", { token, form })
check("create voucher with image", created.s === 200, JSON.stringify(created.j))
const id = created.j.id

const badMime = new FormData()
badMime.append("store", "x"); badMime.append("currency", "ILS"); badMime.append("balance", "1")
badMime.append("image", new Blob(["hello"], { type: "text/plain" }), "x.txt")
check("non-image upload rejected", (await call("POST", "/api/collections/vouchers/records", { token, form: badMime })).s === 400)

// --- protected file
const url = `/api/files/vouchers/${id}/${created.j.image}`
check("file without token blocked", (await call("GET", url)).s === 404)
const ft = (await call("POST", "/api/files/token", { token })).j.token
const fr = await fetch(B + url + "?token=" + ft)
check("file with token served", fr.status === 200 && (await fr.arrayBuffer()).byteLength === png.length, `${fr.status}`)

// --- update rules: balance must not change via PATCH
const p = await call("PATCH", `/api/collections/vouchers/records/${id}`, { token, body: { balance: 5 } })
check("PATCH balance refused", p.s >= 400, `${p.s}`)
const p2 = await call("PATCH", `/api/collections/vouchers/records/${id}`, { token, body: { notes: "hi" } })
check("PATCH other fields ok", p2.s === 200 && p2.j.balance === 100, JSON.stringify(p2.j))

// --- balance route
const bal = (b) => call("POST", `/api/vouchers/${id}/balance`, { token, body: b })
let r = await bal({ mode: "use", amount: 30.5, note: "קפה" })
check("use 30.5", r.s === 200 && r.j.voucher.balance === 69.5 && r.j.usage.kind === "use" && r.j.usage.balance_after === 69.5, JSON.stringify(r.j))
r = await bal({ mode: "use", amount: 70 }); check("use more than balance rejected", r.s === 400, `${r.s}`)
r = await bal({ mode: "use", amount: -1 }); check("negative use rejected", r.s === 400, `${r.s}`)
r = await bal({ mode: "use", amount: "abc" }); check("garbage amount rejected", r.s === 400, `${r.s}`)
r = await bal({ mode: "set", amount: 50 })
check("set to 50 logs adjust -19.5", r.s === 200 && r.j.usage.kind === "adjust" && r.j.usage.amount === -19.5 && r.j.voucher.balance === 50, JSON.stringify(r.j))
r = await bal({ mode: "set", amount: 50 }); check("set to same rejected", r.s === 400, `${r.s}`)
r = await bal({ mode: "set", amount: -5 }); check("set negative rejected", r.s === 400, `${r.s}`)
r = await bal({ mode: "use", amount: 50 }); check("use exact balance -> 0", r.s === 200 && r.j.voucher.balance === 0, JSON.stringify(r.j))
r = await call("POST", "/api/vouchers/nope/balance", { token, body: { mode: "use", amount: 1 } })
check("unknown voucher 404", r.s === 404, `${r.s}`)
const hist = await call("GET", `/api/collections/voucher_usage/records?filter=voucher="${id}"&sort=created`, { token })
const seq = hist.j.items?.map((i) => i.balance_after).join()
check("usage history rows in order", hist.j.totalItems === 3 && seq === "69.5,50,0", seq)
const wr = await call("POST", "/api/collections/voucher_usage/records", {
  token, body: { voucher: id, kind: "use", amount: 1, balance_after: 0, used_at: "2026-01-01 00:00:00.000Z" },
})
check("usage not writable by user", wr.s >= 400, `${wr.s}`)
check("alert_log not readable by user", (await call("GET", "/api/collections/alert_log/records", { token })).s === 403)

// --- extract route
r = await call("POST", "/api/vouchers/extract", { token, body: { media_type: "image/jpeg", data: "AAAA" } })
check("extract proxies to n8n with secret", r.s === 200 && r.j.vouchers?.[0]?.media === "image/jpeg", JSON.stringify(r.j))
r = await call("POST", "/api/vouchers/extract", { token, body: { media_type: "image/gif", data: "AAAA" } })
check("extract rejects gif", r.s === 400, `${r.s}`)
r = await call("POST", "/api/vouchers/extract", { token, body: { media_type: "image/png" } })
check("extract rejects missing data", r.s === 400, `${r.s}`)

// --- expiry alerts (internal routes, shared secret)
const hdr = { "x-webhook-secret": "testsecret" }
const internal = async (method, path, body) => {
  const r = await fetch(B + path, { method, headers: { ...hdr, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
  let j = null
  try { j = await r.json() } catch (_) {}
  return { s: r.status, j }
}
const today = new Date().toISOString().slice(0, 10)
const plus = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10) + " 00:00:00.000Z"
const mkv = async (store, days, extra = {}) =>
  (await call("POST", "/api/collections/vouchers/records", {
    token, body: { store, currency: "ILS", amount: 100, balance: 100, expires_at: plus(days), ...extra },
  })).j.id
const av = {
  far: await mkv("far", 20), d14: await mkv("d14", 14), d10: await mkv("d10", 10), d7: await mkv("d7", 7),
  d3: await mkv("d3", 3), d1: await mkv("d1", 1), d0: await mkv("d0", 0), past: await mkv("past", -1),
  used: await mkv("used", 3, { marked_used: true }), empty: await mkv("empty", 3, { balance: 0 }), none: await mkv("none", 3, { expires_at: "" }),
}
const byStore = (items) => Object.fromEntries(items.map((i) => [i.store, i]))

check("alerts due: wrong secret rejected", (await fetch(B + "/api/internal/alerts/due", { headers: { "x-webhook-secret": "nope" } })).status === 401)
check("alerts due: no secret rejected", (await fetch(B + "/api/internal/alerts/due")).status === 401)
check("alerts ack: no secret rejected", (await fetch(B + "/api/internal/alerts/ack", { method: "POST" })).status === 401)

let due = await internal("GET", `/api/internal/alerts/due?today=${today}`)
let m = byStore(due.j.items)
check("due: thresholds 14/14/7/7/1/1 and nothing else",
  Object.keys(m).sort().join() === "d0,d1,d10,d14,d3,d7" &&
  [m.d14.threshold, m.d10.threshold, m.d7.threshold, m.d3.threshold, m.d1.threshold, m.d0.threshold].join() === "14,14,7,7,1,1",
  JSON.stringify(due.j.items.map((i) => [i.store, i.threshold])))
check("due: days_left and fields", m.d3.days_left === 3 && m.d0.days_left === 0 && m.d7.balance === 100 && m.d7.expires_at === plus(7).slice(0, 10) && m.d7.currency === "ILS")

const ackBody = { items: due.j.items.map((i) => ({ id: i.id, threshold: i.threshold })) }
check("ack returns 204", (await internal("POST", "/api/internal/alerts/ack", ackBody)).s === 204)
due = await internal("GET", `/api/internal/alerts/due?today=${today}`)
check("after ack nothing is due again", due.j.items.length === 0, JSON.stringify(due.j.items.map((i) => i.store)))
check("duplicate ack is harmless", (await internal("POST", "/api/internal/alerts/ack", ackBody)).s === 204)

const tomorrow = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10)
due = await internal("GET", `/api/internal/alerts/due?today=${tomorrow}`)
check("next day: everything already alerted stays quiet", due.j.items.length === 0, JSON.stringify(due.j.items.map((i) => i.store)))

const in3 = new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(0, 10)
due = await internal("GET", `/api/internal/alerts/due?today=${in3}`)
m = byStore(due.j.items)
check("+3 days: d10 escalates 14->7, d3 escalates 7->1, the rest stay quiet",
  Object.keys(m).sort().join() === "d10,d3" && m.d10.threshold === 7 && m.d3.threshold === 1,
  JSON.stringify(due.j.items.map((i) => [i.store, i.threshold])))
check("bad ack body rejected", (await internal("POST", "/api/internal/alerts/ack", { items: "x" })).s === 400)
for (const id of Object.values(av)) await call("DELETE", `/api/collections/vouchers/records/${id}`, { token })
check("alert_log cascades with vouchers", (await internal("GET", `/api/internal/alerts/due?today=${today}`)).j.items.length === 0)

// --- weekly backup routes
check("backup create: no secret rejected", (await fetch(B + "/api/internal/backup/create", { method: "POST" })).status === 401)
check("backup download: no secret rejected", (await fetch(B + "/api/internal/backup/weekly_20260101000000.zip")).status === 401)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const names = []
for (let i = 0; i < 4; i++) {
  const r = await internal("POST", "/api/internal/backup/create")
  names.push(r.j?.name)
  if (i === 0) check("backup create returns name and size", /^weekly_\d{14}\.zip$/.test(r.j?.name) && r.j.size > 1000, JSON.stringify(r))
  await sleep(1100)
}
const dl = await fetch(B + `/api/internal/backup/${names[3]}`, { headers: hdr })
const zip = Buffer.from(await dl.arrayBuffer())
check("backup download is a zip", dl.status === 200 && zip.subarray(0, 2).toString() === "PK" && zip.length > 1000, `${dl.status} ${zip.length}`)
check("backup rotation keeps the last 3 (oldest is gone)", (await fetch(B + `/api/internal/backup/${names[0]}`, { headers: hdr })).status === 404)
check("backup rotation keeps newer ones", (await fetch(B + `/api/internal/backup/${names[1]}`, { headers: hdr })).status === 200)
for (const bad of ["..%2Fdata.db", "evil.txt", "a%2Fb.zip"]) {
  const s = (await fetch(B + `/api/internal/backup/${bad}`, { headers: hdr })).status
  check(`backup download rejects ${bad}`, s === 400 || s === 404, `${s}`)
}

// --- headers + static
const home = await fetch(B + "/")
const csp = home.headers.get("content-security-policy") || ""
check("CSP + no-cache on app", /script-src 'self'/.test(csp) && home.headers.get("cache-control") === "no-cache", csp)
check("index served", (await home.text()).includes('dir="rtl"'))
check("wasm served", (await fetch(B + "/vendor/zxing_reader.wasm")).status === 200)

// --- cascade
await call("DELETE", `/api/collections/vouchers/records/${id}`, { token })
const after = await call("GET", "/api/collections/voucher_usage/records", { token })
check("delete cascades usage", after.j.totalItems === 0, JSON.stringify(after.j))

// --- rate limit on auth (keep last: it locks the login endpoint for a few seconds)
let limited = false
for (let i = 0; i < 8; i++) {
  const x = await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER.email, password: "wrong" } })
  if (x.s === 429) limited = true
}
check("auth rate limited (429)", limited)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
