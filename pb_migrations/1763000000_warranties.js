/// <reference path="../pb_data/types.d.ts" />

// Phase 1: warranties & receipts. Additive only; deadlines are written by the hooks in main.pb.js.
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const users = app.findCollectionByNameOrId("users")
  app.save(new Collection({
    type: "base",
    name: "warranties",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: AUTH,
    updateRule: AUTH + " && @request.body.owner:isset = false",
    deleteRule: AUTH,
    fields: [
      { type: "text", name: "product", required: true, max: 300 },
      { type: "text", name: "store", max: 200 },
      { type: "date", name: "purchase_date" },
      { type: "number", name: "price", min: 0 },
      { type: "select", name: "currency", maxSelect: 1, values: ["ILS", "USD", "EUR"] },
      { type: "date", name: "warranty_end" },
      { type: "date", name: "return_end" },
      { type: "text", name: "serial", max: 200 },
      { type: "text", name: "notes", max: 5000 },
      {
        type: "file", name: "image", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"], thumbs: ["480x0"],
      },
      { type: "bool", name: "archived" },
      { type: "json", name: "extraction", maxSize: 200000 },
      { type: "select", name: "visibility", required: true, maxSelect: 1, values: ["shared", "private"] },
      { type: "relation", name: "owner", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_warranties_warranty_end ON warranties (warranty_end)",
      "CREATE INDEX idx_warranties_return_end ON warranties (return_end)",
    ],
  }))
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("warranties")) } catch (_) {}
})
