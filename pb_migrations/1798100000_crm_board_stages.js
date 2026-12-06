// CRM: columnas por tablero. Aditiva e idempotente; NO toca leads.contact_status.
//  - crm_lists.stages: JSON ordenado [{ id, label, status? }]. null = tablero viejo (las 6 etapas fijas). Las listas nuevas nacen con las 4 columnas por defecto.
//  - leads.crm_column: id de la columna propia del tablero (las que crea el usuario, sin status) donde está el contacto; "" = la que corresponde a su etapa.
migrate((app) => {
  const lists = app.findCollectionByNameOrId("crm_lists");
  if (!lists.fields.getByName("stages")) {
    lists.fields.add(new JSONField({ name: "stages", maxSize: 8000 }));
    app.save(lists);
  }
  const leads = app.findCollectionByNameOrId("leads");
  if (!leads.fields.getByName("crm_column")) {
    leads.fields.add(new TextField({ name: "crm_column", max: 32 }));
    app.save(leads);
  }
}, (app) => {
  const leads = app.findCollectionByNameOrId("leads");
  if (leads.fields.getByName("crm_column")) {
    leads.fields.removeByName("crm_column");
    app.save(leads);
  }
  const lists = app.findCollectionByNameOrId("crm_lists");
  if (lists.fields.getByName("stages")) {
    lists.fields.removeByName("stages");
    app.save(lists);
  }
});
