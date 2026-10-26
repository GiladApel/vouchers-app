// App shell only. API calls and files are never cached: a stale balance at the register costs money.
const CACHE = "shell-v2"
const SHELL = [
  "/", "/index.html", "/styles.css", "/app.js", "/ui.js", "/fonts/heebo-hebrew-wght-normal.woff2", "/fonts/heebo-latin-wght-normal.woff2", "/api.js", "/util.js", "/upload.js", "/barcode.js",
  "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png",
  "/vendor/preact.mjs", "/vendor/hooks.mjs", "/vendor/htm.mjs", "/vendor/pocketbase.mjs",
  "/vendor/qrcode.mjs", "/vendor/JsBarcode.all.min.js",
]

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_/")) return
  // Network first so deploys show up immediately; cache is the offline fallback.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(e.request, copy))
        }
        return res
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("/index.html"))),
  )
})
