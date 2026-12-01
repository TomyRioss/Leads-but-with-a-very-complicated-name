// Lead Suite por negocio: lead_batches / lead_contacts / scheduled_messages / lead_suite_reports pasan a colgar de un negocio.
// leads.registered_in_business marca el lead que se agregó a este negocio sin cobrar porque la cuenta ya lo tenía en otro.
// businesses.active permite el borrado lógico (nada se borra: los filtros excluyen los negocios inactivos).
// Los campos son opcionales y sin borrado en cascada; el backfill vive en 1796310000_backfill_business_lead_suite.js.
migrate((app) => {
  const businesses = app.findCollectionByNameOrId("businesses");
  const relation = (name) => new RelationField({ name, required: false, collectionId: businesses.id, cascadeDelete: false, maxSelect: 1 });

  // Primero las columnas de cada colección y después los índices que las referencian (patrón de 1795800000).
  const addColumn = (collectionName, field) => {
    const collection = app.findCollectionByNameOrId(collectionName);
    if (collection.fields.getByName(field.name)) return;
    collection.fields.add(field);
    app.save(collection);
  };
  addColumn("lead_batches", relation("business"));
  addColumn("lead_contacts", relation("business"));
  addColumn("scheduled_messages", relation("business"));
  addColumn("lead_suite_reports", relation("business"));
  addColumn("leads", relation("registered_in_business"));
  addColumn("businesses", new BoolField({ name: "active" }));
  // El campo nuevo arranca en false: los negocios existentes quedan activos en la misma migración (el código trata active=false como borrado).
  while (true) {
    const inactive = app.findRecordsByFilter("businesses", "active = false", "id", 500, 0);
    if (inactive.length === 0) break;
    for (const business of inactive) {
      business.set("active", true);
      app.save(business);
    }
    if (inactive.length < 500) break;
  }

  const setIndexes = (collectionName, keep, add) => {
    const collection = app.findCollectionByNameOrId(collectionName);
    const names = add.map((sql) => sql.match(/INDEX (\w+)/)[1]);
    collection.indexes = [...collection.indexes.filter((sql) => keep(sql) && !names.some((name) => sql.includes(name))), ...add];
    app.save(collection);
  };
  setIndexes("lead_batches", () => true, ["CREATE INDEX idx_lead_batches_user_business_created ON lead_batches (user, business, created_at)"]);
  setIndexes("lead_contacts", () => true, [
    "CREATE INDEX idx_lead_contacts_user_business_contacted ON lead_contacts (user, business, contacted_at)",
    "CREATE INDEX idx_lead_contacts_business_whatsapp_ref ON lead_contacts (business, whatsapp_ref)",
  ]);
  setIndexes("scheduled_messages", () => true, ["CREATE INDEX idx_scheduled_messages_business_status ON scheduled_messages (business, status, send_at)"]);
  // Un reporte por (usuario, negocio, semana): reemplaza el único (usuario, semana).
  setIndexes("lead_suite_reports", (sql) => !sql.includes("idx_lead_suite_reports_user_week"), [
    "CREATE UNIQUE INDEX idx_lead_suite_reports_user_business_week ON lead_suite_reports (user, business, week_start)",
  ]);
}, (app) => {
  const dropIndexes = (collectionName, names, restore = []) => {
    const collection = app.findCollectionByNameOrId(collectionName);
    collection.indexes = [...collection.indexes.filter((sql) => !names.some((name) => sql.includes(name))), ...restore];
    app.save(collection);
  };
  const dropColumn = (collectionName, name) => {
    const collection = app.findCollectionByNameOrId(collectionName);
    if (!collection.fields.getByName(name)) return;
    collection.fields.removeByName(name);
    app.save(collection);
  };

  // Un reporte por (usuario, semana): se conserva el más reciente de cada par antes de volver al índice único viejo.
  const seen = new Set();
  let offset = 0;
  while (true) {
    const rows = app.findRecordsByFilter("lead_suite_reports", "", "-updated,id", 500, offset);
    if (rows.length === 0) break;
    for (const row of rows) {
      const key = String(row.get("user")) + "|" + String(row.get("week_start"));
      if (seen.has(key)) app.delete(row);
      else seen.add(key);
    }
    offset += rows.length;
  }

  dropIndexes("lead_suite_reports", ["idx_lead_suite_reports_user_business_week"], ["CREATE UNIQUE INDEX idx_lead_suite_reports_user_week ON lead_suite_reports (user, week_start)"]);
  dropIndexes("scheduled_messages", ["idx_scheduled_messages_business_status"]);
  dropIndexes("lead_contacts", ["idx_lead_contacts_user_business_contacted", "idx_lead_contacts_business_whatsapp_ref"]);
  dropIndexes("lead_batches", ["idx_lead_batches_user_business_created"]);
  dropColumn("businesses", "active");
  dropColumn("leads", "registered_in_business");
  dropColumn("lead_suite_reports", "business");
  dropColumn("scheduled_messages", "business");
  dropColumn("lead_contacts", "business");
  dropColumn("lead_batches", "business");
});
