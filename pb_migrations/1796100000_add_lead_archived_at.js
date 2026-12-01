// Archivar leads en "Mis leads" (Lead Suite): vacío = activo, con fecha = archivado (se oculta de la lista y de las exportaciones).
// Solo el servidor (superuser) lo escribe; los leads mantienen sus reglas de API.
const indexName = "idx_leads_archived_at";

migrate((app) => {
  const leads = app.findCollectionByNameOrId("leads");
  if (!leads.fields.getByName("archived_at")) {
    leads.fields.add(new DateField({ name: "archived_at" }));
    app.save(leads);
  }
  // Primero se guarda la columna y después el índice que la referencia (patrón de 1794500000).
  const saved = app.findCollectionByNameOrId("leads");
  if (!saved.indexes.some((index) => index.includes(indexName))) {
    saved.indexes = [...saved.indexes, `CREATE INDEX ${indexName} ON leads (archived_at) WHERE archived_at != ''`];
    app.save(saved);
  }
}, (app) => {
  const leads = app.findCollectionByNameOrId("leads");
  leads.indexes = leads.indexes.filter((index) => !index.includes(indexName));
  if (leads.fields.getByName("archived_at")) leads.fields.removeByName("archived_at");
  app.save(leads);
});
