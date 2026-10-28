import PocketBase from "../vendor/pocketbase.mjs"
import { setMe } from "./me.js"

export const pb = new PocketBase("/")
pb.autoCancellation(false)

const users = () => pb.collection("users")

export const login = (email, password) => users().authWithPassword(email, password)
export const logout = () => { pb.authStore.clear(); setMe(null) }
export const loadMe = () => pb.send("/api/me", { method: "GET" }).then(setMe).catch(() => {})

// Keeps the stored token when offline; drops it only when the server rejects it.
export async function refreshAuth() {
  if (!pb.authStore.isValid) return false
  try {
    await users().authRefresh()
  } catch (err) {
    if ([401, 403, 404].includes(err.status)) pb.authStore.clear()
  }
  return pb.authStore.isValid
}

/* ---------- Generic item CRUD (type → collection comes from the module config) ---------- */

export const listItems = (collection, sort) => pb.collection(collection).getFullList(sort ? { sort } : {})
export const getItem = (collection, id) => pb.collection(collection).getOne(id)
export const createItem = (collection, data) => pb.collection(collection).create(data)
export const updateItem = (collection, id, data) => pb.collection(collection).update(id, data)
export const deleteItem = (collection, id) => pb.collection(collection).delete(id)

/* ---------- Vouchers ---------- */

export const listUsage = (id) =>
  pb.collection("voucher_usage").getFullList({ filter: pb.filter("voucher = {:id}", { id }), sort: "-used_at,-created" })

export const changeBalance = (id, body) => pb.send(`/api/vouchers/${id}/balance`, { method: "POST", body })

/* ---------- Shared services ---------- */

// payload: { media_type, data } for a file or { text } for pasted text.
export const extract = (module, payload) => pb.send("/api/extract", { method: "POST", body: { module, ...payload } })

export const getHome = (days = 60) => pb.send(`/api/home?days=${days}`, { method: "GET" })
export const snoozeDeadline = (id, days) => pb.send(`/api/deadlines/${id}/snooze`, { method: "POST", body: { days } })
export const dismissDeadline = (id) => pb.send(`/api/deadlines/${id}/dismiss`, { method: "POST" })

/* ---------- Invites, account, admin ---------- */

export const checkInvite = (token) => pb.send("/api/invites/check", { method: "POST", body: { token } })
export const acceptInvite = (body) => pb.send("/api/invites/accept", { method: "POST", body })
export const createInvite = (body) => pb.send("/api/invites", { method: "POST", body })
export const listInvites = () => pb.send("/api/invites", { method: "GET" })
export const revokeInvite = (id) => pb.send(`/api/invites/${id}/revoke`, { method: "POST" })
export const adminUsers = () => pb.send("/api/admin/users", { method: "GET" })
export const disableUser = (id) => pb.send(`/api/admin/users/${id}/disable`, { method: "POST" })
export const enableUser = (id) => pb.send(`/api/admin/users/${id}/enable`, { method: "POST" })
export const removalPlan = (id) => pb.send(`/api/admin/users/${id}/removal`, { method: "GET" })
export const removeUser = (id, confirm) => pb.send(`/api/admin/users/${id}/remove`, { method: "POST", body: { confirm } })
export const setNotify = (on) => users().update(pb.authStore.record.id, { notify_email: on })

// A password change ends every session (PocketBase rotates the token key), so sign in again with the new one.
export async function changePassword(oldPassword, password) {
  const email = pb.authStore.record.email
  await users().update(pb.authStore.record.id, { oldPassword, password, passwordConfirm: password })
  await login(email, password)
}

export const getQuota = () => pb.send("/api/settings/bulk-mode", { method: "GET" })
export const enableBulkMode = () => pb.send("/api/settings/bulk-mode", { method: "POST" })

export const listAlertRules = () => pb.collection("alert_rules").getFullList({ sort: "kind" })
export const updateAlertRule = (id, data) => pb.collection("alert_rules").update(id, data)

export const exportData = () => pb.send("/api/export", { method: "GET" })
export const importData = (data, dryRun) => pb.send("/api/import", { method: "POST", body: { dry_run: dryRun, data } })

// Every file of a multi-file field (documents), in their saved order, with one token for all. `thumb` is a small
// square preview (sizes are listed on the field in migration 1772000000); PDFs have no thumbnail.
export async function fileUrls(record, field) {
  const names = [].concat(record[field] || [])
  if (!names.length) return []
  const token = await pb.files.getToken()
  return names.map((name) => ({ name, url: pb.files.getURL(record, name, { token }), thumb: pb.files.getURL(record, name, { token, thumb: "400x400" }) }))
}

export async function fileUrl(record, field = "image", thumb) {
  const name = record[field]
  if (!name) return ""
  const token = await pb.files.getToken()
  return pb.files.getURL(record, name, thumb ? { token, thumb } : { token })
}

export function errorMessage(err) {
  if (err?.status === 0) return "אין חיבור לשרת"
  if (err?.status === 429) {
    const msg = err?.response?.message || ""
    return /[֐-׿]/.test(msg) ? msg : "יותר מדי ניסיונות, נסה שוב בעוד כמה שניות"
  }
  return err?.response?.message || err?.message || "שגיאה"
}
