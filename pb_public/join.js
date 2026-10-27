import { h } from "./vendor/preact.mjs"
import { useEffect, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./core/api.js"
import { Icon, toast } from "./core/ui.js"
import { go } from "./core/router.js"

const html = htm.bind(h)
const MIN_PASSWORD = 10

// Public screen for an invite link (#/join/<token>): create an account, or set a new password (reset links).
export function Join({ token }) {
  const [info, setInfo] = useState(null)
  const [invalid, setInvalid] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [password2, setPassword2] = useState("")
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    api.checkInvite(token).then(setInfo).catch(() => setInvalid(true))
  }, [token])

  const reset = info?.kind === "reset"

  async function submit(ev) {
    ev.preventDefault()
    setError("")
    if (password.length < MIN_PASSWORD) return setError(`הסיסמה צריכה להיות באורך ${MIN_PASSWORD} תווים לפחות`)
    if (password !== password2) return setError("הסיסמאות לא זהות")
    if (!reset && !consent) return setError("צריך לאשר את התנאים כדי להמשיך")
    setBusy(true)
    try {
      const res = await api.acceptInvite(reset ? { token, password } : { token, email: email.trim(), password, consent: true })
      await api.login(res.email, password)
      toast(reset ? "הסיסמה עודכנה" : "ברוך הבא!")
      go("/")
    } catch (err) {
      setError(api.errorMessage(err))
      setBusy(false)
    }
  }

  if (invalid) {
    return html`<main class="login" key="join-bad"><div class="card">
      <h1>הקישור לא בתוקף</h1>
      <p class="tagline">הקישור כבר נוצל, פג תוקפו (7 ימים) או שהועתק חלקית. בקש קישור חדש ממי ששלח לך אותו.</p>
      <a class="button primary block" href="#/">למסך הכניסה</a>
    </div></main>`
  }
  if (!info) return html`<main class="login" key="join-load"><div class="spinner"></div></main>`

  return html`<main class="login" key="join">
    <form class="card" onSubmit=${submit}>
      <div class="brand-logo"><${Icon} name="ticket" size=${32} /></div>
      <h1>${reset ? "סיסמה חדשה" : "הצטרפות"}</h1>
      <p class="tagline">${reset ? info.email : info.kind === "join_household" ? "הצטרפות למשק בית קיים: תראו יחד את הפריטים המשותפים" : "חשבון חדש משלך: הנתונים שלך נפרדים מכל השאר"}</p>
      ${!reset && html`<label>אימייל
        <input type="email" dir="ltr" autocomplete="username" required value=${email} onInput=${(e) => setEmail(e.target.value)} />
      </label>`}
      <label>סיסמה (${MIN_PASSWORD} תווים לפחות)
        <input type="password" dir="ltr" autocomplete="new-password" required value=${password} onInput=${(e) => setPassword(e.target.value)} />
      </label>
      <label>שוב את הסיסמה
        <input type="password" dir="ltr" autocomplete="new-password" required value=${password2} onInput=${(e) => setPassword2(e.target.value)} />
      </label>
      ${!reset && html`<div class="notice small">
        צילומים של שוברים ומנויים נשלחים לקריאה אוטומטית ב-Google Gemini (שירות חינמי, ש-Google עשויה להשתמש בתוכן שלו לשיפור המודלים שלה).
        מסמכים לא נשלחים לשום שירות AI. הנתונים נשמרים בשרת פרטי של מנהל האפליקציה ובגיבוי ב-Google Drive שלו.
        <label class="check"><input type="checkbox" checked=${consent} onChange=${(e) => setConsent(e.target.checked)} />קראתי ואני מסכים</label>
      </div>`}
      ${error && html`<p class="error">${error}</p>`}
      <button class="primary" disabled=${busy}>${busy ? "רגע…" : reset ? "שמירת הסיסמה" : "יצירת חשבון"}</button>
    </form>
  </main>`
}
