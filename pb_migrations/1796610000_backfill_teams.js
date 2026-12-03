// Backfill de 1796600000: una fila owner en business_members por cada negocio existente (el dueño es business.user) y
// lead_batches.created_by = lead_batches.user. Idempotente: solo toca lo que falta; los negocios inactivos también quedan con su fila.
const BATCH = 500;

// Recorre las filas que cumplen `filter`; las que se asignan salen solas del filtro, las que no se pueden asignar se saltan con el offset.
function fillEach(app, collection, filter, assign) {
  let skipped = 0;
  while (true) {
    const rows = app.findRecordsByFilter(collection, filter, "id", BATCH, skipped);
    if (rows.length === 0) return;
    let skippedNow = 0;
    for (const row of rows) {
      if (!assign(row)) skippedNow += 1;
    }
    skipped += skippedNow;
    if (rows.length < BATCH) return;
  }
}

migrate((app) => {
  const members = app.findCollectionByNameOrId("business_members");
  let offset = 0;
  while (true) {
    const businesses = app.findRecordsByFilter("businesses", "id != ''", "id", BATCH, offset);
    if (businesses.length === 0) break;
    for (const business of businesses) {
      const owner = String(business.get("user") || "");
      if (!owner) continue;
      const found = app.findRecordsByFilter("business_members", "business = {:business} && user = {:user}", "id", 1, 0, { business: business.id, user: owner });
      if (found.length > 0) continue;
      const row = new Record(members);
      row.set("business", business.id);
      row.set("user", owner);
      row.set("role", "owner");
      row.set("monthly_cap", 0);
      row.set("active", true);
      app.save(row);
    }
    if (businesses.length < BATCH) break;
    offset += BATCH;
  }

  fillEach(app, "lead_batches", "created_by = '' && user != ''", (batch) => {
    batch.set("created_by", String(batch.get("user")));
    app.save(batch);
    return true;
  });
}, () => {
  // Sin vuelta atrás útil: dejar las filas es inocuo y 1796600000 elimina las colecciones y columnas al revertirse.
});
