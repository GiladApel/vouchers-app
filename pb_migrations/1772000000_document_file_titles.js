/// <reference path="../pb_data/types.d.ts" />

// Optional title per file of a document ("front", "back", "signed annex"), keyed by stored file name so titles
// survive reordering. A file field can't carry per-file metadata itself. Also a thumbnail size for the file grid.
migrate((app) => {
  const documents = app.findCollectionByNameOrId("documents")
  documents.fields.add(new JSONField({ name: "file_titles", maxSize: 20000 }))
  documents.fields.getByName("file").thumbs = ["400x400"]
  app.save(documents)
}, (app) => {
  const documents = app.findCollectionByNameOrId("documents")
  documents.fields.removeByName("file_titles")
  documents.fields.getByName("file").thumbs = []
  app.save(documents)
})
