/// <reference path="../pb_data/types.d.ts" />

// Multi-user M4: alerts are acked per recipient, so a failed send is retried only for that member.
migrate((app) => {
  const sent = app.findCollectionByNameOrId("alerts_sent")
  const users = app.findCollectionByNameOrId("users")
  sent.fields.add(new RelationField({ name: "user", maxSelect: 1, collectionId: users.id, cascadeDelete: true }))
  sent.indexes = ["CREATE UNIQUE INDEX idx_alerts_sent_user_unique ON alerts_sent (deadline, due_date, threshold, user)"]
  app.save(sent)

  // Every alert before M4 went to the one admin mailbox.
  const admins = app.findRecordsByFilter("users", "is_admin = true", "created", 1, 0)
  for (const r of app.findRecordsByFilter("alerts_sent", "user = ''", "", 100000, 0)) {
    if (!admins.length) {
      app.delete(r)
      continue
    }
    r.set("user", admins[0].id)
    app.save(r)
  }
}, (app) => {
  const admins = app.findRecordsByFilter("users", "is_admin = true", "created", 1, 0)
  for (const r of app.findRecordsByFilter("alerts_sent", "user != {:a}", "", 100000, 0, { a: admins.length ? admins[0].id : "" })) app.delete(r)
  const sent = app.findCollectionByNameOrId("alerts_sent")
  sent.fields.removeByName("user")
  sent.indexes = ["CREATE UNIQUE INDEX idx_alerts_sent_unique ON alerts_sent (deadline, due_date, threshold)"]
  app.save(sent)
})
