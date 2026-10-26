// n8n Code node "Parse Gemini response" (Run Once for All Items). HTTP Request runs with full response + never error.
const res = $input.first().json
const fail = (message) => [{ json: { status: 502, response: { message } } }]

if (res.statusCode !== 200) {
  return fail(`gemini api ${res.statusCode}: ${res.body?.error?.message || "error"}`)
}

const msg = res.body
if (msg.promptFeedback?.blockReason) return fail(`gemini blocked the request: ${msg.promptFeedback.blockReason}`)

const candidate = msg.candidates?.[0]
if (!candidate) return fail("gemini returned no result")
if (candidate.finishReason && candidate.finishReason !== "STOP") return fail(`gemini stopped early: ${candidate.finishReason}`)

const text = (candidate.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("")
let out
try {
  out = JSON.parse(text)
} catch (_) {
  return fail("gemini returned invalid json")
}

if (!out.module) {
  // Extraction output: PocketBase reads `items`; `vouchers` stays for the voucher shape.
  out.items = Array.isArray(out.items) ? out.items : Array.isArray(out.vouchers) ? out.vouchers : []
  if (Array.isArray(out.vouchers)) out.vouchers = out.items
}
return [{ json: { status: 200, response: out } }]
