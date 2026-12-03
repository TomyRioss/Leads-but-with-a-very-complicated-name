// "Plantillas Propuestas": plantillas de mensaje (Gmail con asunto, WhatsApp solo cuerpo) por negocio. Son la base que Leadtita usa al redactar propuestas.
// Como businesses / sales_campaigns / proposals (1795400000): solo el servidor (superuser) lee y escribe, todas las reglas en null.
// Cada lectura filtra por user + business en lib/server/proposal-templates.ts. Nueva colección: no toca datos existentes.
const NAME = "proposal_templates";
const timestamps = [
  { name: "created", type: "autodate", onCreate: true, onUpdate: false },
  { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
];

migrate((app) => {
  if (app.findAllCollections().some((collection) => collection.name === NAME)) return;
  const users = app.findCollectionByNameOrId("users");
  const businesses = app.findCollectionByNameOrId("businesses");
  app.save(new Collection({
    type: "base",
    name: NAME,
    fields: [
      { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
      { name: "channel", type: "select", required: true, maxSelect: 1, values: ["gmail", "whatsapp"] },
      { name: "name", type: "text", required: true, max: 80 },
      { name: "subject", type: "text", max: 120 },
      { name: "body", type: "text", required: true, max: 3000 },
      ...timestamps,
    ],
    indexes: [
      "CREATE INDEX idx_proposal_templates_user_business_updated ON proposal_templates (user, business, updated)",
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
}, (app) => {
  const collection = app.findAllCollections().find((item) => item.name === NAME);
  if (collection) app.delete(collection);
});
