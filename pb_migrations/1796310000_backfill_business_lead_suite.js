// Backfill de 1796300000: todo lo existente pasa al negocio activo del usuario (si es suyo) o a su primer negocio por created,id.
// Idempotente: solo toca filas sin negocio; businesses.active queda en true para todos. Sin negocios: la fila queda sin negocio.
const BATCH = 500;

function findOrNull(app, collection, id) {
  if (!id) return null;
  try {
    return app.findRecordById(collection, id);
  } catch {
    return null;
  }
}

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
  const resolved = new Map();
  const businessFor = (userId) => {
    if (resolved.has(userId)) return resolved.get(userId);
    let businessId = "";
    const user = findOrNull(app, "users", userId);
    const active = user ? String(user.get("active_business") || "") : "";
    const activeBusiness = findOrNull(app, "businesses", active);
    if (activeBusiness && String(activeBusiness.get("user")) === userId) {
      businessId = activeBusiness.id;
    } else {
      const first = app.findRecordsByFilter("businesses", "user = {:user}", "created,id", 1, 0, { user: userId });
      if (first.length > 0) businessId = first[0].id;
    }
    resolved.set(userId, businessId);
    return businessId;
  };
  const setBusiness = (row, businessId) => {
    if (!businessId) return false;
    row.set("business", businessId);
    app.save(row);
    return true;
  };

  // Negocios existentes: activos (el campo nuevo arranca en false).
  fillEach(app, "businesses", "active = false", (business) => {
    business.set("active", true);
    app.save(business);
    return true;
  });

  // Lotes primero: leads y contactos heredan el negocio del lote.
  fillEach(app, "lead_batches", "business = ''", (batch) => setBusiness(batch, businessFor(String(batch.get("user") || ""))));

  const batchBusiness = new Map();
  const businessOfBatch = (batchId) => {
    if (!batchId) return "";
    if (!batchBusiness.has(batchId)) {
      const batch = findOrNull(app, "lead_batches", batchId);
      batchBusiness.set(batchId, batch ? String(batch.get("business") || "") : "");
    }
    return batchBusiness.get(batchId);
  };

  // Contactos: negocio del lote del lead; si no hay, el del usuario.
  fillEach(app, "lead_contacts", "business = ''", (contact) => {
    const lead = findOrNull(app, "leads", String(contact.get("lead") || ""));
    const fromBatch = lead ? businessOfBatch(String(lead.get("batch") || "")) : "";
    return setBusiness(contact, fromBatch || businessFor(String(contact.get("user") || "")));
  });

  for (const collection of ["scheduled_messages", "lead_suite_reports"]) {
    fillEach(app, collection, "business = ''", (row) => setBusiness(row, businessFor(String(row.get("user") || ""))));
  }
}, () => {
  // Sin vuelta atrás útil: dejar el negocio asignado es inocuo y 1796300000 elimina las columnas al revertirse.
});
