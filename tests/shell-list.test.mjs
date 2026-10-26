// Every app module under pb_public must be in the service worker's SHELL list, or the PWA breaks offline.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../pb_public/", import.meta.url))
const sw = readFileSync(join(root, "sw.js"), "utf8")
const shell = JSON.parse(sw.slice(sw.indexOf("[", sw.indexOf("const SHELL")), sw.indexOf("]", sw.indexOf("const SHELL")) + 1).replace(/,\s*]/, "]"))

const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name !== "vendor") walk(p)
    } else if (name.endsWith(".js") && name !== "sw.js") {
      files.push("/" + relative(root, p).split("\\").join("/"))
    }
  }
}
walk(root)

const missing = files.filter((f) => !shell.includes(f))
const stale = shell.filter((f) => f.endsWith(".js") && !f.startsWith("/vendor/") && !files.includes(f))
console.log(missing.length || stale.length ? `FAIL missing: ${missing.join(", ") || "-"} · stale: ${stale.join(", ") || "-"}` : `PASS service worker lists all ${files.length} app modules`)
process.exit(missing.length || stale.length ? 1 : 0)
