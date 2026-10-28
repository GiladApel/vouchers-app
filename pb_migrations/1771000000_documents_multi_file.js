/// <reference path="../pb_data/types.d.ts" />

// A document can hold several files (e.g. both sides of an ID, a contract plus its signed annex). Existing documents
// keep their one file.
migrate((app) => {
  const documents = app.findCollectionByNameOrId("documents")
  documents.fields.getByName("file").maxSelect = 10
  app.save(documents)
}, (app) => {
  const documents = app.findCollectionByNameOrId("documents")
  documents.fields.getByName("file").maxSelect = 1
  app.save(documents)
})
