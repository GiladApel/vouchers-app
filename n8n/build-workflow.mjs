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

// Daily expiry emails. PocketBase is reached over the docker network; the same shared secret as the extract webhook.
const SECRET_CREDENTIAL = { httpHeaderAuth: { id: "BFsnGgHn5JSjnyB0", name: "Vouchers webhook secret" } }
const PB = "http://pocketbase:8090/api/internal/alerts"

// One email per recipient: PocketBase returns a digest per user, each is sent on its own and acked only if Gmail accepted it.
// A failed send goes to the error output: the others are still acked, and the run then fails so the error handler emails Gilad.
const alerts = {
  name: "Vouchers — Expiry alerts",
  nodes: [
    {
      id: "schedule", name: "Every day 09:00", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 9 }] } },
    },
    {
      id: "due", name: "Get due digests", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [220, 0],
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
      id: "split", name: "One per recipient", type: "n8n-nodes-base.splitOut", typeVersion: 1, position: [440, 0],
      parameters: { fieldToSplitOut: "digests", include: "noOtherFields", options: {} },
    },
    {
      id: "email", name: "Build email", type: "n8n-nodes-base.code", typeVersion: 2, position: [660, 0],
      parameters: { jsCode: code("alerts-build-email.js"), mode: "runOnceForEachItem" },
    },
    {
      id: "gmail", name: "Send email", type: "n8n-nodes-base.gmail", typeVersion: 2.1, position: [880, 0],
      onError: "continueErrorOutput",
      parameters: {
        resource: "message",
        operation: "send",
        sendTo: "={{ $json.email }}",
        subject: "={{ $json.subject }}",
        emailType: "html",
        message: "={{ $json.html }}",
        options: { senderName: "השוברים שלי", appendAttribution: false },
      },
      credentials: { gmailOAuth2: { id: "akNbqJm5Bbwcfr63", name: "Gmail account" } },
    },
    {
      id: "ack", name: "Mark as sent", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [1100, 0],
      parameters: {
        method: "POST",
        url: PB + "/ack",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ items: $('Build email').item.json.ack }) }}",
        options: { timeout: 20000 },
      },
      credentials: SECRET_CREDENTIAL,
    },
    {
      // Below "Mark as sent" on the canvas: v1 execution order runs the upper branch (the acks) first.
      id: "failed", name: "Some emails failed", type: "n8n-nodes-base.stopAndError", typeVersion: 1, position: [1100, 220],
      parameters: { errorMessage: "Some daily digest emails failed to send. They were not marked as sent, so they go out again tomorrow." },
    },
  ],
  connections: {
    "Every day 09:00": { main: [[{ node: "Get due digests", type: "main", index: 0 }]] },
    "Get due digests": { main: [[{ node: "One per recipient", type: "main", index: 0 }]] },
    "One per recipient": { main: [[{ node: "Build email", type: "main", index: 0 }]] },
    "Build email": { main: [[{ node: "Send email", type: "main", index: 0 }]] },
    "Send email": { main: [[{ node: "Mark as sent", type: "main", index: 0 }], [{ node: "Some emails failed", type: "main", index: 0 }]] },
  },
  settings: { executionOrder: "v1", timezone: "Asia/Jerusalem", saveDataErrorExecution: "all", executionTimeout: 120 },
}

const ERROR_WORKFLOW_ID = "2yRLeLChZZmvhyoS" // existing generic handler: emails the failed workflow's name, node and error
alerts.settings.errorWorkflow = ERROR_WORKFLOW_ID
writeFileSync(new URL("vouchers-alerts.json", dir), JSON.stringify(alerts, null, 2) + "\n")

// Weekly offsite backup: the host encrypts a fresh PocketBase backup at 03:45 (deploy/offsite-backup.sh); n8n only
// ever handles that ciphertext. It downloads the newest one (404 if none from the last 24 h fails the run) and uploads it.
const DRIVE = { googleDriveOAuth2Api: { id: "WZLhXJrXSIfyZCbW", name: "Google Drive account" } }
const FOLDER_NAME = "Vouchers backups"
const BACKUP = "http://pocketbase:8090/api/internal/backup/offsite"
const BACKUP_ALERT_MB = 100 // the run fails (error email) after uploading a backup bigger than this

const backup = {
  name: "Vouchers — Weekly Drive backup",
  nodes: [
    {
      id: "schedule", name: "Sunday 04:00", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: "weeks", weeksInterval: 1, triggerAtDay: [0], triggerAtHour: 4 }] } },
    },
    {
      id: "find", name: "Find folder", type: "n8n-nodes-base.googleDrive", typeVersion: 3, position: [220, 0],
      alwaysOutputData: true,
      parameters: {
        resource: "fileFolder",
        operation: "search",
        searchMethod: "query",
        queryString: `name = '${FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        returnAll: false,
        limit: 1,
        filter: {},
        options: {},
      },
      credentials: DRIVE,
    },
    {
      id: "has", name: "Folder exists?", type: "n8n-nodes-base.if", typeVersion: 2.2, position: [440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [{ id: "c1", leftValue: "={{ !!$json.id }}", rightValue: true, operator: { type: "boolean", operation: "true", singleValue: true } }],
          combinator: "and",
        },
        options: {},
      },
    },
    {
      id: "create-folder", name: "Create folder", type: "n8n-nodes-base.googleDrive", typeVersion: 3, position: [660, 100],
      parameters: {
        resource: "folder",
        operation: "create",
        name: FOLDER_NAME,
        folderId: { __rl: true, value: "root", mode: "list", cachedResultName: "/ (Root folder)" },
        options: {},
      },
      credentials: DRIVE,
    },
    {
      id: "folder-id", name: "Folder id", type: "n8n-nodes-base.code", typeVersion: 2, position: [880, 0],
      parameters: { jsCode: "return [{ json: { folderId: $input.first().json.id } }]" },
    },
    {
      id: "latest", name: "Latest encrypted backup", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [1100, 0],
      parameters: {
        method: "GET",
        url: BACKUP + "/latest",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        options: { timeout: 20000 },
      },
      credentials: SECRET_CREDENTIAL,
    },
    {
      id: "download", name: "Download backup", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [1320, 0],
      parameters: {
        method: "GET",
        url: "={{ '" + BACKUP + "/' + $json.name }}",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        options: { timeout: 300000, response: { response: { responseFormat: "file", outputPropertyName: "data" } } },
      },
      credentials: SECRET_CREDENTIAL,
    },
    {
      id: "upload", name: "Upload to Drive", type: "n8n-nodes-base.googleDrive", typeVersion: 3, position: [1540, 0],
      parameters: {
        resource: "file",
        operation: "upload",
        inputDataFieldName: "data",
        name: "={{ $('Latest encrypted backup').first().json.name }}",
        folderId: { __rl: true, mode: "id", value: "={{ $('Folder id').first().json.folderId }}" },
        options: {},
      },
      credentials: DRIVE,
    },
    {
      id: "size", name: "Backup too big?", type: "n8n-nodes-base.if", typeVersion: 2.2, position: [1760, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [{ id: "c1", leftValue: "={{ $('Latest encrypted backup').first().json.size_mb }}", rightValue: BACKUP_ALERT_MB, operator: { type: "number", operation: "gt" } }],
          combinator: "and",
        },
        options: {},
      },
    },
    {
      id: "size-alert", name: "Size alert", type: "n8n-nodes-base.stopAndError", typeVersion: 1, position: [1980, 0],
      parameters: { errorMessage: `={{ 'Backup uploaded, but it is ' + $('Latest encrypted backup').first().json.size_mb + ' MB (alert above ${BACKUP_ALERT_MB} MB). Check disk and household storage.' }}` },
    },
  ],
  connections: {
    "Sunday 04:00": { main: [[{ node: "Find folder", type: "main", index: 0 }]] },
    "Find folder": { main: [[{ node: "Folder exists?", type: "main", index: 0 }]] },
    "Folder exists?": { main: [[{ node: "Folder id", type: "main", index: 0 }], [{ node: "Create folder", type: "main", index: 0 }]] },
    "Create folder": { main: [[{ node: "Folder id", type: "main", index: 0 }]] },
    "Folder id": { main: [[{ node: "Latest encrypted backup", type: "main", index: 0 }]] },
    "Latest encrypted backup": { main: [[{ node: "Download backup", type: "main", index: 0 }]] },
    "Download backup": { main: [[{ node: "Upload to Drive", type: "main", index: 0 }]] },
    "Upload to Drive": { main: [[{ node: "Backup too big?", type: "main", index: 0 }]] },
    "Backup too big?": { main: [[{ node: "Size alert", type: "main", index: 0 }], []] },
  },
  settings: {
    executionOrder: "v1", timezone: "Asia/Jerusalem", saveDataErrorExecution: "all", saveDataSuccessExecution: "none",
    executionTimeout: 900, errorWorkflow: ERROR_WORKFLOW_ID,
  },
}

writeFileSync(new URL("vouchers-backup.json", dir), JSON.stringify(backup, null, 2) + "\n")
console.log("written")
