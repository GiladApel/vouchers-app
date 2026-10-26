import { vouchers } from "./vouchers.js"
import { warranties } from "./warranties.js"

// Order = bottom-nav order. Each later phase adds one module here.
export const MODULES = [
  { ...vouchers, alertKinds: ["voucher_expiry"] },
  { ...warranties, alertKinds: ["warranty_end", "return_window"] },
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
