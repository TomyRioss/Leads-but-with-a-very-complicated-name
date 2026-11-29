// Cada negocio conecta su propio Gmail/Calendar/Drive: google_connections.business y único por negocio (antes único por user).
// Backfill: users.active_business si existe y es del mismo user; si no, su primer negocio por created; sin negocios queda vacío.
const BATCH = 500;

function allRecords(app, collection, sort) {
  const out = [];
  let offset = 0;
  while (true) {
    const records = app.findRecordsByFilter(collection, "", sort, BATCH, offset);
    if (records.length === 0) break;
    for (const record of records) out.push(record);
    offset += records.length;
  }
  return out;
}

function findOrNull(app, collection, id) {
  if (!id) return null;
  try {
    return app.findRecordById(collection, id);
  } catch {
    return null;
  }
}

migrate((app) => {
  const connections = app.findAllCollections().find((collection) => collection.name === "google_connections");
  if (!connections) return;
  const businesses = app.findCollectionByNameOrId("businesses");
  // Primero la columna, después el índice que la referencia.
  if (!connections.fields.getByName("business")) {
    connections.fields.add(new RelationField({ name: "business", required: false, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 }));
    app.save(connections);
  }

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

  for (const record of allRecords(app, "google_connections", "id")) {
    if (record.get("business")) continue;
    const userId = String(record.get("user") || "");
    if (!userId) continue;
    const businessId = businessFor(userId);
    if (!businessId) continue;
    record.set("business", businessId);
    app.save(record);
  }

  const saved = app.findCollectionByNameOrId("google_connections");
  saved.indexes = [
    "CREATE UNIQUE INDEX idx_google_connections_business ON google_connections (business) WHERE business != ''",
    "CREATE INDEX idx_google_connections_user ON google_connections (user)",
  ];
  app.save(saved);
}, (app) => {
  const connections = app.findAllCollections().find((collection) => collection.name === "google_connections");
  if (!connections || !connections.fields.getByName("business")) return;

  // Una fila por user: queda la del negocio activo; si no, la más reciente por updated.
  const byUser = new Map();
  for (const record of allRecords(app, "google_connections", "-updated,id")) {
    const userId = String(record.get("user") || "");
    if (!byUser.has(userId)) byUser.set(userId, []);
    byUser.get(userId).push(record);
  }
  for (const [userId, rows] of byUser) {
    if (rows.length < 2) continue;
    const user = findOrNull(app, "users", userId);
    const active = user ? String(user.get("active_business") || "") : "";
    const keep = (active && rows.find((row) => String(row.get("business") || "") === active)) || rows[0];
    for (const row of rows) {
      if (row.id !== keep.id) app.delete(row);
    }
  }

  // Primero los índices sin business, después se quita la columna.
  const saved = app.findCollectionByNameOrId("google_connections");
  saved.indexes = ["CREATE UNIQUE INDEX idx_google_connections_user ON google_connections (user)"];
  app.save(saved);
  const withoutBusiness = app.findCollectionByNameOrId("google_connections");
  withoutBusiness.fields.removeByName("business");
  app.save(withoutBusiness);
});
