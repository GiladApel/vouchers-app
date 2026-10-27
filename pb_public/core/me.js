import { useEffect, useState } from "../vendor/hooks.mjs"

// The signed-in user and their household (from GET /api/me). Forms use it to show the private/shared control only when
// the household has more than one member.
let me = null
const listeners = new Set()

export const getMe = () => me
export function setMe(next) {
  me = next
  listeners.forEach((fn) => fn(next))
}

export function useMe() {
  const [value, set] = useState(me)
  useEffect(() => {
    listeners.add(set)
    set(me)
    return () => listeners.delete(set)
  }, [])
  return value
}

export const VISIBILITY = [["shared", "משותף למשק הבית"], ["private", "פרטי, רק אני"]]
export const memberCount = (m) => m?.household?.members?.length || 1
