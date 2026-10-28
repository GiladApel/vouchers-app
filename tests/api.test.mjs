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
// A plays Gilad: the admin.
await call("PATCH", `/api/collections/users/records/${mk.j.id}`, { token: admin, body: { is_admin: true } })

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
// The digest feed as one row per (recipient, item); dueFor keeps one recipient's rows (default: A).
const dueRows = async (day, qs = "") => (await internal("GET", `/api/internal/alerts/due?today=${day}${qs}`)).j.digests.flatMap((d) => d.items.map((i) => ({ ...i, user: d.user, email: d.email })))
const dueFor = async (day, qs = "", who = ok.j.record.id) => (await dueRows(day, qs)).filter((r) => r.user === who)
const ackRows = (rows) => internal("POST", "/api/internal/alerts/ack", { items: rows.map((i) => ({ deadline_id: i.deadline_id, threshold: i.threshold, user: i.user })) })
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

let due = await dueFor(today)
let m = byStore(due)
check("due: thresholds 14/14/7/7/1/1 and nothing else",
  Object.keys(m).sort().join() === "d0,d1,d10,d14,d3,d7" &&
  [m.d14.threshold, m.d10.threshold, m.d7.threshold, m.d3.threshold, m.d1.threshold, m.d0.threshold].join() === "14,14,7,7,1,1",
  JSON.stringify(due.map((i) => [i.title, i.threshold])))
check("due: days_left and fields", m.d3.days_left === 3 && m.d0.days_left === 0 && m.d7.amount === 100 && m.d7.due_date === plus(7).slice(0, 10) && m.d7.currency === "ILS" && m.d7.kind === "voucher_expiry" && m.d7.item_type === "voucher" && m.d7.item_id === av.d7 && m.d7.visibility === "shared" && /^[a-z0-9]{15}$/.test(m.d7.owner), JSON.stringify(m.d7))

const ackBody = due
check("ack returns 204", (await ackRows(ackBody)).s === 204)
due = await dueFor(today)
check("after ack nothing is due again", due.length === 0, JSON.stringify(due.map((i) => i.title)))
check("duplicate ack is harmless", (await ackRows(ackBody)).s === 204)

const tomorrow = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10)
due = await dueFor(tomorrow)
check("next day: everything already alerted stays quiet", due.length === 0, JSON.stringify(due.map((i) => i.title)))

const in3 = new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(0, 10)
due = await dueFor(in3)
m = byStore(due)
check("+3 days: d10 escalates 14->7, d3 escalates 7->1, the rest stay quiet",
  Object.keys(m).sort().join() === "d10,d3" && m.d10.threshold === 7 && m.d3.threshold === 1,
  JSON.stringify(due.map((i) => [i.title, i.threshold])))
check("bad ack body rejected", (await internal("POST", "/api/internal/alerts/ack", { items: "x" })).s === 400)
for (const id of Object.values(av)) await call("DELETE", `/api/collections/vouchers/records/${id}`, { token })
check("deleting vouchers removes their deadlines", (await dueFor(today)).length === 0)

// ===================== Phase 0: shared layer =====================
const USER_B = { email: "b@test.local", password: "UserBPassw0rd!x" }
const USER_C = { email: "c@test.local", password: "UserCPassw0rd!x" }
// A was created without a household, so it got its own; B joins A's household, C gets a separate one.
const hhOfA = (await call("GET", `/api/collections/users/records/${ok.j.record.id}`, { token: admin })).j.household
const mkB = await call("POST", "/api/collections/users/records", {
  token: admin, body: { email: USER_B.email, password: USER_B.password, passwordConfirm: USER_B.password, household: hhOfA },
})
const mkC = await call("POST", "/api/collections/users/records", {
  token: admin, body: { email: USER_C.email, password: USER_C.password, passwordConfirm: USER_C.password },
})
check("third user (own household) created", mkC.s === 200, JSON.stringify(mkC.j))
check("second user created", mkB.s === 200, JSON.stringify(mkB.j))
await new Promise((r) => setTimeout(r, 11000)) // auth rate limit (3 per 10s)
const tokenB = (await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER_B.email, password: USER_B.password } })).j?.token
check("second user can log in", Boolean(tokenB))
const tokenC = (await call("POST", "/api/collections/users/auth-with-password", { body: { identity: USER_C.email, password: USER_C.password } })).j?.token
const userC = mkC.j.id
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

// --- private items (visibility rule is on since M2)
{
  const priv = (await call("POST", "/api/collections/vouchers/records", {
    token, body: { store: "private-a", currency: "ILS", balance: 10, visibility: "private", expires_at: plus(2) },
  })).j
  const listPB = await call("GET", "/api/collections/vouchers/records?perPage=500", { token: tokenB })
  check("privacy: B can't list A's private voucher", !listPB.j?.items?.some((v) => v.id === priv.id))
  check("privacy: B can't view A's private voucher", (await call("GET", `/api/collections/vouchers/records/${priv.id}`, { token: tokenB })).s === 404)
  check("privacy: B can't see A's private deadline", (await deadlinesOf(priv.id, tokenB)).length === 0)
  // A is the admin, so A's private items do reach the (admin's) daily email; covered in the M2 block.
  check("privacy: not in B's export", !(await call("GET", "/api/export", { token: tokenB })).j.vouchers.some((v) => v.id === priv.id))
  const home = await call("GET", "/api/home", { token: tokenB })
  if (home.s === 200 && home.j && typeof home.j === "object") check("privacy: not on B's home screen", !JSON.stringify(home.j).includes(priv.id))
  check("privacy: A still sees own private voucher", (await call("GET", `/api/collections/vouchers/records/${priv.id}`, { token })).s === 200)
  await call("DELETE", `/api/collections/vouchers/records/${priv.id}`, { token })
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

// ===================== Phase 1: warranties =====================
const WCOL = "/api/collections/warranties/records"
const wRules = (await call("GET", "/api/collections/alert_rules/records", { token })).j.items.filter((r) => ["warranty_end", "return_window"].includes(r.kind))
check("migration muted the warranty alert rules (tab dropped)", wRules.length === 2 && wRules.every((r) => r.enabled === false), JSON.stringify(wRules))
for (const r of wRules) await call("PATCH", `/api/collections/alert_rules/records/${r.id}`, { token, body: { enabled: true } })
const rlSettings = (await call("GET", "/api/settings", { token: admin })).j
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: { ...rlSettings.rateLimits, rules: rlSettings.rateLimits.rules.map((r) => (/import|export/.test(r.label) ? { ...r, maxRequests: 1000 } : r)) } } })
const day = (n) => plus(n).slice(0, 10)
const mkw = async (product, extra = {}) =>
  (await call("POST", WCOL, { token, body: { product, currency: "ILS", price: 250, purchase_date: plus(-10), ...extra } })).j
check("anon list warranties blocked", [403].includes((await call("GET", WCOL)).s) || (await call("GET", WCOL)).j?.items?.length === 0)
check("anon create warranty blocked", (await call("POST", WCOL, { body: { product: "x" } })).s >= 400)

const wform = new FormData()
for (const [k, v] of Object.entries({ product: "מקרר", store: "מחסני חשמל", price: "3200", currency: "ILS", warranty_end: plus(200), return_end: plus(10), serial: "SN-1", owner: userB })) wform.append(k, v)
wform.append("image", new Blob([png], { type: "image/png" }), "r.png")
wform.append("extraction", JSON.stringify({ product: "מקרר" }))
const w1 = await call("POST", WCOL, { token, form: wform })
check("warranty: create with receipt image", w1.s === 200 && w1.j.product === "מקרר", JSON.stringify(w1.j))
check("warranty: owner forced to the session user, visibility shared", w1.j.owner === userA && w1.j.visibility === "shared", JSON.stringify(w1.j))
check("warranty: owner can't be changed", (await call("PATCH", `${WCOL}/${w1.j.id}`, { token, body: { owner: userB } })).s >= 400)
const badW = new FormData(); badW.append("product", "x"); badW.append("image", new Blob(["hi"], { type: "text/plain" }), "x.txt")
check("warranty: non-image upload rejected", (await call("POST", WCOL, { token, form: badW })).s === 400)
check("warranty: product required", (await call("POST", WCOL, { token, body: { currency: "ILS" } })).s === 400)
check("warranty: receipt file is protected", (await call("GET", `/api/files/warranties/${w1.j.id}/${w1.j.image}`)).s === 404)
const wft = (await call("POST", "/api/files/token", { token })).j.token
check("warranty: receipt served with a token", (await fetch(B + `/api/files/warranties/${w1.j.id}/${w1.j.image}?token=${wft}`)).status === 200)

let wd = await deadlinesOf(w1.j.id)
const wk = Object.fromEntries(wd.map((d) => [d.kind, d]))
check("warranty: two deadlines (warranty_end + return_window)", wd.length === 2 && wk.warranty_end && wk.return_window, JSON.stringify(wd))
check("warranty: deadline fields", wk.warranty_end.due_date.slice(0, 10) === day(200) && wk.return_window.due_date.slice(0, 10) === day(10) && wk.return_window.title === "מקרר" && wk.return_window.amount === 3200 && wk.return_window.status === "open" && wk.return_window.item_type === "warranty" && wk.return_window.owner === userA, JSON.stringify(wd))
check("warranty: user B sees it and its deadlines", (await call("GET", `${WCOL}/${w1.j.id}`, { token: tokenB })).s === 200 && (await deadlinesOf(w1.j.id, tokenB)).length === 2)

await call("PATCH", `${WCOL}/${w1.j.id}`, { token, body: { return_end: "" } })
wd = await deadlinesOf(w1.j.id)
check("warranty: clearing return_end removes only that deadline", wd.length === 1 && wd[0].kind === "warranty_end")
await call("PATCH", `${WCOL}/${w1.j.id}`, { token, body: { return_end: plus(10), product: "מקרר 2" } })
wd = await deadlinesOf(w1.j.id)
check("warranty: edits resync the deadlines", wd.length === 2 && wd.every((d) => d.title === "מקרר 2"))
await call("PATCH", `${WCOL}/${w1.j.id}`, { token, body: { archived: true } })
check("warranty: archived -> both deadlines done", (await deadlinesOf(w1.j.id)).every((d) => d.status === "done"))
check("warranty: archived items don't alert", !(await dueFor(today)).some((i) => i.item_id === w1.j.id))
await call("PATCH", `${WCOL}/${w1.j.id}`, { token, body: { archived: false } })
check("warranty: unarchived -> deadlines open", (await deadlinesOf(w1.j.id)).every((d) => d.status === "open"))

// Alert thresholds from alert_rules: warranty_end [30,7], return_window [5,1]
const wa = {
  end20: await mkw("end20", { warranty_end: plus(20) }),
  end6: await mkw("end6", { warranty_end: plus(6) }),
  end60: await mkw("end60", { warranty_end: plus(60) }),
  ret4: await mkw("ret4", { return_end: plus(4) }),
  ret1: await mkw("ret1", { return_end: plus(1) }),
  ret9: await mkw("ret9", { return_end: plus(9) }),
}
let wdue = await dueFor(today)
m = byStore(wdue)
check("warranty alerts: 30/7 for warranty_end, 5/1 for return_window, nothing outside",
  ["end20", "end6", "ret4", "ret1"].every((k) => m[k]) && !m.end60 && !m.ret9 && [m.end20.threshold, m.end6.threshold, m.ret4.threshold, m.ret1.threshold].join() === "30,7,5,1",
  JSON.stringify(wdue.map((i) => [i.title, i.kind, i.threshold])))
check("warranty alerts: kinds and item type", m.end20.kind === "warranty_end" && m.ret4.kind === "return_window" && m.ret4.item_type === "warranty" && m.ret4.amount === 250)
await ackRows(wdue)
check("warranty alerts: nothing repeats after ack", !(await dueFor(today)).some((i) => i.item_type === "warranty"))
const w3 = new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(0, 10)
wdue = await dueFor(w3)
m = byStore(wdue)
check("warranty alerts: 3 days later only ret4 escalates 5->1", wdue.filter((i) => i.item_type === "warranty").map((i) => `${i.title}:${i.threshold}`).join() === "ret4:1", JSON.stringify(wdue.map((i) => [i.title, i.threshold])))

// export / import round trip with warranties
const wexp = await call("GET", "/api/export", { token })
check("export includes warranties", wexp.s === 200 && Array.isArray(wexp.j.warranties) && wexp.j.warranties.some((x) => x.id === w1.j.id))
const w1Saved = (await call("GET", `${WCOL}/${w1.j.id}`, { token })).j
await call("DELETE", `${WCOL}/${w1.j.id}`, { token })
check("deleting a warranty removes both deadlines", (await deadlinesOf(w1.j.id)).length === 0)
let wimp = await call("POST", "/api/import", { token, body: { dry_run: true, data: wexp.j } })
check("import dry run: would recreate only the deleted warranty", wimp.s === 200 && wimp.j.created.warranties === 1 && wimp.j.skipped_existing.warranties === wexp.j.warranties.length - 1, JSON.stringify(wimp.j))
wimp = await call("POST", "/api/import", { token, body: { dry_run: false, data: wexp.j } })
const wback = (await call("GET", `${WCOL}/${w1.j.id}`, { token })).j
check("import restores the warranty with the same id and fields", wimp.s === 200 && wback.product === w1Saved.product && wback.price === 3200 && wback.warranty_end === w1Saved.warranty_end && wback.owner === userA, JSON.stringify([wimp.j, wback]))
check("import rebuilds the warranty deadlines", (await deadlinesOf(w1.j.id)).length === 2)
const badWE = { ...wexp.j, warranties: [{ ...w1Saved, id: "zzzzzzzzzzzzzzy", currency: "XXX" }] }
wimp = await call("POST", "/api/import", { token, body: { dry_run: false, data: badWE } })
check("invalid warranty import rejected", wimp.s === 400 && wimp.j.errors.length === 1)

const wstats = (await internal("GET", "/api/internal/stats")).j
const wrs = await internal("POST", "/api/internal/deadlines/resync")
const wstats2 = (await internal("GET", "/api/internal/stats")).j
check("resync with warranties is a no-op", wrs.j.orphans === 0 && wstats.deadlines === wstats2.deadlines && wstats.warranties === wstats2.warranties && wstats.warranties >= 7, JSON.stringify([wrs.j, wstats, wstats2]))

{
  const pw = await mkw("private-w", { visibility: "private", warranty_end: plus(5) })
  check("privacy: B can't view A's private warranty", (await call("GET", `${WCOL}/${pw.id}`, { token: tokenB })).s === 404)
  check("privacy: B can't see its deadlines", (await deadlinesOf(pw.id, tokenB)).length === 0)
  check("privacy: not in B's export", !(await call("GET", "/api/export", { token: tokenB })).j.warranties.some((x) => x.id === pw.id))
  await call("DELETE", `${WCOL}/${pw.id}`, { token })
}
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: rlSettings.rateLimits } })
for (const r of wRules) await call("PATCH", `/api/collections/alert_rules/records/${r.id}`, { token, body: { enabled: false } })
for (const id of [w1.j.id, ...Object.values(wa)]) await call("DELETE", `${WCOL}/${id}`, { token })
check("deleting warranties leaves no deadlines behind", (await dueFor(today)).every((i) => i.item_type !== "warranty"))

// ===================== Phase 2: subscriptions =====================
const SCOL = "/api/collections/subscriptions/records"
const mks = async (service, extra = {}) =>
  (await call("POST", SCOL, { token, body: { service, amount: 50, currency: "ILS", cycle: "monthly", status: "active", ...extra } })).j
check("anon list subscriptions blocked", (await call("GET", SCOL)).j?.items?.length === 0 || (await call("GET", SCOL)).s === 403)
check("anon create subscription blocked", (await call("POST", SCOL, { body: { service: "x", amount: 1, cycle: "monthly", status: "active" } })).s >= 400)
check("subscription: amount, cycle and status required", (await call("POST", SCOL, { token, body: { service: "x" } })).s === 400)
const s1 = await mks("Netflix.com Ltd", { owner: userB, next_billing: plus(40) })
check("subscription: owner forced to the session user, visibility shared", s1.owner === userA && s1.visibility === "shared", JSON.stringify(s1))
check("subscription: service_key normalised by the hook", s1.service_key === "netflix", JSON.stringify(s1))
check("subscription: Hebrew alias maps to the same key", (await mks("נטפליקס")).service_key === "netflix")
await call("PATCH", `${SCOL}/${s1.id}`, { token, body: { service: "Spotify AB" } })
check("subscription: key follows the service name", (await call("GET", `${SCOL}/${s1.id}`, { token })).j.service_key === "spotifyab")
check("subscription: owner can't be changed", (await call("PATCH", `${SCOL}/${s1.id}`, { token, body: { owner: userB } })).s >= 400)
check("subscription: user B sees it", (await call("GET", `${SCOL}/${s1.id}`, { token: tokenB })).s === 200)
check("subscription: monthly cycle has no alert deadline", (await deadlinesOf(s1.id)).length === 0)

const y1 = await mks("Yearly6", { cycle: "yearly", amount: 400, next_billing: plus(6) })
const y2 = await mks("Yearly20", { cycle: "yearly", next_billing: plus(20) })
const y3 = await mks("YearlyPaused", { cycle: "yearly", next_billing: plus(3), status: "paused" })
let sd = await deadlinesOf(y1.id)
check("subscription: yearly active gets a subscription_billing deadline", sd.length === 1 && sd[0].kind === "subscription_billing" && sd[0].status === "open" && sd[0].amount === 400 && sd[0].title === "Yearly6" && sd[0].due_date.slice(0, 10) === plus(6).slice(0, 10), JSON.stringify(sd))
check("subscription: paused yearly deadline is done", (await deadlinesOf(y3.id))[0]?.status === "done")
let sdue = (await dueFor(today)).filter((i) => i.item_type === "subscription")
check("subscription alerts: 7 days before, only the near yearly one", sdue.length === 1 && sdue[0].title === "Yearly6" && sdue[0].threshold === 7, JSON.stringify(sdue))
await call("PATCH", `${SCOL}/${y1.id}`, { token, body: { status: "cancelled" } })
check("subscription: cancelled stops alerting", (await dueFor(today)).every((i) => i.item_type !== "subscription"))
await call("PATCH", `${SCOL}/${y1.id}`, { token, body: { status: "active", cycle: "monthly" } })
check("subscription: switching to monthly removes the deadline", (await deadlinesOf(y1.id)).length === 0)

// Daily roll-forward
const r1 = await mks("Rolls", { next_billing: plus(-40) })
const r2 = await mks("RollsYearly", { cycle: "yearly", next_billing: plus(-10) })
const r3 = await mks("RollsPaused", { status: "paused", next_billing: plus(-40) })
const r4 = await mks("RollsFuture", { next_billing: plus(5) })
const rolled = await internal("POST", `/api/internal/subscriptions/roll?today=${today}`)
const rr = async (x) => (await call("GET", `${SCOL}/${x.id}`, { token })).j.next_billing.slice(0, 10)
const r1d = await rr(r1)
check("roll: monthly subscription moves to the next future billing date", rolled.s === 200 && rolled.j.rolled >= 2 && r1d >= today && r1d <= plus(31).slice(0, 10), JSON.stringify([rolled.j, r1d]))
const nextYear = String(Number(plus(-10).slice(0, 4)) + 1) + plus(-10).slice(4, 10)
check("roll: yearly moves one year", (await rr(r2)) === nextYear, `${await rr(r2)} vs ${nextYear}`)
check("roll: paused and future ones are untouched", (await rr(r3)) === plus(-40).slice(0, 10) && (await rr(r4)) === plus(5).slice(0, 10))
check("roll: needs the secret", (await fetch(B + "/api/internal/subscriptions/roll", { method: "POST" })).status === 401)

// Export / import round trip
const rlSettings2 = (await call("GET", "/api/settings", { token: admin })).j
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: { ...rlSettings2.rateLimits, rules: rlSettings2.rateLimits.rules.map((r) => (/import|export/.test(r.label) ? { ...r, maxRequests: 1000 } : r)) } } })
const sexp = await call("GET", "/api/export", { token })
check("export includes subscriptions", sexp.s === 200 && sexp.j.subscriptions.some((x) => x.id === y2.id))
const y2Saved = (await call("GET", `${SCOL}/${y2.id}`, { token })).j
await call("DELETE", `${SCOL}/${y2.id}`, { token })
check("deleting a subscription removes its deadline", (await deadlinesOf(y2.id)).length === 0)
let simp = await call("POST", "/api/import", { token, body: { dry_run: false, data: sexp.j } })
const sback = (await call("GET", `${SCOL}/${y2.id}`, { token })).j
check("import restores the subscription with its key and deadline", simp.s === 200 && simp.j.created.subscriptions === 1 && sback.service === "Yearly20" && sback.service_key === "yearly20" && sback.owner === userA && (await deadlinesOf(y2.id)).length === 1, JSON.stringify([simp.j, sback]))
simp = await call("POST", "/api/import", { token, body: { dry_run: false, data: { ...sexp.j, subscriptions: [{ ...y2Saved, id: "zzzzzzzzzzzzzzx", cycle: "daily" }] } } })
check("invalid subscription import rejected", simp.s === 400 && simp.j.errors.length === 1)
const sst = (await internal("GET", "/api/internal/stats")).j
const srs = await internal("POST", "/api/internal/deadlines/resync")
const sst2 = (await internal("GET", "/api/internal/stats")).j
check("resync with subscriptions is a no-op", srs.j.orphans === 0 && sst.deadlines === sst2.deadlines && sst.subscriptions === sst2.subscriptions && sst.subscriptions >= 8, JSON.stringify([srs.j, sst, sst2]))
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: rlSettings2.rateLimits } })
for (const x of (await call("GET", `${SCOL}?perPage=200`, { token })).j.items) await call("DELETE", `${SCOL}/${x.id}`, { token })
check("deleting subscriptions leaves no deadlines behind", (await dueFor(today)).every((i) => i.item_type !== "subscription"))

// ===================== Phase 3: documents (manual only, never AI) =====================
const DCOL = "/api/collections/documents/records"
const mkd = async (title, extra = {}, withFile = true) => {
  const f = new FormData()
  f.append("title", title)
  for (const [k, v] of Object.entries(extra)) f.append(k, v)
  if (withFile) f.append("file", new Blob([png], { type: "image/png" }), "doc.png")
  return call("POST", DCOL, { token, form: f })
}
check("anon list documents blocked", (await call("GET", DCOL)).j?.items?.length === 0 || (await call("GET", DCOL)).s === 403)
check("anon create document blocked", (await call("POST", DCOL, { body: { title: "x" } })).s >= 400)
check("document: file is required", (await mkd("no file", {}, false)).s === 400)
const badDoc = new FormData(); badDoc.append("title", "x"); badDoc.append("file", new Blob(["hi"], { type: "text/plain" }), "x.txt")
check("document: non-image/pdf upload rejected", (await call("POST", DCOL, { token, form: badDoc })).s === 400)
const noTitle = new FormData(); noTitle.append("file", new Blob([png], { type: "image/png" }), "x.png")
check("document: title is required", (await call("POST", DCOL, { token, form: noTitle })).s === 400)
const dc1 = await mkd("דרכון", { doc_type: "passport", issuer: "משרד הפנים", expiry_date: plus(50), notes: "מספר 123", owner: userB })
check("document: created, owner forced to the session user, shared", dc1.s === 200 && dc1.j.owner === userA && dc1.j.visibility === "shared" && dc1.j.doc_type === "passport", JSON.stringify(dc1.j))
check("document: owner can't be changed", (await call("PATCH", `${DCOL}/${dc1.j.id}`, { token, body: { owner: userB } })).s >= 400)
check("document: file is protected", (await call("GET", `/api/files/documents/${dc1.j.id}/${dc1.j.file}`)).s === 404)
const dft = (await call("POST", "/api/files/token", { token })).j.token
check("document: file served with a token", (await fetch(B + `/api/files/documents/${dc1.j.id}/${dc1.j.file}?token=${dft}`)).status === 200)
check("document: user B sees it", (await call("GET", `${DCOL}/${dc1.j.id}`, { token: tokenB })).s === 200)
let dd = await deadlinesOf(dc1.j.id)
check("document: expiry becomes a document_expiry deadline", dd.length === 1 && dd[0].kind === "document_expiry" && dd[0].item_type === "document" && dd[0].title === "דרכון" && dd[0].status === "open" && dd[0].due_date.slice(0, 10) === plus(50).slice(0, 10), JSON.stringify(dd))
const dc2 = await mkd("ביטוח", { expiry_date: plus(25) })
const dc3 = await mkd("חוזה", { expiry_date: plus(5) })
const dc4 = await mkd("רחוק", { expiry_date: plus(100) })
const dc5 = await mkd("בלי תוקף")
check("document: no expiry -> no deadline", (await deadlinesOf(dc5.j.id)).length === 0)
let ddue = (await dueFor(today)).filter((i) => i.item_type === "document")
const dm = Object.fromEntries(ddue.map((i) => [i.title, i.threshold]))
check("document alerts: 60/30/7 thresholds, nothing for far or undated", dm["דרכון"] === 60 && dm["ביטוח"] === 30 && dm["חוזה"] === 7 && !dm["רחוק"] && !dm["בלי תוקף"], JSON.stringify(ddue.map((i) => [i.title, i.threshold])))
await ackRows(ddue)
check("document alerts: nothing repeats after ack", (await dueFor(today)).every((i) => i.item_type !== "document"))
await call("PATCH", `${DCOL}/${dc1.j.id}`, { token, body: { archived: true } })
check("document: archived -> deadline done", (await deadlinesOf(dc1.j.id))[0]?.status === "done")
await call("PATCH", `${DCOL}/${dc1.j.id}`, { token, body: { archived: false, expiry_date: plus(300) } })
check("document: expiry edit moves the deadline", (await deadlinesOf(dc1.j.id))[0]?.due_date.slice(0, 10) === plus(300).slice(0, 10))
// several files per document (both sides of an ID, a contract plus its annex): add, reorder, remove one
const multi = new FormData()
multi.append("title", "ת.ז.")
for (const n of ["front.png", "back.png"]) multi.append("file", new Blob([png], { type: "image/png" }), n)
const dmul = await call("POST", DCOL, { token, form: multi })
check("document: several files in one document", dmul.s === 200 && dmul.j.file.length === 2, JSON.stringify(dmul.j))
const addOne = new FormData()
addOne.append("file+", new Blob(["%PDF-1.4\n%test\n"], { type: "application/pdf" }), "annex.pdf")
const dadd = await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, form: addOne })
check("document: a file can be added later, PDF too", dadd.s === 200 && dadd.j.file.length === 3 && dadd.j.file[2].endsWith(".pdf"), JSON.stringify(dadd.j))
const reversed = [...dadd.j.file].reverse()
check("document: files can be reordered", (await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, body: { file: reversed } })).j?.file.join() === reversed.join())
const drm = await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, body: { "file-": [reversed[0]] } })
check("document: one file can be removed, the rest stay in order", drm.s === 200 && drm.j.file.join() === reversed.slice(1).join(), JSON.stringify(drm.j))
check("document: the last file can't be removed", (await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, body: { "file-": drm.j.file } })).s === 400)
check("document: every file is protected and served with a token", (await call("GET", `/api/files/documents/${dmul.j.id}/${drm.j.file[1]}`)).s === 404 && (await fetch(B + `/api/files/documents/${dmul.j.id}/${drm.j.file[1]}?token=${dft}`)).status === 200)
check("document: the grid thumbnail is served with a token", (await fetch(B + `/api/files/documents/${dmul.j.id}/${drm.j.file[1]}?thumb=400x400&token=${dft}`)).status === 200)
const titled = await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, body: { file_titles: { [drm.j.file[0]]: "צד אחורי", [drm.j.file[1]]: "צד קדמי" } } })
check("document: each file can have a title", titled.s === 200 && titled.j.file_titles[drm.j.file[1]] === "צד קדמי", JSON.stringify(titled.j))
const reordered = await call("PATCH", `${DCOL}/${dmul.j.id}`, { token, body: { file: [...drm.j.file].reverse() } })
check("document: titles stay with their files after reordering", reordered.j.file[0] === drm.j.file[1] && reordered.j.file_titles[reordered.j.file[0]] === "צד קדמי")
check("document: B in the same household sees the titles", (await call("GET", `${DCOL}/${dmul.j.id}`, { token: tokenB })).j?.file_titles?.[drm.j.file[0]] === "צד אחורי")
const eleven = new FormData()
eleven.append("title", "too many")
for (let i = 0; i < 11; i++) eleven.append("file", new Blob([png], { type: "image/png" }), `p${i}.png`)
check("document: at most 10 files", (await call("POST", DCOL, { token, form: eleven })).s === 400)
await call("DELETE", `${DCOL}/${dmul.j.id}`, { token })
const dexp = await call("GET", "/api/export", { token })
check("export lists documents as metadata only (no file name)", dexp.s === 200 && dexp.j.documents.some((x) => x.id === dc1.j.id && x.title === "דרכון" && !(x.file && x.file.length)))
const dimp = await call("POST", "/api/import", { token, body: { dry_run: true, data: dexp.j } })
check("import ignores documents (files are not in the JSON)", dimp.s === 200 && dimp.j.created.documents === undefined, JSON.stringify(dimp.j))
await call("DELETE", `${DCOL}/${dc1.j.id}`, { token })
check("deleting a document removes its deadline", (await deadlinesOf(dc1.j.id)).length === 0)
const dst = (await internal("GET", "/api/internal/stats")).j
check("stats count documents", dst.documents === 4, JSON.stringify(dst))
await internal("POST", "/api/internal/deadlines/resync")
check("resync with documents is a no-op", (await internal("GET", "/api/internal/stats")).j.deadlines === dst.deadlines)
for (const x of (await call("GET", `${DCOL}?perPage=200`, { token })).j.items) await call("DELETE", `${DCOL}/${x.id}`, { token })
check("deleting documents leaves no deadlines behind", (await dueFor(today)).every((i) => i.item_type !== "document"))
// Documents must never reach the AI route, directly or through auto-detect (user B, so the quota test is unaffected).
check("extract: the document module is refused", (await call("POST", "/api/extract", { token: tokenB, body: { module: "document", media_type: "image/png", data: "AAAA" } })).s === 400)
const autoDoc = await call("POST", "/api/extract", { token: tokenB, body: { module: "auto", media_type: "image/png", data: "DOCUAAAA" } })
check("extract: auto-detect can't return document even if the classifier says so", autoDoc.s === 502 && !autoDoc.j.items && autoDoc.j.module !== "document", JSON.stringify(autoDoc.j))

// ===================== Phase 4: home screen, snooze / dismiss =====================
check("home requires login", (await call("GET", "/api/home")).s === 401)
check("snooze requires login", (await call("POST", "/api/deadlines/abc/snooze", { body: { days: 1 } })).s === 401)
const hv = {
  soon: (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "H-soon", currency: "ILS", amount: 100, balance: 100, expires_at: plus(3) } })).j,
  far: (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "H-far", currency: "ILS", amount: 100, balance: 70, expires_at: plus(100) } })).j,
  used: (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "H-used", currency: "ILS", amount: 100, balance: 100, marked_used: true, expires_at: plus(4) } })).j,
  gone: (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "H-expired", currency: "ILS", amount: 100, balance: 100, expires_at: plus(-20) } })).j,
  usd: (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "H-usd", currency: "USD", amount: 50, balance: 50 } })).j,
}
const hs = {
  yearly: await mks("H-yearly", { cycle: "yearly", amount: 400, next_billing: plus(10) }),
  m1: await mks("H-m1", { amount: 50 }),
  m2: await mks("H-m2", { amount: 30, status: "paused" }),
  dup1: await mks("Dupli Inc", { amount: 11 }),
  dup2: await mks("Dupli", { amount: 12 }),
}
const hd = {
  doc: (await mkd("H-doc", { expiry_date: plus(20) })).j,
  overdue: (await mkd("H-overdue", { expiry_date: plus(-3) })).j,
  stale: (await mkd("H-stale", { expiry_date: plus(-10) })).j,
}
const hw = await mkw("H-warranty", { warranty_end: plus(2), return_end: plus(1) })
let homeData = (await call("GET", "/api/home", { token })).j
const att = (h) => h.attention.map((a) => a.title)
check("home: attention lists vouchers, subscriptions and documents with scores", ["H-soon", "H-yearly", "H-doc", "H-overdue"].every((t) => att(homeData).includes(t)), JSON.stringify(att(homeData)))
check("home: far-off, used, expired and stale-overdue items are left out", ["H-far", "H-used", "H-expired", "H-stale"].every((t) => !att(homeData).includes(t)), JSON.stringify(att(homeData)))
check("home: warranties never appear (their tab was dropped)", !att(homeData).includes("H-warranty") && !homeData.attention.some((a) => a.item_type === "warranty"))
check("home: overdue-but-open first, then by urgency", att(homeData)[0] === "H-overdue" && att(homeData).indexOf("H-soon") < att(homeData).indexOf("H-yearly") && att(homeData).indexOf("H-yearly") < att(homeData).indexOf("H-doc"), JSON.stringify(att(homeData)))
const hsoon = homeData.attention.find((a) => a.title === "H-soon")
check("home: item fields and score = weight / (days + 1)", hsoon.days_left === 3 && hsoon.kind === "voucher_expiry" && hsoon.item_id === hv.soon.id && hsoon.amount === 100 && hsoon.score === 0.5 && homeData.attention.find((a) => a.title === "H-overdue").days_left === -3, JSON.stringify(hsoon))
const allV = (await call("GET", "/api/collections/vouchers/records?perPage=500", { token })).j.items
const expectBalance = (cur) => Math.round(allV.filter((v) => !v.marked_used && v.balance > 0 && (!v.expires_at || v.expires_at.slice(0, 10) >= today) && v.currency === cur).reduce((n, v) => n + v.balance, 0) * 100) / 100
check("home: voucher balance counts only open, unexpired vouchers, per currency", homeData.totals.voucher_balance.ILS === expectBalance("ILS") && homeData.totals.voucher_balance.USD === 50, JSON.stringify([homeData.totals, expectBalance("ILS")]))
const allS = (await call("GET", `${SCOL}?perPage=500`, { token })).j.items
const expectMonthly = Math.round(allS.filter((s) => s.status === "active").reduce((n, s) => n + s.amount * { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12 }[s.cycle], 0) * 100) / 100
check("home: subscription totals, active only, yearly = monthly x 12", homeData.totals.subs_monthly.ILS === expectMonthly && Math.abs(homeData.totals.subs_yearly.ILS - expectMonthly * 12) < 0.1, JSON.stringify([homeData.totals, expectMonthly]))
check("home: expiring_30d counts voucher and document expiries only", homeData.totals.expiring_30d === homeData.attention.filter((a) => ["voucher_expiry", "document_expiry"].includes(a.kind) && a.days_left >= 0 && a.days_left <= 30).length && homeData.totals.expiring_30d >= 2)
const dupFlag = homeData.subscription_flags.find((f) => f.reason === "duplicate")
check("home: duplicate subscription flag with names", dupFlag && dupFlag.ids.includes(hs.dup1.id) && dupFlag.ids.includes(hs.dup2.id) && dupFlag.names.length === 2, JSON.stringify(homeData.subscription_flags))
check("home: days parameter limits the window", !att((await call("GET", "/api/home?days=15", { token })).j).includes("H-doc") && att((await call("GET", "/api/home?days=15", { token })).j).includes("H-yearly"))
check("home: user B sees the same shared items", att((await call("GET", "/api/home", { token: tokenB })).j).join() === att(homeData).join())

check("snooze: bad days rejected", (await call("POST", `/api/deadlines/${hsoon.deadline_id}/snooze`, { token, body: { days: 5 } })).s === 400)
check("snooze: unknown deadline is 404", (await call("POST", "/api/deadlines/zzzzzzzzzzzzzzz/snooze", { token, body: { days: 1 } })).s === 404)
const sn = await call("POST", `/api/deadlines/${hsoon.deadline_id}/snooze`, { token, body: { days: 7 } })
check("snooze: returns the deadline with snoozed_until", sn.s === 200 && sn.j.deadline.snoozed_until.slice(0, 10) === plus(7).slice(0, 10), JSON.stringify(sn.j))
check("snooze: hidden from home until then", !att((await call("GET", "/api/home", { token })).j).includes("H-soon"))
check("snooze: hidden from the email digest too", !(await dueFor(today)).some((i) => i.item_id === hv.soon.id))
const hyear = homeData.attention.find((a) => a.title === "H-yearly")
await call("POST", `/api/deadlines/${hyear.deadline_id}/snooze`, { token, body: { days: 7 } })
check("snooze: gone until the date, back after it passes", !att((await call("GET", "/api/home", { token })).j).includes("H-yearly") && (await call("GET", `/api/home?today=${plus(8).slice(0, 10)}`, { token })).j.attention.some((a) => a.title === "H-yearly"))

const hdoc = homeData.attention.find((a) => a.title === "H-doc")
check("dismiss: ok and the item leaves the home screen", (await call("POST", `/api/deadlines/${hdoc.deadline_id}/dismiss`, { token })).s === 200 && !att((await call("GET", "/api/home", { token })).j).includes("H-doc"))
await call("PATCH", `${DCOL}/${hd.doc.id}`, { token, body: { expiry_date: plus(30) } })
check("dismiss: a renewed (new) due date shows again", att((await call("GET", "/api/home", { token })).j).includes("H-doc"))
check("dismiss: needs login", (await call("POST", `/api/deadlines/${hdoc.deadline_id}/dismiss`)).s === 401)

for (const v of Object.values(hv)) await call("DELETE", `/api/collections/vouchers/records/${v.id}`, { token })
for (const s of Object.values(hs)) await call("DELETE", `${SCOL}/${s.id}`, { token })
for (const d of Object.values(hd)) await call("DELETE", `${DCOL}/${d.id}`, { token })
await call("DELETE", `${WCOL}/${hw.id}`, { token })
check("home: empty once everything is deleted", (await call("GET", "/api/home", { token })).j.attention.length === 0)

// --- extraction routing + quota (raise the IP rate limit first so only the quota can say 429)
const settingsAdm = (await call("GET", "/api/settings", { token: admin })).j
const raised = settingsAdm.rateLimits.rules.map((r) => (r.label.includes("extract") ? { ...r, maxRequests: 1000 } : r))
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: { ...settingsAdm.rateLimits, rules: raised } } })
check("extract: documents are never sent to AI", (await call("POST", "/api/extract", { token, body: { module: "document", media_type: "image/jpeg", data: "AAAA" } })).s === 400)
check("extract: unknown module rejected", (await call("POST", "/api/extract", { token, body: { module: "gizmo", media_type: "image/jpeg", data: "AAAA" } })).s === 400)
const ex = await call("POST", "/api/extract", { token, body: { module: "auto", media_type: "image/png", data: "AAAA" } })
check("extract: auto classifies a voucher, new shape plus legacy key", ex.s === 200 && ex.j.module === "voucher" && ex.j.items?.[0]?.media === "image/png" && Array.isArray(ex.j.vouchers), JSON.stringify(ex.j))
check("extract: warranty is not an AI module any more", (await call("POST", "/api/extract", { token, body: { module: "warranty", media_type: "image/png", data: "AAAA" } })).s === 400)
const exS = await call("POST", "/api/extract", { token, body: { module: "subscription", media_type: "image/png", data: "AAAA" } })
check("extract: subscription module returns items, no legacy vouchers", exS.s === 200 && exS.j.module === "subscription" && exS.j.items?.[0]?.service === "Netflix" && exS.j.vouchers.length === 0, JSON.stringify(exS.j))
const exAS = await call("POST", "/api/extract", { token, body: { module: "auto", media_type: "image/png", data: "SUBSAAAA" } })
check("extract: auto classifies a billing file as subscription", exAS.s === 200 && exAS.j.module === "subscription" && exAS.j.module_confidence === "high" && exAS.j.alternatives.join() === "voucher", JSON.stringify(exAS.j))
const exT = await call("POST", "/api/extract", { token, body: { module: "subscription", text: "SUBS-STATEMENT netflix spotify" } })
check("extract: pasted text works and a statement gives several items", exT.s === 200 && exT.j.items.length === 3 && exT.j.items[0].media === "text", JSON.stringify(exT.j))
check("extract: text over 50k rejected", (await call("POST", "/api/extract", { token, body: { module: "subscription", text: "x".repeat(50001) } })).s === 400)
check("extract: empty text and no file rejected", (await call("POST", "/api/extract", { token, body: { module: "subscription", text: "   " } })).s === 400)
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
check("global cap: once the whole app used its daily AI calls, non-admins get a clear 429", await (async () => { const r = await call("POST", "/api/extract", { token: tokenC, body: { module: "voucher", media_type: "image/png", data: "AAAA" } }); return r.s === 429 && /לכל המשתמשים/.test(r.j?.message || "") })())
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

// --- M5: deploy backups rotate on their own; encrypted offsite copies (the host writes them into OFFSITE_DIR)
check("backup create: unknown kind rejected", (await internal("POST", "/api/internal/backup/create", { kind: "../x" })).s === 400)
const pre = []
for (let i = 0; i < 4; i++) {
  pre.push((await internal("POST", "/api/internal/backup/create", { kind: "predeploy" })).j?.name)
  await sleep(1100)
}
check("predeploy backup gets its own prefix", pre.every((n) => /^predeploy_\d{14}\.zip$/.test(n)), JSON.stringify(pre))
check("predeploy rotation keeps its last 3 and leaves weekly ones alone",
  (await fetch(B + `/api/internal/backup/${pre[0]}`, { headers: hdr })).status === 404 && (await fetch(B + `/api/internal/backup/${pre[1]}`, { headers: hdr })).status === 200 &&
  (await fetch(B + `/api/internal/backup/${names[3]}`, { headers: hdr })).status === 200)

const { mkdirSync, writeFileSync } = await import("node:fs")
const OFF = process.env.OFFSITE_DIR
check("OFFSITE_DIR is set for the test run", Boolean(OFF))
mkdirSync(OFF, { recursive: true })
const stampOf = (d) => d.toISOString().replace(/\D/g, "").slice(0, 14)
check("offsite latest: no secret rejected", (await fetch(B + "/api/internal/backup/offsite/latest")).status === 401)
check("offsite download: no secret rejected", (await fetch(B + "/api/internal/backup/offsite/vouchers-weekly_20260101000000.zip.gpg")).status === 401)
check("offsite latest: 404 when there is none", (await internal("GET", "/api/internal/backup/offsite/latest")).s === 404)
writeFileSync(`${OFF}/vouchers-weekly_${stampOf(new Date(Date.now() - 3 * 864e5))}.zip.gpg`, "old")
check("offsite latest: 404 when the newest is older than 24 hours", (await internal("GET", "/api/internal/backup/offsite/latest")).s === 404)
const freshName = `vouchers-weekly_${stampOf(new Date(Date.now() - 3600e3))}.zip.gpg`
writeFileSync(`${OFF}/${freshName}`, Buffer.alloc(2048, 7))
writeFileSync(`${OFF}/notes.txt`, "ignored")
const latest = await internal("GET", "/api/internal/backup/offsite/latest")
check("offsite latest: the fresh one, with its size", latest.s === 200 && latest.j.name === freshName && latest.j.size === 2048 && latest.j.size_mb === 0, JSON.stringify(latest.j))
const offDl = await fetch(B + `/api/internal/backup/offsite/${freshName}`, { headers: hdr })
check("offsite download serves the file", offDl.status === 200 && (await offDl.arrayBuffer()).byteLength === 2048)
for (const bad of ["notes.txt", "..%2F..%2Fpb_data%2Fdata.db", "vouchers-weekly_1.zip.gpg"]) {
  const s = (await fetch(B + `/api/internal/backup/offsite/${bad}`, { headers: hdr })).status
  check(`offsite download rejects ${bad}`, s === 400 || s === 404, `${s}`)
}

// ===================== Multi-user M1: households and isolation =====================
// A and B share a household (set up at the top); C is alone in another one.
const asUser = (id) => call("GET", `/api/collections/users/records/${id}`, { token: admin })
const hhA = (await asUser(userA)).j.household
const hhB = (await asUser(userB)).j.household
const hhC = (await asUser(userC)).j.household
check("households: A and B together, C separate, all set", hhA && hhA === hhB && hhC && hhC !== hhA, JSON.stringify([hhA, hhB, hhC]))
check("household: new users are notified by email by default", (await asUser(userC)).j.notify_email === true)
const hhRulesC = (await call("GET", "/api/collections/alert_rules/records", { token: tokenC })).j.items
check("household: C got its own default alert rules (5, warranty muted)", hhRulesC.length === 5 && hhRulesC.find((r) => r.kind === "voucher_expiry").thresholds.join() === "14,7,1" && hhRulesC.find((r) => r.kind === "warranty_end").enabled === false, JSON.stringify(hhRulesC))
const rulesAIds = (await call("GET", "/api/collections/alert_rules/records", { token })).j.items.map((r) => r.id)
check("household: C's rules are not A's rules", rulesAIds.length === 5 && !hhRulesC.some((r) => rulesAIds.includes(r.id)))

const cVoucher = (await call("POST", "/api/collections/vouchers/records", { token: tokenC, body: { store: "C-voucher", currency: "ILS", amount: 100, balance: 100, expires_at: plus(5), household: hhA } })).j
check("create: a client-supplied household is ignored (C's item lands in C's household)", cVoucher.household === hhC && cVoucher.owner === userC, JSON.stringify(cVoucher))
const cSub = (await call("POST", SCOL, { token: tokenC, body: { service: "C-sub", amount: 10, currency: "ILS", cycle: "yearly", status: "active", next_billing: plus(6) } })).j
const cWarr = (await call("POST", WCOL, { token: tokenC, body: { product: "C-warranty", warranty_end: plus(4) } })).j
const cDocForm = new FormData(); cDocForm.append("title", "C-doc"); cDocForm.append("expiry_date", plus(7)); cDocForm.append("file", new Blob([png], { type: "image/png" }), "c.png")
const cDoc = (await call("POST", DCOL, { token: tokenC, form: cDocForm })).j
const aVoucher = (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "A-voucher", currency: "ILS", amount: 100, balance: 100, expires_at: plus(5) } })).j
const cDl = (await call("GET", `/api/collections/deadlines/records?filter=${encodeURIComponent(`item_id="${cVoucher.id}"`)}`, { token: tokenC })).j.items
check("deadlines carry the item's household", cDl.length === 1 && cDl[0].household === hhC, JSON.stringify(cDl))

const colls = [["vouchers", cVoucher.id], ["subscriptions", cSub.id], ["warranties", cWarr.id], ["documents", cDoc.id]]
for (const [col, id] of colls) {
  const lst = (await call("GET", `/api/collections/${col}/records?perPage=500`, { token })).j.items || []
  check(`isolation: A can't list C's ${col}`, !lst.some((r) => r.id === id))
  check(`isolation: A can't view C's ${col}`, (await call("GET", `/api/collections/${col}/records/${id}`, { token })).s === 404)
  check(`isolation: A can't update C's ${col}`, (await call("PATCH", `/api/collections/${col}/records/${id}`, { token, body: { notes: "hacked" } })).s === 404)
  check(`isolation: A can't delete C's ${col}`, (await call("DELETE", `/api/collections/${col}/records/${id}`, { token })).s === 404)
  check(`isolation: B (A's household) can't see C's ${col}`, (await call("GET", `/api/collections/${col}/records/${id}`, { token: tokenB })).s === 404)
  check(`isolation: C still has its ${col} item`, (await call("GET", `/api/collections/${col}/records/${id}`, { token: tokenC })).s === 200)
}
const cLst = (await call("GET", "/api/collections/vouchers/records?perPage=500", { token: tokenC })).j.items
check("isolation: C can't see A's vouchers", cLst.length === 1 && cLst[0].id === cVoucher.id && !cLst.some((v) => v.id === aVoucher.id), JSON.stringify(cLst.map((v) => v.store)))
check("isolation: A sees only its own deadlines", !(await call("GET", "/api/collections/deadlines/records?perPage=500", { token })).j.items.some((d) => d.household === hhC))
check("isolation: A can't fetch C's deadline by id", (await call("GET", `/api/collections/deadlines/records/${cDl[0].id}`, { token })).s === 404)
const cFileToken = (await call("POST", "/api/files/token", { token })).j.token
check("isolation: A can't download C's document even with a valid file token", (await fetch(B + `/api/files/documents/${cDoc.id}/${cDoc.file}?token=${cFileToken}`)).status === 404)
check("isolation: voucher_usage follows the voucher's household", (await call("POST", `/api/vouchers/${cVoucher.id}/balance`, { token, body: { mode: "use", amount: 1 } })).s === 404)
check("isolation: C can use its own voucher balance", (await call("POST", `/api/vouchers/${cVoucher.id}/balance`, { token: tokenC, body: { mode: "use", amount: 1 } })).s === 200)
check("isolation: A can't read C's usage rows", ((await call("GET", "/api/collections/voucher_usage/records?perPage=500", { token })).j.items || []).every((u) => u.voucher !== cVoucher.id))
check("isolation: C reads its usage rows", ((await call("GET", "/api/collections/voucher_usage/records", { token: tokenC })).j.items || []).some((u) => u.voucher === cVoucher.id))

const homeA = (await call("GET", "/api/home", { token })).j
const homeC = (await call("GET", "/api/home", { token: tokenC })).j
check("isolation: /api/home shows each household only its own", !JSON.stringify(homeA).includes("C-") && homeC.attention.length >= 3 && homeC.attention.every((a) => a.title.startsWith("C-")) && !JSON.stringify(homeC).includes("A-voucher"), JSON.stringify([homeA.attention.map((a) => a.title), homeC.attention.map((a) => a.title)]))
check("isolation: home totals are per household", homeC.totals.voucher_balance.ILS === 99 && homeC.totals.subs_monthly.ILS !== undefined)
const expA = (await call("GET", "/api/export", { token })).j
const expC = (await call("GET", "/api/export", { token: tokenC })).j
check("isolation: export contains only the caller's household", expA.vouchers.every((v) => v.household === hhA) && !JSON.stringify(expA).includes("C-voucher") && expC.vouchers.length === 1 && expC.subscriptions.length === 1 && expC.warranties.length === 1 && expC.documents.length === 1 && expC.alert_rules.length === 5, JSON.stringify(Object.fromEntries(Object.entries(expC).map(([k, v]) => [k, Array.isArray(v) ? v.length : v]))))
const hdl = (await call("GET", "/api/home", { token: tokenC })).j.attention.find((a) => a.title === "C-doc")
check("isolation: A can't snooze C's deadline", (await call("POST", `/api/deadlines/${hdl.deadline_id}/snooze`, { token, body: { days: 7 } })).s === 404)
check("isolation: A can't dismiss C's deadline", (await call("POST", `/api/deadlines/${hdl.deadline_id}/dismiss`, { token })).s === 404)
check("isolation: C can snooze its own deadline", (await call("POST", `/api/deadlines/${hdl.deadline_id}/snooze`, { token: tokenC, body: { days: 1 } })).s === 200)

// alert rules are per household
const ruleA = (await call("GET", "/api/collections/alert_rules/records", { token })).j.items.find((r) => r.kind === "voucher_expiry")
const ruleC = hhRulesC.find((r) => r.kind === "voucher_expiry")
check("isolation: C can't edit A's alert rule", (await call("PATCH", `/api/collections/alert_rules/records/${ruleA.id}`, { token: tokenC, body: { thresholds: [99] } })).s === 404)
check("household: C can edit its own alert rule without touching A's", (await call("PATCH", `/api/collections/alert_rules/records/${ruleC.id}`, { token: tokenC, body: { thresholds: [10] } })).s === 200 && (await call("GET", `/api/collections/alert_rules/records/${ruleA.id}`, { token })).j.thresholds.join() === "14,7,1")
check("household: alert rule can't be moved to another household", (await call("PATCH", `/api/collections/alert_rules/records/${ruleC.id}`, { token: tokenC, body: { household: hhA } })).s >= 400)

// the email feed uses each household's own thresholds and can be limited to one household
const dueC = (await dueRows(today, `&household=${hhC}`))
check("alerts: household filter returns only that household, with its own thresholds", dueC.length > 0 && dueC.every((i) => i.household === hhC) && dueC.find((i) => i.title === "C-voucher").threshold === 10, JSON.stringify(dueC.map((i) => [i.title, i.threshold])))
const dueA = (await dueRows(today, `&household=${hhA}`))
check("alerts: A's household feed has no C items", dueA.every((i) => i.household === hhA) && !dueA.some((i) => i.title.startsWith("C-")))

// users can't promote themselves or move household
for (const field of [{ is_admin: true }, { household: hhA }, { disabled: true }]) {
  const r = await call("PATCH", `/api/collections/users/records/${userC}`, { token: tokenC, body: field })
  check(`escalation: a user can't set ${Object.keys(field)[0]} on themselves`, r.s >= 400, `${r.s}`)
}
check("escalation: a user can change their own notify_email", (await call("PATCH", `/api/collections/users/records/${userC}`, { token: tokenC, body: { notify_email: false } })).s === 200)
await call("PATCH", `/api/collections/users/records/${userC}`, { token: tokenC, body: { notify_email: true } })
check("escalation: a user can't read another user's record", (await call("GET", `/api/collections/users/records/${userA}`, { token: tokenC })).s === 404)
check("escalation: users can't be listed across households", ((await call("GET", "/api/collections/users/records", { token: tokenC })).j.items || []).every((u) => u.id === userC))
check("households: C reads only its own household, not A's", (await call("GET", `/api/collections/households/records/${hhC}`, { token: tokenC })).s === 200 && (await call("GET", `/api/collections/households/records/${hhA}`, { token: tokenC })).s === 404)
check("households: not writable by users", (await call("POST", "/api/collections/households/records", { token: tokenC, body: { name: "x" } })).s >= 400 && (await call("PATCH", `/api/collections/households/records/${hhC}`, { token: tokenC, body: { name: "x" } })).s >= 400)

// import stamps the importer's household and ignores someone else's owner
const impC = await call("POST", "/api/import", { token: tokenC, body: { dry_run: false, data: { version: 2, vouchers: [{ ...aVoucher, id: "iiiiiiiiiiiiiii", owner: userA }], voucher_usage: [], alert_rules: [] } } })
const impRow = (await call("GET", "/api/collections/vouchers/records/iiiiiiiiiiiiiii", { token: tokenC })).j
check("import: rows land in the importer's household and owner falls back to the importer", impC.s === 200 && impRow.household === hhC && impRow.owner === userC, JSON.stringify([impC.j, impRow]))
check("import: A can't see what C imported", (await call("GET", "/api/collections/vouchers/records/iiiiiiiiiiiiiii", { token })).s === 404)

for (const [col, id] of colls) await call("DELETE", `/api/collections/${col}/records/${id}`, { token: tokenC })
await call("DELETE", "/api/collections/vouchers/records/iiiiiiiiiiiiiii", { token: tokenC })
await call("DELETE", `/api/collections/vouchers/records/${aVoucher.id}`, { token })
check("household: stats count households and users", (await internal("GET", "/api/internal/stats")).j.households >= 2)

// ===================== Multi-user M2: private items inside a household =====================
// A and B are in the same household. A's private items must be invisible to B everywhere.
const pvVoucher = (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "P-voucher", currency: "ILS", amount: 40, balance: 40, expires_at: plus(4), visibility: "private" } })).j
const pvSub = await mks("P-sub", { visibility: "private", cycle: "yearly", next_billing: plus(5) })
const pvDoc = (await mkd("P-doc", { visibility: "private", expiry_date: plus(6) })).j
const pvWarr = await mkw("P-warranty", { visibility: "private", warranty_end: plus(7) })
const pvShared = (await call("POST", "/api/collections/vouchers/records", { token, body: { store: "S-voucher", currency: "ILS", amount: 40, balance: 40, expires_at: plus(4) } })).j
const pvAll = [["vouchers", pvVoucher.id], ["subscriptions", pvSub.id], ["documents", pvDoc.id], ["warranties", pvWarr.id]]
check("private: items created with visibility private", [pvVoucher, pvSub, pvDoc, pvWarr].every((r) => r.visibility === "private" && r.owner === userA))
for (const [col, id] of pvAll) {
  const lstB = (await call("GET", `/api/collections/${col}/records?perPage=500`, { token: tokenB })).j.items || []
  check(`private: B can't list A's private ${col}`, !lstB.some((r) => r.id === id))
  check(`private: B can't view A's private ${col}`, (await call("GET", `/api/collections/${col}/records/${id}`, { token: tokenB })).s === 404)
  check(`private: B can't update A's private ${col}`, (await call("PATCH", `/api/collections/${col}/records/${id}`, { token: tokenB, body: { notes: "x" } })).s === 404)
  check(`private: B can't delete A's private ${col}`, (await call("DELETE", `/api/collections/${col}/records/${id}`, { token: tokenB })).s === 404)
  check(`private: A still sees its private ${col}`, (await call("GET", `/api/collections/${col}/records/${id}`, { token })).s === 200)
  check(`private: B can't see its deadlines (${col})`, (await deadlinesOf(id, tokenB)).length === 0 && (await deadlinesOf(id)).length >= 1)
}
const bFileToken = (await call("POST", "/api/files/token", { token: tokenB })).j.token
check("private: B can't download A's private document file", (await fetch(B + `/api/files/documents/${pvDoc.id}/${pvDoc.file}?token=${bFileToken}`)).status === 404)
check("private: A can download its private document file", (await fetch(B + `/api/files/documents/${pvDoc.id}/${pvDoc.file}?token=${(await call("POST", "/api/files/token", { token })).j.token}`)).status === 200)
check("private: B can't change A's private voucher balance", (await call("POST", `/api/vouchers/${pvVoucher.id}/balance`, { token: tokenB, body: { mode: "use", amount: 1 } })).s === 404)
await call("POST", `/api/vouchers/${pvVoucher.id}/balance`, { token, body: { mode: "use", amount: 1 } })
check("private: B can't read the usage rows of A's private voucher", ((await call("GET", "/api/collections/voucher_usage/records?perPage=500", { token: tokenB })).j.items || []).every((u) => u.voucher !== pvVoucher.id))
check("private: A reads them", ((await call("GET", "/api/collections/voucher_usage/records?perPage=500", { token })).j.items || []).some((u) => u.voucher === pvVoucher.id))

const homeB = (await call("GET", "/api/home", { token: tokenB })).j
const homeA2 = (await call("GET", "/api/home", { token })).j
check("private: not on B's home screen, in totals or in flags", !JSON.stringify(homeB).includes("P-") && JSON.stringify(homeA2.attention.map((a) => a.title)).includes("P-voucher") && JSON.stringify(homeA2.attention.map((a) => a.title)).includes("P-doc"), JSON.stringify([homeB.attention.map((a) => a.title), homeA2.attention.map((a) => a.title)]))
check("private: B's voucher total excludes it and A's includes it", homeA2.totals.voucher_balance.ILS - homeB.totals.voucher_balance.ILS === 39, JSON.stringify([homeA2.totals, homeB.totals]))
const expBJson = JSON.stringify((await call("GET", "/api/export", { token: tokenB })).j)
check("private: not in B's export, but in A's", !expBJson.includes("P-voucher") && !expBJson.includes("P-sub") && !expBJson.includes("P-doc") && !expBJson.includes("P-warranty") && JSON.stringify((await call("GET", "/api/export", { token })).j).includes("P-voucher"))
const aDl = (await deadlinesOf(pvVoucher.id))[0]
check("private: B can't snooze or dismiss A's private deadline", (await call("POST", `/api/deadlines/${aDl.id}/snooze`, { token: tokenB, body: { days: 7 } })).s === 404 && (await call("POST", `/api/deadlines/${aDl.id}/dismiss`, { token: tokenB })).s === 404)

// M4: one digest per recipient. Shared items reach every member once, private ones only their owner.
const bPv = (await call("POST", "/api/collections/vouchers/records", { token: tokenB, body: { store: "BP-voucher", currency: "ILS", amount: 5, balance: 5, visibility: "private", expires_at: plus(4) } })).j
const digestsNow = (await internal("GET", `/api/internal/alerts/due?today=${today}`)).j.digests
const rowsAll = await dueRows(today)
const titlesOf = (who, rows = rowsAll) => rows.filter((r) => r.user === who).map((r) => r.title)
check("digests: A gets the shared items and its own private ones, not B's", ["S-voucher", "P-voucher", "P-doc"].every((t) => titlesOf(userA).includes(t)) && !titlesOf(userA).includes("BP-voucher"), JSON.stringify(titlesOf(userA)))
check("digests: B gets the shared items and its own private one, never A's", titlesOf(userB).includes("S-voucher") && titlesOf(userB).includes("BP-voucher") && !titlesOf(userB).some((t) => t.startsWith("P-")), JSON.stringify(titlesOf(userB)))
check("digests: one per recipient, addressed to their own email", new Set(digestsNow.map((d) => d.user)).size === digestsNow.length && digestsNow.find((d) => d.user === userB)?.email === USER_B.email && digestsNow.find((d) => d.user === userA)?.email === USER.email)
check("digests: a shared item appears once for each member", rowsAll.filter((r) => r.title === "S-voucher").length === 2)
const sA = rowsAll.find((r) => r.title === "S-voucher" && r.user === userA)
const sB = rowsAll.find((r) => r.title === "S-voucher" && r.user === userB)
await ackRows([sA])
let rowsAfter = await dueRows(today)
check("ack is per recipient: A's ack leaves B's copy pending", !titlesOf(userA, rowsAfter).includes("S-voucher") && titlesOf(userB, rowsAfter).includes("S-voucher"))
await internal("POST", "/api/internal/alerts/ack", { items: [{ deadline_id: sB.deadline_id, threshold: sB.threshold }] })
check("ack without a user acks nobody", titlesOf(userB, await dueRows(today)).includes("S-voucher"))
await call("PATCH", `/api/collections/users/records/${userB}`, { token: tokenB, body: { notify_email: false } })
check("notify_email off: no digest at all, even for own private items", !(await dueRows(today)).some((r) => r.user === userB))
await call("PATCH", `/api/collections/users/records/${userB}`, { token: tokenB, body: { notify_email: true } })
check("notify_email back on: B's pending alerts return", titlesOf(userB, await dueRows(today)).includes("BP-voucher"))
await call("DELETE", `/api/collections/vouchers/records/${bPv.id}`, { token: tokenB })

// only the owner can change visibility
check("visibility: B can edit other fields of a shared item", (await call("PATCH", `/api/collections/vouchers/records/${pvShared.id}`, { token: tokenB, body: { notes: "from B" } })).s === 200)
check("visibility: B can't make A's shared item private", (await call("PATCH", `/api/collections/vouchers/records/${pvShared.id}`, { token: tokenB, body: { visibility: "private" } })).s >= 400 && (await call("GET", `/api/collections/vouchers/records/${pvShared.id}`, { token })).j.visibility === "shared")
check("visibility: A can hide a shared item from B", (await call("PATCH", `/api/collections/vouchers/records/${pvShared.id}`, { token, body: { visibility: "private" } })).s === 200 && (await call("GET", `/api/collections/vouchers/records/${pvShared.id}`, { token: tokenB })).s === 404)
check("visibility: A can share it again", (await call("PATCH", `/api/collections/vouchers/records/${pvShared.id}`, { token, body: { visibility: "shared" } })).s === 200 && (await call("GET", `/api/collections/vouchers/records/${pvShared.id}`, { token: tokenB })).s === 200)
const bPrivate = (await call("POST", "/api/collections/vouchers/records", { token: tokenB, body: { store: "B-private", currency: "ILS", amount: 5, balance: 5, visibility: "private" } })).j
check("private: B's private item is invisible to A", (await call("GET", `/api/collections/vouchers/records/${bPrivate.id}`, { token })).s === 404 && (await call("GET", `/api/collections/vouchers/records/${bPrivate.id}`, { token: tokenB })).s === 200)

const meA = (await call("GET", "/api/me", { token })).j
check("/api/me: id, admin flag and household members", meA.id === userA && meA.is_admin === true && meA.household.members.map((m) => m.id).sort().join() === [userA, userB].sort().join() && !JSON.stringify(meA).includes("password"), JSON.stringify(meA))
check("/api/me: requires login", (await call("GET", "/api/me")).s === 401)
check("/api/me: C sees only its own household", (await call("GET", "/api/me", { token: tokenC })).j.household.members.length === 1)

for (const [col, id] of pvAll) await call("DELETE", `/api/collections/${col}/records/${id}`, { token })
for (const id of [pvShared.id, bPrivate.id]) await call("DELETE", `/api/collections/vouchers/records/${id}`, { token })

// ===================== Multi-user M3: invites, admin, caps =====================
const sleep3 = (ms) => new Promise((r) => setTimeout(r, ms))
// Auth allows 3 attempts per 10 s per IP; wait and retry instead of failing.
const login = async (email, password) => {
  for (let i = 0; i < 4; i++) {
    const r = await call("POST", "/api/collections/users/auth-with-password", { body: { identity: email, password } })
    if (r.s !== 429) return r
    await sleep3(11000)
  }
}
const rlM3 = (await call("GET", "/api/settings", { token: admin })).j
await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: { ...rlM3.rateLimits, rules: rlM3.rateLimits.rules.map((r) => (r.label === "/api/invites/" ? { ...r, maxRequests: 1000 } : r)) } } })
check("rate limit rule for public invite routes exists", rlM3.rateLimits.rules.some((r) => r.label === "/api/invites/" && r.maxRequests === 10))
const countHH = async () => (await internal("GET", "/api/internal/stats")).j.households

// M4: every household gets its own digests (C has no admin); disabled users get none
const cFeedV = (await call("POST", "/api/collections/vouchers/records", { token: tokenC, body: { store: "C-feed", currency: "ILS", amount: 10, balance: 10, expires_at: plus(2) } })).j
const feedAll = await dueRows(today)
check("digests: a household without an admin gets its own email", feedAll.some((r) => r.title === "C-feed" && r.user === userC) && feedAll.filter((r) => r.title === "C-feed").length === 1, JSON.stringify(feedAll.filter((r) => r.title === "C-feed")))
check("digests: the household filter still works", (await dueRows(today, `&household=${hhC}`)).every((r) => r.household === hhC))
await call("PATCH", `/api/collections/users/records/${userC}`, { token: admin, body: { disabled: true } })
check("digests: a disabled user gets no email", !(await dueRows(today)).some((r) => r.user === userC))
await call("PATCH", `/api/collections/users/records/${userC}`, { token: admin, body: { disabled: false } })
await call("DELETE", `/api/collections/vouchers/records/${cFeedV.id}`, { token: tokenC })

// fix 2: a failed user create leaves no household behind
const hhBefore = await countHH()
const dupUser = await call("POST", "/api/collections/users/records", { token: admin, body: { email: USER.email, password: "Whatever12345", passwordConfirm: "Whatever12345" } })
check("orphans: duplicate email is rejected and no household is created", dupUser.s === 400 && (await countHH()) === hhBefore, `${dupUser.s} ${hhBefore}`)

// invites: admin only
check("invites: anonymous can't create", (await call("POST", "/api/invites", { body: { kind: "new_household" } })).s === 401)
check("invites: a non-admin can't create", (await call("POST", "/api/invites", { token: tokenB, body: { kind: "new_household" } })).s === 403)
check("invites: a non-admin can't list", (await call("GET", "/api/invites", { token: tokenB })).s === 403)
check("invites: unknown kind rejected", (await call("POST", "/api/invites", { token, body: { kind: "superuser" } })).s === 400)
const invNew = (await call("POST", "/api/invites", { token, body: { kind: "new_household", note: "friend" } })).j
check("invites: admin gets a one-time token", typeof invNew.token === "string" && invNew.token.length >= 40 && invNew.kind === "new_household", JSON.stringify(invNew))
const chk = await call("POST", "/api/invites/check", { body: { token: invNew.token } })
check("invites: check works anonymously and tells the kind only", chk.s === 200 && chk.j.kind === "new_household" && Object.keys(chk.j).length === 1, JSON.stringify(chk.j))
check("invites: a wrong token is rejected", (await call("POST", "/api/invites/check", { body: { token: "x".repeat(43) } })).s === 404)
check("invites: a missing token is rejected", (await call("POST", "/api/invites/check", { body: {} })).s === 404)
const NEWU = { email: "friend@test.local", password: "FriendPassw0rd" }
const acc = (body) => call("POST", "/api/invites/accept", { body: { token: invNew.token, ...body } })
check("accept: short password rejected", (await acc({ email: NEWU.email, password: "short", consent: true })).s === 400)
check("accept: consent required", (await acc({ email: NEWU.email, password: NEWU.password })).s === 400)
check("accept: bad email rejected", (await acc({ email: "not-an-email", password: NEWU.password, consent: true })).s === 400)
const hhBeforeDup = await countHH()
check("accept: an existing email is rejected and leaves no household", (await acc({ email: USER.email, password: NEWU.password, consent: true })).s === 400 && (await countHH()) === hhBeforeDup)
check("accept: the invite is still open after failed attempts", (await call("POST", "/api/invites/check", { body: { token: invNew.token } })).s === 200)
const okAcc = await acc({ email: NEWU.email.toUpperCase(), password: NEWU.password, consent: true })
check("accept: creates the user (email lower-cased)", okAcc.s === 200 && okAcc.j.email === NEWU.email, JSON.stringify(okAcc.j))
check("accept: the token can't be used twice", (await acc({ email: "second@test.local", password: NEWU.password, consent: true })).s === 404)
check("accept: one new household", (await countHH()) === hhBeforeDup + 1)
const friendLogin = await login(NEWU.email, NEWU.password)
const tokenF = friendLogin.j.token
const userF = friendLogin.j.record.id
const meF = (await call("GET", "/api/me", { token: tokenF })).j
check("invitee: signs in, own household, alone, not admin", tokenF && meF.household.id && meF.household.id !== hhA && meF.household.members.length === 1 && meF.is_admin === false, JSON.stringify(meF))
check("invitee: default alert rules", (await call("GET", "/api/collections/alert_rules/records", { token: tokenF })).j.items.length === 5)
check("invitee: sees nothing of A's household", ((await call("GET", "/api/collections/vouchers/records?perPage=500", { token: tokenF })).j.items || []).length === 0)
check("/api/me: storage used and cap", meF.storage && meF.storage.used_mb === 0 && meF.storage.cap_mb === 200, JSON.stringify(meF.storage))

// concurrent double accept: exactly one wins, nothing orphaned
const invRace = (await call("POST", "/api/invites", { token, body: { kind: "new_household" } })).j
const hhBeforeRace = await countHH()
const race = await Promise.all(["race1@test.local", "race2@test.local"].map((email) => call("POST", "/api/invites/accept", { body: { token: invRace.token, email, password: "RacePassw0rd!", consent: true } })))
check("accept: two simultaneous accepts, exactly one succeeds", race.filter((r) => r.s === 200).length === 1, JSON.stringify(race.map((r) => r.s)))
check("accept: the race leaves exactly one new household", (await countHH()) === hhBeforeRace + 1)

// expired and revoked
const invOld = (await call("POST", "/api/invites", { token, body: { kind: "new_household" } })).j
await call("PATCH", `/api/collections/invites/records/${invOld.id}`, { token: admin, body: { expires: "2020-01-01 00:00:00.000Z" } })
check("invites: expired tokens are rejected", (await call("POST", "/api/invites/check", { body: { token: invOld.token } })).s === 404)
const invRev = (await call("POST", "/api/invites", { token, body: { kind: "new_household" } })).j
check("invites: revoke works and is admin-only", (await call("POST", `/api/invites/${invRev.id}/revoke`, { token: tokenB })).s === 403 && (await call("POST", `/api/invites/${invRev.id}/revoke`, { token })).s === 204 && (await call("POST", "/api/invites/check", { body: { token: invRev.token } })).s === 404)
const invList = (await call("GET", "/api/invites", { token })).j.items
check("invites: list shows status and who used it, never the token or hash", invList.some((i) => i.id === invNew.id && i.status === "used" && i.used_by === NEWU.email) && invList.some((i) => i.id === invOld.id && i.status === "expired") && !JSON.stringify(invList).includes("token"), JSON.stringify(invList.slice(0, 2)))
check("invites: hook-only collection, not readable by users", (await call("GET", "/api/collections/invites/records", { token })).s === 403)

// join an existing household
const invJoin = (await call("POST", "/api/invites", { token, body: { kind: "join_household" } })).j
const JOINU = { email: "member@test.local", password: "MemberPassw0rd" }
check("join: accepted", (await call("POST", "/api/invites/accept", { body: { token: invJoin.token, ...JOINU, consent: true } })).s === 200)
const joinLogin = await login(JOINU.email, JOINU.password)
const tokenJ = joinLogin.j.token
const userJ = joinLogin.j.record.id
check("join: the member is in the admin's household and sees its shared items", (await call("GET", "/api/me", { token: tokenJ })).j.household.id === hhA && (await call("GET", "/api/me", { token })).j.household.members.length === 3)

// password reset link
const invReset = (await call("POST", "/api/invites", { token, body: { kind: "reset", user: userJ } })).j
const chkReset = (await call("POST", "/api/invites/check", { body: { token: invReset.token } })).j
check("reset: check shows the account's email", chkReset.kind === "reset" && chkReset.email === JOINU.email, JSON.stringify(chkReset))
check("reset: sets a new password", (await call("POST", "/api/invites/accept", { body: { token: invReset.token, password: "NewMemberPassw0rd" } })).s === 200)
check("reset: the old session ends", (await call("GET", "/api/me", { token: tokenJ })).s === 401)
const reLogin = await login(JOINU.email, "NewMemberPassw0rd")
check("reset: the new password works", reLogin.s === 200)
const tokenJ2 = reLogin.j.token

// admin: users, disable / enable
check("admin users: non-admin gets 403", (await call("GET", "/api/admin/users", { token: tokenB })).s === 403)
const ulist = (await call("GET", "/api/admin/users", { token })).j.items
check("admin users: list with households, no secrets", ulist.length >= 6 && ulist.find((u) => u.id === userF).household.id === meF.household.id && !JSON.stringify(ulist).includes("password") && !JSON.stringify(ulist).includes("tokenKey"), JSON.stringify(ulist[0]))
check("admin: can't disable yourself", (await call("POST", `/api/admin/users/${userA}/disable`, { token })).s === 400)
check("admin: a non-admin can't disable anyone", (await call("POST", `/api/admin/users/${userF}/disable`, { token: tokenB })).s === 403)
check("disable: ok", (await call("POST", `/api/admin/users/${userF}/disable`, { token })).j.disabled === true)
check("disable: the existing token stops working", (await call("GET", "/api/me", { token: tokenF })).s === 401)
check("disable: can't sign in", (await login(NEWU.email, NEWU.password)).s >= 400)
check("enable: ok", (await call("POST", `/api/admin/users/${userF}/enable`, { token })).j.disabled === false)
const fBack = await login(NEWU.email, NEWU.password)
check("enable: can sign in again", fBack.s === 200)
const tokenF2 = fBack.j.token

// bulk mode is admin-only now
check("bulk mode: a non-admin is refused", (await call("POST", "/api/settings/bulk-mode", { token: tokenB })).s === 403)

// storage cap per household (admin can set storage_mb on a household; here a tiny cap for C)
await call("PATCH", `/api/collections/households/records/${hhC}`, { token: admin, body: { storage_mb: 0.00001 } })
const upC = () => { const f = new FormData(); f.append("title", "C-cap"); f.append("file", new Blob([png], { type: "image/png" }), "c.png"); return call("POST", DCOL, { token: tokenC, form: f }) }
const up1 = await upC()
const up2 = await upC()
check("storage cap: the first upload under the cap works, the next is refused with a message", up1.s === 200 && up2.s === 400 && /אחסון/.test(up2.j?.message || ""), JSON.stringify([up1.s, up2.s, up2.j]))
check("storage cap: records without files are still allowed", (await call("POST", SCOL, { token: tokenC, body: { service: "C-nofile", amount: 1, cycle: "monthly", status: "active" } })).s === 200)
const aAfterCap = await mkd("A-after-cap")
check("storage cap: other households are not affected", aAfterCap.s === 200)
await call("PATCH", `/api/collections/households/records/${hhC}`, { token: admin, body: { storage_mb: 0 } })
// The browser test runs on this database next and expects A's household to have only its own documents.
await call("DELETE", `${DCOL}/${aAfterCap.j.id}`, { token })
await call("DELETE", `${DCOL}/${up1.j.id}`, { token: tokenC })

// remove a member who shares a household: private deleted, shared moves to the admin
const jPriv = (await call("POST", "/api/collections/vouchers/records", { token: tokenJ2, body: { store: "J-private", currency: "ILS", amount: 5, balance: 5, visibility: "private", expires_at: plus(3) } })).j
const jShared = (await call("POST", "/api/collections/vouchers/records", { token: tokenJ2, body: { store: "J-shared", currency: "ILS", amount: 5, balance: 5, expires_at: plus(3) } })).j
check("remove: a non-admin can't preview", (await call("GET", `/api/admin/users/${userJ}/removal`, { token: tokenB })).s === 403)
check("remove: can't remove yourself or an admin", (await call("GET", `/api/admin/users/${userA}/removal`, { token })).s === 400)
const prevJ = (await call("GET", `/api/admin/users/${userJ}/removal`, { token })).j
check("remove preview (member): deletes only their private items, moves shared to the admin", prevJ.delete.vouchers === 1 && prevJ.transfer.count === 1 && prevJ.transfer.to === USER.email && prevJ.household_deleted === false && !JSON.stringify(prevJ).includes("_ids"), JSON.stringify(prevJ))
check("remove: wrong confirmation refused", (await call("POST", `/api/admin/users/${userJ}/remove`, { token, body: { confirm: "nope" } })).s === 400)
const remJ = await call("POST", `/api/admin/users/${userJ}/remove`, { token, body: { confirm: JOINU.email } })
check("remove (member): done, same numbers as the preview", remJ.s === 200 && ["vouchers", "subscriptions", "documents", "warranties"].every((k) => remJ.j.delete[k] === prevJ.delete[k]), JSON.stringify(remJ.j))
check("remove (member): private item gone, shared item now owned by the admin", (await call("GET", `/api/collections/vouchers/records/${jPriv.id}`, { token: admin })).s === 404 && (await call("GET", `/api/collections/vouchers/records/${jShared.id}`, { token })).j.owner === userA)
check("remove (member): deadlines follow (shared one reassigned, private one gone)", (await deadlinesOf(jShared.id))[0]?.owner === userA && (await call("GET", `/api/collections/deadlines/records?filter=${encodeURIComponent(`item_id="${jPriv.id}"`)}`, { token: admin })).j.totalItems === 0)
check("remove (member): the account is gone", (await call("GET", `/api/collections/users/records/${userJ}`, { token: admin })).s === 404)
await call("DELETE", `/api/collections/vouchers/records/${jShared.id}`, { token })

// remove a sole member: the whole household goes, files included
const fDocForm = new FormData(); fDocForm.append("title", "F-doc"); fDocForm.append("file", new Blob([png], { type: "image/png" }), "f.png")
const fDoc = (await call("POST", DCOL, { token: tokenF2, form: fDocForm })).j
const fSub = (await call("POST", SCOL, { token: tokenF2, body: { service: "F-sub", amount: 3, cycle: "yearly", status: "active", next_billing: plus(5) } })).j
const prevF = (await call("GET", `/api/admin/users/${userF}/removal`, { token })).j
check("remove preview (sole member): whole household with its files", prevF.household_deleted === true && prevF.delete.documents === 1 && prevF.delete.subscriptions === 1 && prevF.files === 1 && prevF.transfer === null, JSON.stringify(prevF))
const hhBeforeRemove = await countHH()
const remF = await call("POST", `/api/admin/users/${userF}/remove`, { token, body: { confirm: NEWU.email } })
check("remove (sole member): user, household, items, rules and deadlines gone", remF.s === 200 && (await countHH()) === hhBeforeRemove - 1 && (await call("GET", `/api/collections/documents/records/${fDoc.id}`, { token: admin })).s === 404 && (await call("GET", `/api/collections/alert_rules/records?filter=${encodeURIComponent(`household="${meF.household.id}"`)}`, { token: admin })).j.totalItems === 0 && (await call("GET", `/api/collections/deadlines/records?filter=${encodeURIComponent(`item_id="${fSub.id}"`)}`, { token: admin })).j.totalItems === 0, JSON.stringify(remF.j))
check("remove (sole member): the file is gone from storage", (await fetch(B + `/api/files/documents/${fDoc.id}/${fDoc.file}?token=${(await call("POST", "/api/files/token", { token: admin })).j.token}`)).status === 404)

await call("PATCH", "/api/settings", { token: admin, body: { rateLimits: rlM3.rateLimits } })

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
