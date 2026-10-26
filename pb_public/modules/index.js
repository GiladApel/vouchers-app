import { vouchers } from "./vouchers.js"
import { subscriptions } from "./subscriptions.js"
import { documents } from "./documents.js"

// Order = bottom-nav order. Each later phase adds one module here. (modules/warranties.js is built but not registered: Gilad dropped the tab.)
export const MODULES = [
  { ...vouchers, alertKinds: ["voucher_expiry"] },
  { ...subscriptions, alertKinds: ["subscription_billing"] },
  { ...documents, alertKinds: ["document_expiry"] },
]

export const byRoute = (route) => MODULES.find((m) => m.route === route)
export const byType = (type) => MODULES.find((m) => m.type === type)

export const KIND_LABEL = {
  voucher_expiry: "שוברים: לפני תפוגה",
  warranty_end: "אחריות: לפני סיום",
  return_window: "החזרה: לפני סגירת חלון ההחזרה",
  subscription_billing: "מנויים: לפני חיוב",
  document_expiry: "מסמכים: לפני תפוגה",
}
