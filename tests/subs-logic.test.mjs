// Unit tests for subscription math: node tests/subs-logic.test.mjs (no server needed).
import { createRequire } from "node:module"
import { monthlyCost, totals, flags, normalizeKey, CYCLE_DAYS } from "../pb_public/core/subs-logic.js"

const server = createRequire(import.meta.url)("../pb_hooks/lib/subs.js")

let pass = 0
let fail = 0
const check = (name, ok, extra = "") => {
  ok ? pass++ : fail++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra)
}
const near = (a, b) => Math.abs(a - b) < 1e-9

check("monthly cost: weekly 52/12, monthly 1, quarterly 1/3, semiannual 1/6, yearly 1/12",
  near(monthlyCost(12, "weekly"), 52) && monthlyCost(10, "monthly") === 10 && near(monthlyCost(30, "quarterly"), 10) && near(monthlyCost(60, "semiannual"), 10) && near(monthlyCost(120, "yearly"), 10))

const subs = [
  { id: "a", service: "Netflix", amount: 50, currency: "ILS", cycle: "monthly", status: "active" },
  { id: "b", service: "Cloud", amount: 120, currency: "ILS", cycle: "yearly", status: "active" },
  { id: "c", service: "Apple", amount: 10, currency: "USD", cycle: "monthly", status: "active" },
  { id: "d", service: "Gym", amount: 200, currency: "ILS", cycle: "monthly", status: "cancelled" },
  { id: "e", service: "Paused", amount: 99, currency: "ILS", cycle: "monthly", status: "paused" },
]
const t = totals(subs)
check("totals: active only, per currency, yearly = monthly x 12", near(t.monthly.ILS, 60) && t.monthly.USD === 10 && near(t.yearly.ILS, 720) && t.yearly.USD === 120, JSON.stringify(t))

const keys = [["Netflix", "netflix"], ["Netflix Inc.", "netflix"], ["NETFLIX.COM", "netflix"], ["נטפליקס", "netflix"], ["נטפליקס בע\"מ", "netflix"], ["Spotify AB", "spotifyab"], ["  Disney+ ", "disney"], ["Yes", "yes"], ["יס", "yes"], ["", ""]]
for (const [name, want] of keys) check(`key: "${name}" -> ${want || "empty"}`, normalizeKey(name) === want, normalizeKey(name))
const sample = ["Netflix", "Netflix Inc.", "נטפליקס בע\"מ", "Google LLC", "גוגל", "Amazon Prime", "Rami Levy .co.il", "My-Service_2", "אפל", "HOT"]
check("server and client normalise identically", sample.every((n) => server.normalizeKey(n) === normalizeKey(n)), sample.filter((n) => server.normalizeKey(n) !== normalizeKey(n)).join())

const today = "2026-10-26"
const dup = [
  { id: "1", service: "Netflix", service_key: "netflix", amount: 50, cycle: "monthly", status: "active", last_seen: today },
  { id: "2", service: "נטפליקס", service_key: "netflix", amount: 50, cycle: "monthly", status: "active", last_seen: today },
  { id: "3", service: "Cancelled", service_key: "cancelled", amount: 50, cycle: "monthly", status: "cancelled", last_seen: today },
]
check("duplicates: same key twice among active", JSON.stringify(flags(dup, today)) === JSON.stringify([{ ids: ["1", "2"], reason: "duplicate" }]), JSON.stringify(flags(dup, today)))
check("duplicates: cancelled copies are not counted", flags(dup.filter((s) => s.id !== "2"), today).length === 0)

const sim = [
  { id: "1", service: "A", service_key: "a", amount: 100, cycle: "monthly", status: "active", payment_hint: "1234", last_seen: today },
  { id: "2", service: "B", service_key: "b", amount: 102, cycle: "monthly", status: "active", payment_hint: "1234", last_seen: today },
  { id: "3", service: "C", service_key: "c", amount: 100, cycle: "monthly", status: "active", payment_hint: "9999", last_seen: today },
  { id: "4", service: "D", service_key: "d", amount: 100, cycle: "yearly", status: "active", payment_hint: "1234", last_seen: today },
  { id: "5", service: "E", service_key: "e", amount: 110, cycle: "monthly", status: "active", payment_hint: "1234", last_seen: today },
]
check("similar: amount within 3%, same cycle and card only", JSON.stringify(flags(sim, today)) === JSON.stringify([{ ids: ["1", "2"], reason: "similar" }]), JSON.stringify(flags(sim, today)))

const day = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10)
const old = (id, cycle, ago, extra = {}) => ({ id, service: id, service_key: id, amount: 10, cycle, status: "active", last_seen: day(-ago), ...extra })
const unused = flags([
  old("m-fresh", "monthly", 59), old("m-stale", "monthly", 61), old("y-fresh", "yearly", 700), old("y-stale", "yearly", 731),
  old("paused", "monthly", 400, { status: "paused" }), { ...old("no-seen", "monthly", 0), last_seen: "", created: day(-90) + " 00:00:00.000Z" },
], today).filter((f) => f.reason === "unused").map((f) => f.ids[0]).sort()
check("forgotten: active and not seen for more than 2 cycles", unused.join() === "m-stale,no-seen,y-stale", unused.join())
check("cycle days table", CYCLE_DAYS.monthly === 30 && CYCLE_DAYS.yearly === 365)

const adv = server.advance
check("advance: monthly keeps the day", adv("2026-03-15", "monthly") === "2026-04-15")
check("advance: 31 Jan + 1 month clamps to 28 Feb", adv("2026-01-31", "monthly") === "2026-02-28")
check("advance: leap year clamps to 29 Feb", adv("2028-01-31", "monthly") === "2028-02-29")
check("advance: quarterly across a year", adv("2026-11-30", "quarterly") === "2027-02-28")
check("advance: semiannual", adv("2026-08-31", "semiannual") === "2027-02-28")
check("advance: yearly from 29 Feb", adv("2028-02-29", "yearly") === "2029-02-28")
check("advance: weekly", adv("2026-12-28", "weekly") === "2027-01-04")

const sets = [subs.map((x) => ({ ...x, service_key: normalizeKey(x.service) })), dup, sim, [old("m-stale", "monthly", 61), old("y-fresh", "yearly", 700), old("y-stale", "yearly", 731), old("paused", "monthly", 400, { status: "paused" })]]
check("server flags() matches the client flags() on every sample set", sets.every((set) => JSON.stringify(server.flags(set, today)) === JSON.stringify(flags(set, today))))
check("server monthlyCost() matches the client", ["weekly", "monthly", "quarterly", "semiannual", "yearly"].every((c) => near(server.monthlyCost(37, c), monthlyCost(37, c))))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
