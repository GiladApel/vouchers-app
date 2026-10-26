/// <reference path="../pb_data/types.d.ts" />

// Phase 3: documents archive. Manual only: nothing here is ever sent to an AI provider.
migrate((app) => {
  const AUTH = '@request.auth.id != "" && @request.auth.collectionName = "users"'
  const users = app.findCollectionByNameOrId("users")
  app.save(new Collection({
    type: "base",
    name: "documents",
    listRule: AUTH,
    viewRule: AUTH,
    createRule: AUTH,
    updateRule: AUTH + " && @request.body.owner:isset = false",
    deleteRule: AUTH,
    fields: [
      {
        type: "file", name: "file", required: true, maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"], thumbs: ["480x0"],
      },
      { type: "text", name: "title", required: true, max: 300 },
      {
        type: "select", name: "doc_type", maxSelect: 1,
        values: ["id", "passport", "driving_license", "vehicle_license", "insurance", "contract", "certificate", "medical", "tax", "other"],
      },
      { type: "text", name: "issuer", max: 300 },
      { type: "date", name: "expiry_date" },
      { type: "text", name: "notes", max: 5000 },
      { type: "bool", name: "archived" },
      { type: "select", name: "visibility", required: true, maxSelect: 1, values: ["shared", "private"] },
      { type: "relation", name: "owner", required: true, maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_documents_expiry ON documents (expiry_date)",
      "CREATE INDEX idx_documents_type ON documents (doc_type)",
    ],
  }))
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("documents")) } catch (_) {}
})
