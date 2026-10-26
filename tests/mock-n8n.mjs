// Stand-in for the n8n extract webhook (port 5679). Requires header x-webhook-secret: testsecret.
// classify → "warranty" when the payload starts with "WARR", otherwise "voucher".
import http from "node:http"
http.createServer((req, res) => {
  let b = ""
  req.on("data", (c) => (b += c))
  req.on("end", () => {
    if (req.headers["x-webhook-secret"] !== "testsecret") { res.writeHead(403); return res.end("{}") }
    const j = JSON.parse(b)
    res.writeHead(200, { "content-type": "application/json" })
    if (j.module === "classify") return res.end(JSON.stringify({ module: j.data.startsWith("WARR") ? "warranty" : "voucher", confidence: "high", reason: "mock" }))
    if (j.module === "warranty") return res.end(JSON.stringify({ readable: true, issue: null, items: [{ product: "Test", media: j.media_type }] }))
    res.end(JSON.stringify({ readable: true, issue: null, vouchers: [{ store: "Test", media: j.media_type }] }))
  })
}).listen(5679, "127.0.0.1")
