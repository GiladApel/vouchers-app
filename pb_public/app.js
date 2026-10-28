import { h, render } from "./vendor/preact.mjs"
import { useEffect, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./core/api.js"
import { Icon, Toasts } from "./core/ui.js"
import { useRoute } from "./core/router.js"
import { ReviewFlow } from "./components/ReviewFlow.js"
import { BottomNav } from "./components/BottomNav.js"
import { MODULES, byRoute, byType } from "./modules/index.js"
import { Settings } from "./settings.js"
import { Guide } from "./guide.js"
import { Home } from "./home.js"
import { Join } from "./join.js"

const html = htm.bind(h)

function App() {
  const [authed, setAuthed] = useState(api.pb.authStore.isValid)
  useEffect(() => {
    api.refreshAuth().then(setAuthed)
    return api.pb.authStore.onChange(() => setAuthed(api.pb.authStore.isValid))
  }, [])
  useEffect(() => { if (authed) api.loadMe() }, [authed])
  const { parts, query } = useRoute()
  // Invite links work whether or not someone is signed in on this device.
  if (parts[0] === "join") return html`<${Join} key=${parts[1]} token=${parts[1] || ""} /><${Toasts} />`
  const nav = authed && parts[0] !== "add" && parts[2] !== "register" && parts[1] !== "register"
  return html`${authed ? screenFor(parts, query) : html`<${Login} />`}${nav && html`<${BottomNav} parts=${parts} />`}<${Toasts} />`
}

// Routes: #/ (home) · #/m/:route[/:id[/register]] · #/add[?type=] · #/settings · #/guide. Legacy #/v/:id[/register] still works (old email links).
function screenFor(parts, query) {
  const [page, a, b, c] = parts
  if (page === "settings") return html`<${Settings} />`
  if (page === "guide") return html`<${Guide} />`
  if (page === "add") {
    const modules = MODULES.filter((m) => m.extraction)
    const module = byType(query.type)
    // No type in the URL: the user picks one or lets the server classify the file.
    return module
      ? html`<${ReviewFlow} key=${module.type} module=${module} modules=${modules} />`
      : html`<${ReviewFlow} key="auto" module=${modules[0]} modules=${modules} auto />`
  }
  let module, id, sub
  if (page === "v") [module, id, sub] = [byType("voucher"), a, b]
  else if (page === "m") [module, id, sub] = [byRoute(a), b, c]
  // Home for "#/" and for links to modules that no longer have a screen (e.g. old warranty emails).
  if (!module) return html`<${Home} />`
  if (id && sub === "register" && module.Register) return html`<${module.Register} id=${id} />`
  if (id) return html`<${module.Detail} key=${id} id=${id} />`
  return html`<${module.List} />`
}

function Login() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(ev) {
    ev.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api.login(email.trim(), password)
    } catch (err) {
      setError(err.status === 400 ? "אימייל או סיסמה שגויים" : api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return html`<main class="login" key="login">
    <form class="card" onSubmit=${submit}>
      <div class="brand-logo"><${Icon} name="ticket" size=${32} /></div>
      <h1>השוברים שלי</h1>
      <p class="tagline">כל השוברים במקום אחד, בלי להפסיד כסף</p>
      <label>אימייל
        <input type="email" dir="ltr" autocomplete="username" required value=${email} onInput=${(e) => setEmail(e.target.value)} />
      </label>
      <label>סיסמה
        <input type="password" dir="ltr" autocomplete="current-password" required value=${password}
          onInput=${(e) => setPassword(e.target.value)} />
      </label>
      ${error && html`<p class="error">${error}</p>`}
      <button class="primary" disabled=${busy}>${busy ? "מתחבר…" : "כניסה"}</button>
    </form>
  </main>`
}

render(html`<${App} />`, document.getElementById("app"))

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {})
