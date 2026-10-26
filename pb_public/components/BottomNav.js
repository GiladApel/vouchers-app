import { h } from "../vendor/preact.mjs"
import htm from "../vendor/htm.mjs"
import { Icon } from "../core/ui.js"
import { MODULES } from "../modules/index.js"

const html = htm.bind(h)

// Home, then one tab per module. The legacy "#/v/…" voucher links count as the vouchers tab.
export function BottomNav({ parts }) {
  const [page, a] = parts
  const active = page === "m" ? a : page === "v" ? "vouchers" : page ? "" : "home"
  const tab = (m) => html`<a class=${active === m.route ? "on" : ""} href=${"#" + m.listPath}><${Icon} name=${m.icon} size=${22} />${m.label}</a>`
  return html`<nav class="bottom-nav" aria-label="ניווט ראשי">
    <a class=${active === "home" ? "on" : ""} href="#/"><${Icon} name="home" size=${22} />בית</a>
    ${MODULES.map(tab)}
  </nav>`
}
