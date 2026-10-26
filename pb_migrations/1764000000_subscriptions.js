/// <reference path="../pb_data/types.d.ts" />

// Phase 2: subscriptions. Additive only; service_key and deadlines are maintained by hooks.
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const users = app.findCollectionByNameOrId("users")
  app.save(new Collection({
    type: "base",
    name: "subscriptions",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: AUTH,
    updateRule: AUTH + " && @request.body.owner:isset = false",
    deleteRule: AUTH,
    fields: [
      { type: "text", name: "service", required: true, max: 200 },
      { type: "text", name: "service_key", max: 200 },
      { type: "number", name: "amount", required: true, min: 0 },
      { type: "select", name: "currency", maxSelect: 1, values: ["ILS", "USD", "EUR"] },
      { type: "select", name: "cycle", required: true, maxSelect: 1, values: ["weekly", "monthly", "quarterly", "semiannual", "yearly"] },
      { type: "date", name: "next_billing" },
      { type: "select", name: "status", required: true, maxSelect: 1, values: ["active", "paused", "cancelled"] },
      { type: "select", name: "category", maxSelect: 1, values: ["streaming", "software", "telecom", "insurance", "fitness", "news", "cloud", "other"] },
      { type: "text", name: "payment_hint", max: 100 },
      { type: "date", name: "last_seen" },
      { type: "select", name: "source", maxSelect: 1, values: ["screenshot", "email", "statement", "manual"] },
      {
        type: "file", name: "image", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"], thumbs: ["480x0"],
      },
      { type: "text", name: "notes", max: 5000 },
      { type: "json", name: "extraction", maxSize: 200000 },
      { type: "select", name: "visibility", required: true, maxSelect: 1, values: ["shared", "private"] },
      { type: "relation", name: "owner", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_subscriptions_status_key ON subscriptions (status, service_key)"],
  }))
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("subscriptions")) } catch (_) {}
})
