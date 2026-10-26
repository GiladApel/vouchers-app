/// <reference path="../pb_data/types.d.ts" />

// The warranties tab was dropped from the UI (the collection and its data stay), so its emails would point at nothing.
// Turn the two alert rules off; re-enable them in #/settings or here if the module comes back.
migrate((app) => {
  for (const kind of ["warranty_end", "return_window"]) {
    try {
      const r = app.findFirstRecordByFilter("alert_rules", "kind = {:k}", { k: kind })
      r.set("enabled", false)
      app.save(r)
    } catch (_) {}
  }
}, (app) => {
  for (const kind of ["warranty_end", "return_window"]) {
    try {
      const r = app.findFirstRecordByFilter("alert_rules", "kind = {:k}", { k: kind })
      r.set("enabled", true)
      app.save(r)
    } catch (_) {}
  }
})
