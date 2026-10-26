// Stand-in for the n8n extract webhook (port 5679). Requires header x-webhook-secret: testsecret.
// classify → "subscription" when the file/text starts with "SUBS", otherwise "voucher".
import http from "node:http"
http.createServer((req, res) => {
  let b = ""
  req.on("data", (c) => (b += c))
  req.on("end", () => {
    if (req.headers["x-webhook-secret"] !== "testsecret") { res.writeHead(403); return res.end("{}") }
    const j = JSON.parse(b)
    res.writeHead(200, { "content-type": "application/json" })
    const input = j.data || j.text || ""
    if (j.module === "classify") return res.end(JSON.stringify({ module: input.startsWith("DOCU") ? "document" : input.startsWith("SUBS") ? "subscription" : "voucher", confidence: "high", reason: "mock" }))
    if (j.module === "subscription") {
      const items = [{ service: "Netflix", amount: 49.9, currency: "ILS", cycle: "monthly", media: j.media_type || "text" }]
      if (input.startsWith("SUBS-STATEMENT")) items.push({ service: "Spotify", amount: 19.9, currency: "ILS", cycle: "monthly" }, { service: "נטפליקס", amount: 49.9, currency: "ILS", cycle: "monthly" })
      return res.end(JSON.stringify({ readable: true, issue: null, items }))
    }
    res.end(JSON.stringify({ readable: true, issue: null, vouchers: [{ store: "Test", media: j.media_type }] }))
  })
}).listen(5679, "127.0.0.1")
