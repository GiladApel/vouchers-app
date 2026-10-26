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
const byStore = (items) => Object.fromEntries(items.map((i) => [i.title, i]))

check("alerts due: wrong secret rejected", (await fetch(B + "/api/internal/alerts/due", { headers: { "x-webhook-secret": "nope" } })).status === 401)
check("alerts due: no secret rejected", (await fetch(B + "/api/internal/alerts/due")).status === 401)
check("alerts ack: no secret rejected", (await fetch(B + "/api/internal/alerts/ack", { method: "POST" })).status === 401)

let due = await internal("GET", `/api/internal/alerts/due?today=${today}`)
let m = byStore(due.j.items)
check("due: thresholds 14/14/7/7/1/1 and nothing else",
  Object.keys(m).sort().join() === "d0,d1,d10,d14,d3,d7" &&
  [m.d14.threshold, m.d10.threshold, m.d7.threshold, m.d3.threshold, m.d1.threshold, m.d0.threshold].join() === "14,14,7,7,1,1",
  JSON.stringify(due.j.items.map((i) => [i.title, i.threshold])))
check("due: days_left and fields", m.d3.days_left === 3 && m.d0.days_left === 0 && m.d7.amount === 100 && m.d7.due_date === plus(7).slice(0, 10) && m.d7.currency === "ILS" && m.d7.kind === "voucher_expiry" && m.d7.item_type === "voucher" && m.d7.item_id === av.d7 && m.d7.visibility === "shared" && /^[a-z0-9]{15}$/.test(m.d7.owner), JSON.stringify(m.d7))

const ackBody = { items: due.j.items.map((i) => ({ deadline_id: i.deadline_id, threshold: i.threshold })) }
check("ack returns 204", (await internal("POST", "/api/internal/alerts/ack", ackBody)).s === 204)
due = await internal("GET", `/api/internal/alerts/due?today=${today}`)
check("after ack nothing is due again", due.j.items.length === 0, JSON.stringify(due.j.items.map((i) => i.title)))
check("duplicate ack is harmless", (await internal("POST", "/api/internal/alerts/ack", ackBody)).s === 204)

const tomorrow = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10)
due = await internal("GET", `/api/internal/alerts/due?today=${tomorrow}`)
check("next day: everything already alerted stays quiet", due.j.items.length === 0, JSON.stringify(due.j.items.map((i) => i.title)))

const in3 = new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(0, 10)
due = await internal("GET", `/api/internal/alerts/due?today=${in3}`)
m = byStore(due.j.items)
check("+3 days: d10 escalates 14->7, d3 escalates 7->1, the rest stay quiet",
  Object.keys(m).sort().join() === "d10,d3" && m.d10.threshold === 7 && m.d3.threshold === 1,
  JSON.stringify(due.j.items.map((i) => [i.title, i.threshold])))
check("bad ack body rejected", (await internal("POST", "/api/internal/alerts/ack", { items: "x" })).s === 400)
for (const id of Object.values(av)) await call("DELETE", `/api/collections/vouchers/records/${id}`, { token })
check("deleting vouchers removes their deadlines", (await internal("GET", `/api/internal/alerts/due?today=${today}`)).j.items.length === 0)

// ===================== Phase 0: shared layer =====================
const USER_B = { email: "b@test.local", password: "UserBPassw0rd!x" }
const mkB = await call("POST", "/api/collections/users/records", {
  token: admin, body: { email: USER_B.email, password: USER_B.password, passwordConfirm: USER_B.password },
})
check("second user created", mkB.s === 200, JSON.stringify(mkB.j))
await new Promise((r) => setTimeout(r, 11000)) // auth rate limit (3 per 10s)
const tokenB = (await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER_B.email, password: USER_B.password } })).j?.token
check("second user can log in", Boolean(tokenB))
const userA = ok.j.record.id
const userB = mkB.j.id
const deadlinesOf = async (id, tk = token) =>
  (await call("GET", `/api/collections/deadlines/records?filter=${encodeURIComponent(`item_id="${id}"`)}`, { token: tk })).j?.items || []

// --- ownership
let own = await call("POST", "/api/collections/vouchers/records", {
  token, body: { store: "own", currency: "ILS", balance: 50, amount: 50, owner: userB, expires_at: plus(20) },
})
check("create: owner forced to the session user", own.s === 200 && own.j.owner === userA, JSON.stringify(own.j))
check("create: visibility defaults to shared", own.j.visibility === "shared")
const ownId = own.j.id
check("update: owner can't be changed", (await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { owner: userB } })).s >= 400)
check("update: visibility can be changed", (await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { visibility: "private" } })).j?.visibility === "private")
let dls = await deadlinesOf(ownId)
check("deadline copies visibility change", dls.length === 1 && dls[0].visibility === "private" && dls[0].owner === userA, JSON.stringify(dls))
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { visibility: "shared" } })

// --- deadline sync
dls = await deadlinesOf(ownId)
check("deadline created on voucher create", dls.length === 1 && dls[0].kind === "voucher_expiry" && dls[0].status === "open" && dls[0].due_date.slice(0, 10) === plus(20).slice(0, 10) && dls[0].title === "own" && dls[0].amount === 50, JSON.stringify(dls))
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { expires_at: plus(40), store: "own2" } })
dls = await deadlinesOf(ownId)
check("deadline follows expiry and title edits", dls[0]?.due_date.slice(0, 10) === plus(40).slice(0, 10) && dls[0]?.title === "own2", JSON.stringify(dls))
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { marked_used: true } })
check("marked used -> deadline done", (await deadlinesOf(ownId))[0]?.status === "done")
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { marked_used: false } })
check("unmarked -> deadline open again", (await deadlinesOf(ownId))[0]?.status === "open")
await call("POST", `/api/vouchers/${ownId}/balance`, { token, body: { mode: "use", amount: 50 } })
dls = await deadlinesOf(ownId)
check("balance used up via route -> deadline done, amount 0", dls[0]?.status === "done" && dls[0]?.amount === 0, JSON.stringify(dls))
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { expires_at: "" } })
check("expiry cleared -> deadline removed", (await deadlinesOf(ownId)).length === 0)
check("deadlines not writable by users", (await call("POST", "/api/collections/deadlines/records", {
  token, body: { item_type: "voucher", item_id: ownId, kind: "voucher_expiry", due_date: plus(5), status: "open", visibility: "shared", owner: userA },
})).s >= 400)
await call("PATCH", `/api/collections/vouchers/records/${ownId}`, { token, body: { expires_at: plus(9) } })
const statsBefore = (await internal("GET", "/api/internal/stats")).j
const rs = await internal("POST", "/api/internal/deadlines/resync")
const statsAfter = (await internal("GET", "/api/internal/stats")).j
check("resync is a no-op when hooks kept deadlines in sync", rs.j?.orphans === 0 && statsBefore.deadlines === statsAfter.deadlines && statsBefore.deadlines_open === statsAfter.deadlines_open, JSON.stringify([rs.j, statsBefore, statsAfter]))

// --- shared account: both users see everything (current setup)
const listB = await call("GET", "/api/collections/vouchers/records?perPage=500", { token: tokenB })
check("user B sees user A's voucher", listB.j?.items?.some((v) => v.id === ownId), JSON.stringify(listB.j?.items?.map((v) => v.id)))
check("user B sees user A's deadline", (await deadlinesOf(ownId, tokenB)).length === 1)
const expB = await call("GET", "/api/export", { token: tokenB })
check("user B's export includes user A's voucher", expB.s === 200 && expB.j.vouchers.some((v) => v.id === ownId))

// --- future privacy (run with PRIVACY_TESTS=1 after switching the rules in CLAUDE.md)
if (process.env.PRIVACY_TESTS === "1") {
  const priv = (await call("POST", "/api/collections/vouchers/records", {
    token, body: { store: "private-a", currency: "ILS", balance: 10, visibility: "private", expires_at: plus(2) },
  })).j
  const listPB = await call("GET", "/api/collections/vouchers/records?perPage=500", { token: tokenB })
  check("privacy: B can't list A's private voucher", !listPB.j?.items?.some((v) => v.id === priv.id))
  check("privacy: B can't view A's private voucher", (await call("GET", `/api/collections/vouchers/records/${priv.id}`, { token: tokenB })).s === 404)
  check("privacy: B can't see A's private deadline", (await deadlinesOf(priv.id, tokenB)).length === 0)
  check("privacy: not in B's alerts digest", !(await internal("GET", `/api/internal/alerts/due?today=${today}&user=${userB}`)).j.items.some((i) => i.item_id === priv.id))
  check("privacy: not in B's export", !(await call("GET", "/api/export", { token: tokenB })).j.vouchers.some((v) => v.id === priv.id))
  const home = await call("GET", "/api/home", { token: tokenB })
  if (home.s === 200 && home.j && typeof home.j === "object") check("privacy: not on B's home screen", !JSON.stringify(home.j).includes(priv.id))
  check("privacy: A still sees own private voucher", (await call("GET", `/api/collections/vouchers/records/${priv.id}`, { token })).s === 200)
  await call("DELETE", `/api/collections/vouchers/records/${priv.id}`, { token })
} else {
  console.log("SKIP privacy tests (set PRIVACY_TESTS=1 once the visibility rule is enabled)")
}

// --- export / import
const exp = await call("GET", "/api/export", { token })
check("export: version 2 with vouchers, usage and alert rules", exp.s === 200 && exp.j.version === 2 && Array.isArray(exp.j.voucher_usage) && exp.j.alert_rules.length === 5)
check("export requires login", (await call("GET", "/api/export")).s === 401)
const exportedOwn = exp.j.vouchers.find((v) => v.id === ownId)
const usageCount = exp.j.voucher_usage.filter((u) => u.voucher === ownId).length
check("export includes the voucher's usage history", usageCount === 1, `${usageCount}`)
await call("DELETE", `/api/collections/vouchers/records/${ownId}`, { token })
let imp = await call("POST", "/api/import", { token, body: { dry_run: true, data: exp.j } })
check("import dry run: would recreate only the deleted voucher and its usage", imp.s === 200 && imp.j.created.vouchers === 1 && imp.j.created.voucher_usage === 1 && imp.j.skipped_existing.vouchers === exp.j.vouchers.length - 1, JSON.stringify(imp.j))
check("dry run writes nothing", (await call("GET", `/api/collections/vouchers/records/${ownId}`, { token })).s === 404)
imp = await call("POST", "/api/import", { token, body: { dry_run: false, data: exp.j } })
const back = await call("GET", `/api/collections/vouchers/records/${ownId}`, { token })
check("import restores the voucher with the same id and fields", imp.s === 200 && back.s === 200 && back.j.store === exportedOwn.store && back.j.balance === exportedOwn.balance && back.j.owner === userA, JSON.stringify([imp.j, back.j]))
check("import restores usage history", (await call("GET", `/api/collections/voucher_usage/records?filter=${encodeURIComponent(`voucher="${ownId}"`)}`, { token })).j.totalItems === 1)
check("import rebuilds the deadline through the hooks", (await deadlinesOf(ownId)).length === 1)
imp = await call("POST", "/api/import", { token, body: { dry_run: false, data: exp.j } })
check("re-import creates nothing (idempotent)", imp.s === 200 && imp.j.created.vouchers === 0 && imp.j.created.voucher_usage === 0)
const badExport = { ...exp.j, vouchers: [{ ...exportedOwn, id: "zzzzzzzzzzzzzzz", currency: "XXX" }] }
imp = await call("POST", "/api/import", { token, body: { dry_run: false, data: badExport } })
check("invalid import rejected with errors and nothing written", imp.s === 400 && imp.j.errors.length === 1 && (await call("GET", "/api/collections/vouchers/records/zzzzzzzzzzzzzzz", { token })).s === 404, JSON.stringify(imp.j))
check("import requires login", (await call("POST", "/api/import", { body: { data: exp.j } })).s === 401)

// --- alert rules
const rulesList = (await call("GET", "/api/collections/alert_rules/records", { token })).j?.items || []
const vrule = rulesList.find((r) => r.kind === "voucher_expiry")
check("alert rules readable, voucher default 14/7/1", JSON.stringify(vrule?.thresholds) === "[14,7,1]", JSON.stringify(vrule))
check("alert rule thresholds editable", (await call("PATCH", `/api/collections/alert_rules/records/${vrule.id}`, { token, body: { thresholds: [10, 2] } })).j?.thresholds?.join() === "10,2")
check("alert rule kind not editable", (await call("PATCH", `/api/collections/alert_rules/records/${vrule.id}`, { token, body: { kind: "warranty_end" } })).s >= 400)
check("alert rules can't be created", (await call("POST", "/api/collections/alert_rules/records", { token, body: { kind: "voucher_expiry", thresholds: [1], enabled: true } })).s >= 400)
await call("PATCH", `/api/collections/alert_rules/records/${vrule.id}`, { token, body: { thresholds: [14, 7, 1] } })

// --- extraction routing + quota (raise the IP rate limit first so only the quota can say 429)
const settingsAdm = (await call("GET", "/api/settings", { token: admin })).j
const raised = settingsAdm.rateLimits.rules.map((r) => (r.label.includes("extract") ? { ...r, maxRequests: 1000 } : r))
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: { ...settingsAdm.rateLimits, rules: raised } } })
check("extract: documents are never sent to AI", (await call("POST", "/api/extract", { token, body: { module: "document", media_type: "image/jpeg", data: "AAAA" } })).s === 400)
check("extract: unknown module rejected", (await call("POST", "/api/extract", { token, body: { module: "warranty", media_type: "image/jpeg", data: "AAAA" } })).s === 400)
const ex = await call("POST", "/api/extract", { token, body: { module: "auto", media_type: "image/png", data: "AAAA" } })
check("extract: auto resolves to voucher, new shape plus legacy key", ex.s === 200 && ex.j.module === "voucher" && ex.j.items?.[0]?.media === "image/png" && Array.isArray(ex.j.vouchers), JSON.stringify(ex.j))
let quota = (await call("GET", "/api/settings/bulk-mode", { token })).j
check("quota reports used/cap", quota.cap > 0 && quota.used >= 1 && quota.until === "", JSON.stringify(quota))
const extractOnce = () => call("POST", "/api/extract", { token, body: { media_type: "image/png", data: "AAAA" } })
let r429
for (let i = quota.used; i <= quota.cap; i++) r429 = await extractOnce()
check(`quota: 429 after the daily cap (${quota.cap})`, r429.s === 429 && /מכסה/.test(r429.j?.message || ""), JSON.stringify(r429))
const bulk = await call("POST", "/api/settings/bulk-mode", { token })
check("bulk mode raises the cap for 24h", bulk.s === 200 && bulk.j.cap > quota.cap && bulk.j.until > new Date().toISOString().replace("T", " "), JSON.stringify(bulk.j))
check("bulk mode: extraction allowed again", (await extractOnce()).s === 200)
quota = (await call("GET", "/api/settings/bulk-mode", { token })).j
for (let i = quota.used; i <= quota.cap; i++) r429 = await extractOnce()
check(`bulk mode: 429 after the raised cap (${quota.cap})`, r429.s === 429)
check("bulk mode is per user (B unaffected)", (await call("GET", "/api/settings/bulk-mode", { token: tokenB })).j.until === "")
await call("POST", "/api/collections/quota_overrides/records", { token: admin, body: { user: userB, cap: 999, until: "2020-01-01 00:00:00.000Z" } })
const qB = (await call("GET", "/api/settings/bulk-mode", { token: tokenB })).j
check("expired bulk mode no longer applies", qB.until === "" && qB.cap < 999, JSON.stringify(qB))
check("quota tables not readable by users", (await call("GET", "/api/collections/usage_counters/records", { token })).s === 403 && (await call("GET", "/api/collections/quota_overrides/records", { token })).s === 403)
check("bulk mode requires login", (await call("POST", "/api/settings/bulk-mode")).s === 401)
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: settingsAdm.rateLimits } })
await call("DELETE", `/api/collections/vouchers/records/${ownId}`, { token })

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
