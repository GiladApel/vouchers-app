import { h } from "../vendor/preact.mjs"
import htm from "../vendor/htm.mjs"
import { Icon } from "../core/ui.js"
import { MODULES } from "../modules/index.js"

const html = htm.bind(h)

// One tab per module, with the add button in the middle. The vouchers list also answers "#/" and the legacy "#/v/…".
export function BottomNav({ parts }) {
  const [page, a] = parts
  const active = page === "m" ? a : page === "settings" ? "" : MODULES[0].route
  const tab = (m) => html`<a class=${active === m.route ? "on" : ""} href=${"#" + m.listPath}><${Icon} name=${m.icon} size=${22} />${m.label}</a>`
  const mid = Math.ceil(MODULES.length / 2)
  return html`<nav class="bottom-nav" aria-label="ניווט ראשי">
    ${MODULES.slice(0, mid).map(tab)}
    <a class="add" href="#/add" aria-label="הוספה"><${Icon} name="plus" size=${26} /></a>
    ${MODULES.slice(mid).map(tab)}
  </nav>`
}
