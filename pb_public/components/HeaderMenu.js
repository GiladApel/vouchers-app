import { h } from "../vendor/preact.mjs"
import { useEffect, useState } from "../vendor/hooks.mjs"
import htm from "../vendor/htm.mjs"
import * as api from "../core/api.js"
import { Icon } from "../core/ui.js"
import { useMe } from "../core/me.js"

const html = htm.bind(h)

// The ☰ menu in the header of every main tab: guide, settings, sign out. The + button stays outside it.
export function HeaderMenu() {
  const me = useMe()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onClick = (e) => { if (!e.target.closest(".menu-wrap")) setOpen(false) }
    const onKey = (e) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("click", onClick)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("click", onClick)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  function logout() {
    setOpen(false)
    if (confirm("להתנתק?")) api.logout()
  }

  return html`<div class="menu-wrap">
    <button class=${`ghost icon-btn${open ? " on" : ""}`} aria-label="תפריט" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name="menu" size=${20} /></button>
    ${open && html`<div class="menu" role="menu">
      ${me && html`<div class="menu-email" dir="ltr">${me.email}</div>`}
      <a role="menuitem" href="#/guide" onClick=${() => setOpen(false)}><${Icon} name="help" size=${20} />מדריך</a>
      <a role="menuitem" href="#/settings" onClick=${() => setOpen(false)}><${Icon} name="sliders" size=${20} />הגדרות</a>
      <hr />
      <button role="menuitem" class="danger-item" onClick=${logout}><${Icon} name="logout" size=${20} />התנתקות</button>
    </div>`}
  </div>`
}
