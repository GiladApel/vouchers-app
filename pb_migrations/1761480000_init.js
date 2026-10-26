/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'

  const users = app.findCollectionByNameOrId("users")
  unmarshal({
    createRule: null,
    listRule: "id = @request.auth.id",
    viewRule: "id = @request.auth.id",
    updateRule: "id = @request.auth.id",
    deleteRule: null,
    authToken: { duration: 30 * 24 * 3600 },
    passwordAuth: { enabled: true, identityFields: ["email"] },
    oauth2: { enabled: false },
    otp: { enabled: false },
  }, users)
  app.save(users)

  const vouchers = new Collection({
    type: "base",
    name: "vouchers",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: AUTH,
    // Balance may only change through /api/vouchers/{id}/balance so the usage log stays complete.
    updateRule: AUTH + " && @request.body.balance:isset = false",
    deleteRule: AUTH,
    fields: [
      { type: "text", name: "store", required: true, max: 200 },
      { type: "number", name: "amount", min: 0 },
      { type: "number", name: "balance", min: 0 },
      { type: "select", name: "currency", required: true, maxSelect: 1, values: ["ILS", "USD", "EUR"] },
      { type: "date", name: "expires_at" },
      { type: "text", name: "code", max: 500 },
      { type: "text", name: "pin", max: 100 },
      { type: "select", name: "barcode_type", maxSelect: 1, values: ["qr", "code128", "ean13", "code39", "none"] },
      { type: "text", name: "barcode_value", max: 2000 },
      { type: "text", name: "notes", max: 5000 },
      {
        type: "file", name: "image", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"], thumbs: ["480x0"],
      },
      { type: "bool", name: "marked_used" },
      { type: "json", name: "extraction", maxSize: 200000 },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_vouchers_expires_at ON vouchers (expires_at)"],
  })
  app.save(vouchers)

  const usage = new Collection({
    type: "base",
    name: "voucher_usage",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "voucher", required: true, maxSelect: 1, collectionId: vouchers.id, cascadeDelete: true },
      { type: "select", name: "kind", required: true, maxSelect: 1, values: ["use", "adjust"] },
      { type: "number", name: "amount" },
      { type: "number", name: "balance_after", min: 0 },
      { type: "text", name: "note", max: 500 },
      { type: "date", name: "used_at", required: true },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
    ],
    indexes: ["CREATE INDEX idx_voucher_usage_voucher ON voucher_usage (voucher)"],
  })
  app.save(usage)

  const alerts = new Collection({
    type: "base",
    name: "alert_log",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "voucher", required: true, maxSelect: 1, collectionId: vouchers.id, cascadeDelete: true },
      { type: "number", name: "threshold", required: true },
      { type: "date", name: "sent_at", required: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_alert_log_voucher_threshold ON alert_log (voucher, threshold)"],
  })
  app.save(alerts)

  const settings = app.settings()
  unmarshal({
    meta: { appName: "שוברים" },
    // Behind cloudflared every request comes from 127.0.0.1; rate limits need the real client IP.
    trustedProxy: { headers: ["CF-Connecting-IP"], useLeftmostIP: false },
    rateLimits: {
      enabled: true,
      rules: [
        { label: "*:auth", maxRequests: 3, duration: 10 },
        { label: "/api/vouchers/extract", maxRequests: 10, duration: 60 },
        { label: "/api/", maxRequests: 300, duration: 10 },
      ],
    },
    backups: { cron: "0 3 * * *", cronMaxKeep: 7 },
  }, settings)
  app.save(settings)
}, (app) => {
  for (const name of ["alert_log", "voucher_usage", "vouchers"]) {
    app.delete(app.findCollectionByNameOrId(name))
  }
})
