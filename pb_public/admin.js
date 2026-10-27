import { h } from "./vendor/preact.mjs"
import { useEffect, useState } from "./vendor/hooks.mjs"
import htm from "./vendor/htm.mjs"
import * as api from "./core/api.js"
import { Icon, toast } from "./core/ui.js"
import { useMe } from "./core/me.js"

const html = htm.bind(h)

const KIND = { new_household: "משק בית חדש", join_household: "הצטרפות למשק הבית שלי", reset: "איפוס סיסמה" }
const STATUS = { open: "פתוחה", used: "נוצלה", expired: "פגה" }
const COLL = { vouchers: "שוברים", subscriptions: "מנויים", documents: "מסמכים", warranties: "אחריות" }
const linkFor = (token) => `${location.origin}/#/join/${token}`

/* ---------- Account (every user) ---------- */

export function Account() {
  const me = useMe()
  const [old, setOld] = useState("")
  const [pw, setPw] = useState("")
  const [pw2, setPw2] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function changePassword(ev) {
    ev.preventDefault()
    setError("")
    if (pw.length < 10) return setError("הסיסמה החדשה צריכה להיות באורך 10 תווים לפחות")
    if (pw !== pw2) return setError("הסיסמאות לא זהות")
    setBusy(true)
    try {
      await api.changePassword(old, pw)
      setOld(""); setPw(""); setPw2("")
      toast("הסיסמה עודכנה")
    } catch (err) {
      setError(err?.status === 400 ? "הסיסמה הנוכחית שגויה" : api.errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleNotify(on) {
    try {
      await api.setNotify(on)
      await api.loadMe()
      toast(on ? "מיילים יומיים מופעלים" : "מיילים יומיים כבויים")
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  return html`<section class="card account">
    <h3 class="section-title">החשבון שלי</h3>
    ${me && html`<p class="muted small"><bdi dir="ltr">${me.email}</bdi>${me.household.members.length > 1 ? ` · משק בית עם ${me.household.members.length - 1} נוספים` : ""}</p>`}
    ${me?.storage && html`<p class="muted small">אחסון קבצים: ${me.storage.used_mb}MB מתוך ${me.storage.cap_mb}MB</p>`}
    ${me && html`<label class="check"><input type="checkbox" checked=${me.notify_email} onChange=${(e) => toggleNotify(e.target.checked)} />מייל יומי על מה שעומד לפוג</label>`}
    <form class="form" onSubmit=${changePassword}>
      <label>סיסמה נוכחית<input type="password" dir="ltr" autocomplete="current-password" required value=${old} onInput=${(e) => setOld(e.target.value)} /></label>
      <div class="grid2">
        <label>סיסמה חדשה<input type="password" dir="ltr" autocomplete="new-password" required value=${pw} onInput=${(e) => setPw(e.target.value)} /></label>
        <label>שוב<input type="password" dir="ltr" autocomplete="new-password" required value=${pw2} onInput=${(e) => setPw2(e.target.value)} /></label>
      </div>
      ${error && html`<p class="error">${error}</p>`}
      <button disabled=${busy}>שינוי סיסמה</button>
    </form>
  </section>`
}

/* ---------- Admin (Gilad) ---------- */

export function Admin() {
  const me = useMe()
  const [users, setUsers] = useState(null)
  const [invites, setInvites] = useState([])
  const [link, setLink] = useState(null)
  const [note, setNote] = useState("")
  const [removing, setRemoving] = useState(null)
  const [confirmText, setConfirmText] = useState("")
  const [error, setError] = useState("")

  const load = () => Promise.all([api.adminUsers(), api.listInvites()])
    .then(([u, i]) => { setUsers(u.items); setInvites(i.items) })
    .catch((err) => setError(api.errorMessage(err)))
  useEffect(() => { if (me?.is_admin) load() }, [me?.is_admin])
  if (!me?.is_admin) return null

  const run = (fn, message) => async (...args) => {
    setError("")
    try {
      await fn(...args)
      if (message) toast(message)
      load()
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function invite(kind, user) {
    setError("")
    try {
      const res = await api.createInvite({ kind, user, note: note.trim() })
      setLink({ url: linkFor(res.token), kind, expires: res.expires })
      setNote("")
      load()
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(link.url)
    toast("הקישור הועתק")
  }

  async function startRemove(u) {
    setError("")
    setConfirmText("")
    try {
      setRemoving({ user: u, plan: await api.removalPlan(u.id) })
    } catch (err) {
      setError(api.errorMessage(err))
    }
  }

  const doRemove = run(async () => {
    await api.removeUser(removing.user.id, confirmText)
    setRemoving(null)
  }, "המשתמש הוסר")

  return html`<section class="card admin">
    <h3 class="section-title">משתמשים והזמנות</h3>
    <p class="muted small">קישור הזמנה עובד פעם אחת ותקף 7 ימים. הוא מוצג רק עכשיו, אז שלח אותו מיד.</p>
    <label>הערה (לא חובה, למשל שם)<input value=${note} maxlength="100" onInput=${(e) => setNote(e.target.value)} /></label>
    <div class="actions">
      <button onClick=${() => invite("new_household")}><${Icon} name="plus" size=${16} />הזמנה לחשבון נפרד</button>
      <button onClick=${() => invite("join_household")}><${Icon} name="plus" size=${16} />הזמנה למשק הבית שלי</button>
    </div>
    ${link && html`<div class="notice">
      <div>${KIND[link.kind]}:</div>
      <bdi dir="ltr" class="code invite-link">${link.url}</bdi>
      <div class="actions"><button class="primary small" onClick=${copy}><${Icon} name="copy" size=${16} />העתקה</button><button class="ghost small" onClick=${() => setLink(null)}>סגירה</button></div>
    </div>`}

    ${invites.length > 0 && html`<details class="invites">
      <summary>הזמנות אחרונות (${invites.filter((i) => i.status === "open").length} פתוחות)</summary>
      <ul class="history">${invites.slice(0, 20).map((i) => html`<li key=${i.id}>
        <span>${KIND[i.kind]}${i.note ? ` · ${i.note}` : ""}${i.user ? ` · ${i.user}` : ""}</span>
        <span class="muted">${STATUS[i.status]}${i.used_by ? ` · ${i.used_by}` : ""}</span>
        ${i.status === "open" && html`<button class="ghost small" onClick=${() => run(api.revokeInvite, "ההזמנה בוטלה")(i.id)}>ביטול</button>`}
      </li>`)}</ul>
    </details>`}

    <h4 class="section-title">משתמשים</h4>
    ${users === null && html`<div class="skeleton" style="height:56px"></div>`}
    <ul class="user-list">${(users || []).map((u) => html`<li key=${u.id}>
      <div><bdi dir="ltr">${u.email}</bdi>${u.is_admin ? html` <span class="pill">מנהל</span>` : ""}${u.disabled ? html` <span class="pill danger">מושבת</span>` : ""}</div>
      <div class="muted small">${u.household.name}${u.household.id === me.household.id ? " (שלי)" : ""}</div>
      ${u.id !== me.id && !u.is_admin && html`<div class="actions">
        ${u.disabled
          ? html`<button class="small" onClick=${() => run(api.enableUser, "המשתמש הופעל")(u.id)}>הפעלה</button>`
          : html`<button class="small" onClick=${() => run(api.disableUser, "המשתמש הושבת")(u.id)}>השבתה</button>`}
        <button class="small" onClick=${() => invite("reset", u.id)}>קישור לסיסמה חדשה</button>
        <button class="small danger" onClick=${() => startRemove(u)}>הסרה</button>
      </div>`}
    </li>`)}</ul>

    ${removing && html`<div class="notice danger">
      <b>הסרת <bdi dir="ltr">${removing.user.email}</bdi></b>
      <p>${removing.plan.household_deleted
        ? "הוא היחיד במשק הבית שלו, ולכן יימחק כל משק הבית:"
        : `ימחקו רק הפריטים הפרטיים שלו. ${removing.plan.transfer.count} פריטים משותפים יעברו ל-${removing.plan.transfer.to}.`}</p>
      <p>${Object.entries(removing.plan.delete).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${COLL[k]}`).join(" · ") || "אין פריטים למחיקה"}${removing.plan.files ? ` · ${removing.plan.files} קבצים` : ""}</p>
      <p>אי אפשר לבטל. הקלד את האימייל שלו כדי לאשר:</p>
      <input dir="ltr" value=${confirmText} onInput=${(e) => setConfirmText(e.target.value)} />
      <div class="actions">
        <button class="danger" disabled=${confirmText.trim().toLowerCase() !== removing.user.email.toLowerCase()} onClick=${doRemove}>הסרה סופית</button>
        <button class="ghost" onClick=${() => setRemoving(null)}>ביטול</button>
      </div>
    </div>`}
    ${error && html`<p class="error">${error}</p>`}
    <p class="muted small">שחזור מגיבוי מלא מחזיר את כל המשתמשים יחד לאותה נקודה. לשחזור של משק בית אחד יש רק את ייצוא ה-JSON שלו (בלי קבצים).</p>
  </section>`
}
