import PocketBase from "./vendor/pocketbase.mjs"

export const pb = new PocketBase("/")
pb.autoCancellation(false)

const users = () => pb.collection("users")
const vouchers = () => pb.collection("vouchers")

export const login = (email, password) => users().authWithPassword(email, password)
export const logout = () => pb.authStore.clear()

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

export const listVouchers = () => vouchers().getFullList({ sort: "expires_at" })
export const getVoucher = (id) => vouchers().getOne(id)
export const createVoucher = (data) => vouchers().create(data)
export const updateVoucher = (id, data) => vouchers().update(id, data)
export const deleteVoucher = (id) => vouchers().delete(id)

export const listUsage = (id) =>
  pb.collection("voucher_usage").getFullList({ filter: pb.filter("voucher = {:id}", { id }), sort: "-used_at,-created" })

export const changeBalance = (id, body) => pb.send(`/api/vouchers/${id}/balance`, { method: "POST", body })

export const extract = (media_type, data) => pb.send("/api/vouchers/extract", { method: "POST", body: { media_type, data } })

export async function fileUrl(record, thumb) {
  if (!record.image) return ""
  const token = await pb.files.getToken()
  return pb.files.getURL(record, record.image, thumb ? { token, thumb } : { token })
}

export function errorMessage(err) {
  if (err?.status === 0) return "אין חיבור לשרת"
  if (err?.status === 429) return "יותר מדי ניסיונות, נסה שוב בעוד כמה שניות"
  return err?.response?.message || err?.message || "שגיאה"
}
