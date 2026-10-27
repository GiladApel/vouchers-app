// Invite links: the only way users are created besides the emergency script. Single use, 7 days, stored as hashes.

const KINDS = ["new_household", "join_household", "reset"]
const VALID_DAYS = 7
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD = 10

const now = () => new DateTime().string()
const hash = (token) => $security.sha256(token)

// Admin creates an invite. join_household joins the admin's own household; reset is for one existing user.
function create(app, admin, body) {
  const kind = body.kind
  if (!KINDS.includes(kind)) throw new BadRequestError("סוג הזמנה לא מוכר")
  let household = ""
  let user = ""
  if (kind === "join_household") household = admin.getString("household")
  if (kind === "reset") {
    let target
    try {
      target = app.findRecordById("users", String(body.user || ""))
    } catch (_) {
      throw new BadRequestError("המשתמש לא נמצא")
    }
    user = target.id
    household = target.getString("household")
  }
  const token = $security.randomString(43)
  const rec = new Record(app.findCollectionByNameOrId("invites"))
  rec.set("token_hash", hash(token))
  rec.set("kind", kind)
  rec.set("household", household)
  rec.set("user", user)
  rec.set("note", String(body.note || "").slice(0, 100))
  rec.set("expires", new Date(Date.now() + VALID_DAYS * 864e5).toISOString().replace("T", " "))
  rec.set("created_by", admin.id)
  app.save(rec)
  return { id: rec.id, token, kind, expires: rec.getString("expires") }
}

function list(app) {
  const email = (id) => {
    if (!id) return ""
    try { return app.findRecordById("users", id).getString("email") } catch (_) { return "" }
  }
  return app.findRecordsByFilter("invites", "id != ''", "-created", 200, 0).map((r) => ({
    id: r.id,
    kind: r.getString("kind"),
    note: r.getString("note"),
    created: r.getString("created"),
    expires: r.getString("expires"),
    used_at: r.getString("used_at"),
    used_by: email(r.getString("used_by")),
    user: email(r.getString("user")),
    status: r.getString("used_at") ? "used" : r.getString("expires") <= now() ? "expired" : "open",
  }))
}

function revoke(app, id) {
  const r = app.findRecordById("invites", id)
  if (!r.getString("used_at")) {
    r.set("expires", now())
    app.save(r)
  }
}

// The open invite for a token, or null. Same answer for unknown, used and expired tokens.
function findOpen(app, token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null
  try {
    const r = app.findFirstRecordByFilter("invites", "token_hash = {:h}", { h: hash(token) })
    if (r.getString("used_at") || r.getString("expires") <= now()) return null
    return r
  } catch (_) {
    return null
  }
}

function check(app, token) {
  const r = findOpen(app, token)
  if (!r) throw new NotFoundError("הקישור לא בתוקף או שכבר נוצל")
  const out = { kind: r.getString("kind") }
  if (out.kind === "reset") {
    try { out.email = app.findRecordById("users", r.getString("user")).getString("email") } catch (_) {}
  }
  return out
}

// Creates the user (and their household for new_household) or sets a new password (reset). All in one transaction,
// so a failure leaves nothing behind and two simultaneous accepts can't both succeed.
function accept(app, body) {
  const inv = findOpen(app, body.token)
  if (!inv) throw new NotFoundError("הקישור לא בתוקף או שכבר נוצל")
  const password = String(body.password || "")
  if (password.length < MIN_PASSWORD || password.length > 72) throw new BadRequestError(`הסיסמה צריכה להיות באורך ${MIN_PASSWORD} תווים לפחות`)
  const kind = inv.getString("kind")
  let email = ""
  if (kind !== "reset") {
    email = String(body.email || "").trim().toLowerCase()
    if (!EMAIL.test(email) || email.length > 200) throw new BadRequestError("כתובת אימייל לא תקינה")
    if (body.consent !== true) throw new BadRequestError("צריך לאשר את תנאי השימוש")
  }

  if (kind !== "reset") {
    let exists = true
    try { app.findAuthRecordByEmail("users", email) } catch (_) { exists = false }
    if (exists) throw new BadRequestError("האימייל הזה כבר רשום. אפשר להתחבר או לבקש קישור לאיפוס סיסמה.")
  }

  const { createHousehold } = require(`${__hooks}/lib/households.js`)
  let result
  try {
    app.runInTransaction((tx) => {
      const fresh = tx.findRecordById("invites", inv.id)
      if (fresh.getString("used_at")) throw new Error("invite already used")
      let user
      if (kind === "reset") {
        user = tx.findRecordById("users", fresh.getString("user"))
        user.setPassword(password)
        tx.save(user)
      } else {
        const household = kind === "new_household" ? createHousehold(tx, email.split("@")[0]).id : fresh.getString("household")
        user = new Record(tx.findCollectionByNameOrId("users"))
        user.setEmail(email)
        user.setPassword(password)
        user.setVerified(true)
        user.set("household", household)
        user.set("notify_email", true)
        tx.save(user)
      }
      fresh.set("used_at", now())
      fresh.set("used_by", user.id)
      tx.save(fresh)
      result = { kind, email: user.getString("email") }
    })
  } catch (err) {
    // Lost a race with another accept, or the email was taken in between (unique index): nothing was written.
    app.logger().info("invite accept rolled back", "invite", inv.id, "error", String(err))
    throw new BadRequestError("לא ניתן להשלים את ההרשמה עם הקישור הזה. אם הוא כבר נוצל, בקש קישור חדש.")
  }
  return result
}

module.exports = { KINDS, create, list, revoke, check, accept }
