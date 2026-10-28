// Admin-only user management: list, disable/enable, remove (with a preview of exactly what will be deleted).

const ITEMS = [["vouchers", "image"], ["warranties", "image"], ["subscriptions", "image"], ["documents", "file"]]

function requireAdmin(e) {
  if (!e.auth || !e.auth.getBool("is_admin")) throw new ForbiddenError("למנהל בלבד")
}

function listUsers(app) {
  const names = {}
  for (const h of app.findAllRecords("households")) names[h.id] = h.getString("name")
  return app.findRecordsByFilter("users", "id != ''", "created", 1000, 0).map((u) => ({
    id: u.id,
    email: u.getString("email"),
    household: { id: u.getString("household"), name: names[u.getString("household")] || "" },
    is_admin: u.getBool("is_admin"),
    disabled: u.getBool("disabled"),
    created: u.getString("created"),
  }))
}

// Disabling also invalidates every token the user already has.
function setDisabled(app, admin, id, disabled) {
  if (id === admin.id) throw new BadRequestError("אי אפשר להשבית את עצמך")
  const u = app.findRecordById("users", id)
  u.set("disabled", disabled)
  if (disabled) u.refreshTokenKey()
  app.save(u)
  return { id: u.id, disabled }
}

// What removing a user would do. If they are the only member, their whole household goes (items, files, alert rules).
// Otherwise only their private items are deleted and their shared items move to another member, so nothing shared is lost.
function removalPlan(app, admin, id) {
  if (id === admin.id) throw new BadRequestError("אי אפשר להסיר את עצמך")
  const u = app.findRecordById("users", id)
  if (u.getBool("is_admin")) throw new BadRequestError("אי אפשר להסיר מנהל")
  const hh = u.getString("household")
  const others = hh ? app.findRecordsByFilter("users", "household = {:hh} && id != {:id}", "created", 100, 0, { hh, id }) : []
  const sole = others.length === 0
  const heir = sole ? null : others.find((o) => o.getBool("is_admin")) || others[0]
  const del = {}
  const keep = {}
  let files = 0
  for (const [col, field] of ITEMS) {
    const doomed = sole
      ? app.findRecordsByFilter(col, "household = {:hh}", "", 100000, 0, { hh })
      : app.findRecordsByFilter(col, "owner = {:id} && visibility = 'private'", "", 100000, 0, { id })
    del[col] = doomed.map((r) => r.id)
    files += doomed.reduce((n, r) => n + r.getStringSlice(field).length, 0)
    keep[col] = sole ? [] : app.findRecordsByFilter(col, "owner = {:id} && visibility = 'shared'", "", 100000, 0, { id }).map((r) => r.id)
  }
  return {
    user: { id: u.id, email: u.getString("email") },
    household: { id: hh, sole, members: others.map((o) => o.getString("email")) },
    delete: Object.fromEntries(Object.entries(del).map(([k, v]) => [k, v.length])),
    files,
    household_deleted: sole && Boolean(hh),
    transfer: sole ? null : { to: heir.getString("email"), count: Object.values(keep).reduce((n, v) => n + v.length, 0) },
    _ids: { del, keep, heir: heir ? heir.id : "" },
  }
}

function publicPlan(plan) {
  const { _ids, ...rest } = plan
  return rest
}

// Runs the plan in one transaction. Typed confirmation: the user's email.
function remove(app, admin, id, confirm) {
  const plan = removalPlan(app, admin, id)
  if (String(confirm || "").trim().toLowerCase() !== plan.user.email.toLowerCase()) throw new BadRequestError("האימייל לאישור לא תואם")
  app.runInTransaction((tx) => {
    for (const [col] of ITEMS) {
      for (const rid of plan._ids.del[col]) tx.delete(tx.findRecordById(col, rid))
      for (const rid of plan._ids.keep[col]) {
        const r = tx.findRecordById(col, rid)
        r.set("owner", plan._ids.heir)
        tx.save(r)
      }
    }
    // Deadlines point at the user as owner; fix them inside the transaction or the user delete is refused.
    const kept = {}
    for (const [col] of ITEMS) for (const rid of plan._ids.keep[col]) kept[rid] = true
    for (const d of tx.findRecordsByFilter("deadlines", "owner = {:id}", "", 100000, 0, { id })) {
      if (kept[d.getString("item_id")]) {
        d.set("owner", plan._ids.heir)
        tx.save(d)
      } else {
        tx.delete(d)
      }
    }
    if (plan.household_deleted) {
      for (const r of tx.findRecordsByFilter("alert_rules", "household = {:hh}", "", 100, 0, { hh: plan.household.id })) tx.delete(r)
      for (const r of tx.findRecordsByFilter("deadlines", "household = {:hh}", "", 100000, 0, { hh: plan.household.id })) tx.delete(r)
    }
    tx.delete(tx.findRecordById("users", id))
    if (plan.household_deleted) tx.delete(tx.findRecordById("households", plan.household.id))
  })
  app.logger().info("user removed by admin", "admin", admin.id, "user", plan.user.email, "household_deleted", plan.household_deleted)
  return publicPlan(plan)
}

module.exports = { requireAdmin, listUsers, setDisabled, removalPlan, publicPlan, remove }
