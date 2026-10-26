import { h } from "../vendor/preact.mjs"
import htm from "../vendor/htm.mjs"
import { Icon } from "../core/ui.js"
import { MODULES } from "../modules/index.js"

const html = htm.bind(h)

// One tab per module. The vouchers list also answers "#/" and the legacy "#/v/…".
export function BottomNav({ parts }) {
  const [page, a] = parts
  const active = page === "m" ? a : page === "settings" ? "" : MODULES[0].route
  const tab = (m) => html`<a class=${active === m.route ? "on" : ""} href=${"#" + m.listPath}><${Icon} name=${m.icon} size=${22} />${m.label}</a>`
  return html`<nav class="bottom-nav" aria-label="ניווט ראשי">${MODULES.map(tab)}</nav>`
}
