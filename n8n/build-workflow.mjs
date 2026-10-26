// Builds vouchers-extract.json from the Code node sources: node n8n/build-workflow.mjs
import { readFileSync, writeFileSync } from "node:fs"

const dir = new URL(".", import.meta.url)
const code = (f) => readFileSync(new URL(f, dir), "utf8")

// Free-tier model. Change here and rebuild; verify the name still exists in Google AI Studio.
const MODEL = "gemini-2.5-flash"
const GEMINI_CREDENTIAL_ID = "N5RLZL0pIzlHYbZc"
const GEMINI_CREDENTIAL_NAME = "Google Gemini(PaLM) Api account 2"

const workflow = {
  name: "Vouchers — Extract",
  nodes: [
    {
      id: "webhook", name: "Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0],
      webhookId: "2f6c0a52-3a1f-4a7e-9a55-7b0c5e8f4d11",
      parameters: { httpMethod: "POST", path: "vouchers-extract", authentication: "headerAuth", responseMode: "responseNode", options: {} },
      credentials: { httpHeaderAuth: { id: "REPLACE", name: "Vouchers webhook secret" } },
    },
    {
      id: "build", name: "Build Gemini request", type: "n8n-nodes-base.code", typeVersion: 2, position: [220, 0],
      parameters: { jsCode: code("build-request.js") },
    },
    {
      id: "valid", name: "Valid input?", type: "n8n-nodes-base.if", typeVersion: 2.2, position: [440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [{ id: "c1", leftValue: "={{ $json.ok }}", rightValue: true, operator: { type: "boolean", operation: "true", singleValue: true } }],
          combinator: "and",
        },
        options: {},
      },
    },
    {
      id: "gemini", name: "Gemini", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [660, -100],
      parameters: {
        method: "POST",
        url: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
        authentication: "predefinedCredentialType",
        nodeCredentialType: "googlePalmApi",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify($json.request) }}",
        options: { timeout: 110000, response: { response: { fullResponse: true, neverError: true } } },
      },
      credentials: { googlePalmApi: { id: GEMINI_CREDENTIAL_ID, name: GEMINI_CREDENTIAL_NAME } },
    },
    {
      id: "parse", name: "Parse Gemini response", type: "n8n-nodes-base.code", typeVersion: 2, position: [880, -100],
      parameters: { jsCode: code("parse-response.js") },
    },
    {
      id: "respond", name: "Respond", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [1100, 0],
      parameters: {
        respondWith: "json",
        responseBody: "={{ JSON.stringify($json.response) }}",
        options: { responseCode: "={{ $json.status }}" },
      },
    },
  ],
  connections: {
    "Webhook": { main: [[{ node: "Build Gemini request", type: "main", index: 0 }]] },
    "Build Gemini request": { main: [[{ node: "Valid input?", type: "main", index: 0 }]] },
    "Valid input?": { main: [[{ node: "Gemini", type: "main", index: 0 }], [{ node: "Respond", type: "main", index: 0 }]] },
    "Gemini": { main: [[{ node: "Parse Gemini response", type: "main", index: 0 }]] },
    "Parse Gemini response": { main: [[{ node: "Respond", type: "main", index: 0 }]] },
  },
  settings: {
    executionOrder: "v1",
    // Request bodies hold base64 images; keeping successful runs would bloat n8n's SQLite.
    saveDataSuccessExecution: "none",
    saveDataErrorExecution: "all",
    saveManualExecutions: false,
    executionTimeout: 150,
  },
}

writeFileSync(new URL("vouchers-extract.json", dir), JSON.stringify(workflow, null, 2) + "\n")

// Daily expiry email. PocketBase is reached over the docker network; the same shared secret as the extract webhook.
const SECRET_CREDENTIAL = { httpHeaderAuth: { id: "BFsnGgHn5JSjnyB0", name: "Vouchers webhook secret" } }
const PB = "http://pocketbase:8090/api/internal/alerts"

const alerts = {
  name: "Vouchers — Expiry alerts",
  nodes: [
    {
      id: "schedule", name: "Every day 09:00", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 9 }] } },
    },
    {
      id: "due", name: "Get due vouchers", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [220, 0],
      parameters: {
        method: "GET",
        url: PB + "/due",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        sendQuery: true,
        queryParameters: { parameters: [{ name: "today", value: "={{ $now.setZone('Asia/Jerusalem').toISODate() }}" }] },
        options: { timeout: 20000 },
      },
      credentials: SECRET_CREDENTIAL,
    },
    {
      id: "email", name: "Build email", type: "n8n-nodes-base.code", typeVersion: 2, position: [440, 0],
      parameters: { jsCode: code("alerts-build-email.js") },
    },
    {
      id: "gmail", name: "Send email", type: "n8n-nodes-base.gmail", typeVersion: 2.1, position: [660, 0],
      parameters: {
        resource: "message",
        operation: "send",
        sendTo: "gilad5670@gmail.com",
        subject: "={{ $json.subject }}",
        emailType: "html",
        message: "={{ $json.html }}",
        options: {},
      },
      credentials: { gmailOAuth2: { id: "akNbqJm5Bbwcfr63", name: "Gmail account" } },
    },
    {
      id: "ack", name: "Mark as sent", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [880, 0],
      parameters: {
        method: "POST",
        url: PB + "/ack",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ items: $('Build email').first().json.items.map((i) => ({ id: i.id, threshold: i.threshold })) }) }}",
        options: { timeout: 20000 },
      },
      credentials: SECRET_CREDENTIAL,
    },
  ],
  connections: {
    "Every day 09:00": { main: [[{ node: "Get due vouchers", type: "main", index: 0 }]] },
    "Get due vouchers": { main: [[{ node: "Build email", type: "main", index: 0 }]] },
    "Build email": { main: [[{ node: "Send email", type: "main", index: 0 }]] },
    "Send email": { main: [[{ node: "Mark as sent", type: "main", index: 0 }]] },
  },
  settings: { executionOrder: "v1", timezone: "Asia/Jerusalem", saveDataErrorExecution: "all", executionTimeout: 120 },
}

writeFileSync(new URL("vouchers-alerts.json", dir), JSON.stringify(alerts, null, 2) + "\n")
console.log("written")
