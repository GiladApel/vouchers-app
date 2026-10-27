import { h } from "../vendor/preact.mjs"
import htm from "../vendor/htm.mjs"
import { useEffect } from "../vendor/hooks.mjs"
import * as api from "../core/api.js"
import { useMe, memberCount } from "../core/me.js"

const html = htm.bind(h)

// Renders a module's `fields` config. Consecutive fields with the same `row` share a two-column line.
// `hide`: field keys to leave out (e.g. balance when editing a voucher). `extras`: { afterKey: (value) => vnode }.
export function ItemForm({ fields, value, onChange, low = [], hide = [], extras = {} }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value })
  const members = memberCount(useMe())
  useEffect(() => { api.loadMe() }, []) // a member may have joined since sign-in
  // `multiOnly` fields (private/shared) only make sense when the household has more than one member.
  const visible = fields.filter((f) => !hide.includes(f.key) && !(f.multiOnly && members < 2))

  const control = (f) => {
    const cls = low.includes(f.key) ? "low" : ""
    if (f.type === "select") {
      return html`<label class=${cls}>${f.label}
        <select value=${value[f.key]} onChange=${set(f.key)}>
          ${f.options.map(([v, label]) => html`<option value=${v}>${label}</option>`)}
        </select>
      </label>`
    }
    if (f.type === "textarea") {
      return html`<label class=${cls}>${f.label}
        <textarea rows=${f.rows || 3} value=${value[f.key]} onInput=${set(f.key)}></textarea>
      </label>`
    }
    return html`<label class=${cls}>${f.label}
      <input value=${value[f.key]} onInput=${set(f.key)} ...${f.attrs || {}} />
    </label>`
  }

  const out = []
  for (let i = 0; i < visible.length; i++) {
    const f = visible[i]
    const next = visible[i + 1]
    if (f.row && next && next.row === f.row) {
      out.push(html`<div class="grid2">${control(f)}${control(next)}</div>`)
      if (extras[next.key]) out.push(extras[next.key](value))
      i++
    } else {
      out.push(f.row ? html`<div class="grid2">${control(f)}</div>` : control(f))
    }
    if (extras[f.key]) out.push(extras[f.key](value))
  }
  return html`<div class="form">${out}</div>`
}
