import { useEffect, useState } from "../vendor/hooks.mjs"

export const go = (path) => { location.hash = path }

// "#/m/vouchers/abc?x=1" → { parts: ["m", "vouchers", "abc"], query: { x: "1" } }
export function parseHash(hash) {
  const [path, qs = ""] = hash.replace(/^#\/?/, "").split("?")
  return { parts: path.split("/").filter(Boolean), query: Object.fromEntries(new URLSearchParams(qs)) }
}

export function useRoute() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener("hashchange", on)
    return () => removeEventListener("hashchange", on)
  }, [])
  return parseHash(hash)
}
