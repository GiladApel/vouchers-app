/// <reference path="../pb_data/types.d.ts" />

// Multi-user M3: invite links, disabled users, per-household storage cap, fewer daily backups.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users")
  const households = app.findCollectionByNameOrId("households")

  // Hook-only: tokens are stored as SHA-256 hashes; the link itself is shown once to the admin.
  app.save(new Collection({
    type: "base",
    name: "invites",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "text", name: "token_hash", required: true, max: 64 },
      { type: "select", name: "kind", required: true, maxSelect: 1, values: ["new_household", "join_household", "reset"] },
      { type: "relation", name: "household", maxSelect: 1, collectionId: households.id, cascadeDelete: false },
      { type: "relation", name: "user", maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "text", name: "note", max: 100 },
      { type: "date", name: "expires", required: true },
      { type: "date", name: "used_at" },
      { type: "relation", name: "used_by", maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "relation", name: "created_by", maxSelect: 1, collectionId: users.id, cascadeDelete: false },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_invites_token_hash ON invites (token_hash)"],
  }))

  // Disabled users can't sign in (existing tokens are cut by refreshTokenKey() in the admin route).
  users.authRule = "disabled != true"
  app.save(users)

  // Admin can raise one household's upload cap; empty = HOUSEHOLD_STORAGE_MB (default 200).
  households.fields.add(new NumberField({ name: "storage_mb", min: 0 }))
  app.save(households)

  const settings = app.settings()
  const rules = settings.rateLimits.rules.map((r) => ({ label: r.label, audience: r.audience, maxRequests: r.maxRequests, duration: r.duration }))
  if (!rules.some((r) => r.label === "/api/invites/")) rules.push({ label: "/api/invites/", audience: "", maxRequests: 10, duration: 60 })
  unmarshal({ rateLimits: { rules }, backups: { cronMaxKeep: 5 } }, settings)
  app.save(settings)
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("invites")) } catch (_) {}
  const users = app.findCollectionByNameOrId("users")
  users.authRule = ""
  app.save(users)
  const households = app.findCollectionByNameOrId("households")
  households.fields.removeByName("storage_mb")
  app.save(households)
  const settings = app.settings()
  const rules = settings.rateLimits.rules.filter((r) => r.label !== "/api/invites/").map((r) => ({ label: r.label, audience: r.audience, maxRequests: r.maxRequests, duration: r.duration }))
  unmarshal({ rateLimits: { rules }, backups: { cronMaxKeep: 7 } }, settings)
  app.save(settings)
})
