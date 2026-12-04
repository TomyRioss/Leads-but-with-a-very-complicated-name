// CRM (/crm): reutiliza los leads de Lead Suite como contactos (la etapa es leads.contact_status). Agrega solo lo que no existía:
//  - crm_lists: listas de contactos por negocio y por vendedor (pestañas "General" y "+"; "General" = leads sin lista).
//  - crm_notes: notas de cada contacto (pestaña "Notas").
//  - leads.crm_list (relación a crm_lists, vacía = "General") y leads.crm_fields (JSON con los campos extra, "Agregar campo").
// Solo el servidor (superuser) lee y escribe: todas las reglas en null. Cada lectura filtra por user + business en lib/server/crm.ts.
const LISTS = "crm_lists";
const NOTES = "crm_notes";
const timestamps = [
  { name: "created", type: "autodate", onCreate: true, onUpdate: false },
  { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
];
const exists = (app, name) => app.findAllCollections().some((collection) => collection.name === name);

migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const businesses = app.findCollectionByNameOrId("businesses");
  const leads = app.findCollectionByNameOrId("leads");
  if (!exists(app, LISTS)) {
    app.save(new Collection({
      type: "base",
      name: LISTS,
      fields: [
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        { name: "created_by", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "name", type: "text", required: true, max: 40 },
        ...timestamps,
      ],
      indexes: ["CREATE INDEX idx_crm_lists_business_created_by ON crm_lists (business, created_by)"],
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    }));
  }
  const lists = app.findCollectionByNameOrId(LISTS);
  if (!exists(app, NOTES)) {
    app.save(new Collection({
      type: "base",
      name: NOTES,
      fields: [
        { name: "lead", type: "relation", required: true, collectionId: leads.id, cascadeDelete: true, maxSelect: 1 },
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "business", type: "relation", collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        { name: "author", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "body", type: "text", required: true, max: 2000 },
        ...timestamps,
      ],
      indexes: ["CREATE INDEX idx_crm_notes_lead_created ON crm_notes (lead, created)"],
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    }));
  }
  // Borrar una lista deja a sus leads en "General" (relación no requerida, sin cascada).
  if (!leads.fields.getByName("crm_list")) {
    leads.fields.add(new RelationField({ name: "crm_list", collectionId: lists.id, cascadeDelete: false, maxSelect: 1 }));
  }
  if (!leads.fields.getByName("crm_fields")) {
    leads.fields.add(new JSONField({ name: "crm_fields", maxSize: 8000 }));
  }
  app.save(leads);
}, (app) => {
  const leads = app.findCollectionByNameOrId("leads");
  if (leads.fields.getByName("crm_list")) leads.fields.removeByName("crm_list");
  if (leads.fields.getByName("crm_fields")) leads.fields.removeByName("crm_fields");
  app.save(leads);
  for (const name of [NOTES, LISTS]) {
    const collection = app.findAllCollections().find((item) => item.name === name);
    if (collection) app.delete(collection);
  }
});
