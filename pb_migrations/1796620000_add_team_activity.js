// "Actividad del equipo": un registro por acción de cualquier miembro (también del dueño) dentro de un negocio.
// meta es chico y sin secretos ni contenido completo de mensajes: solo ids, conteos y resúmenes cortos.
// Solo el servidor (superuser) lee y escribe, todas las reglas en null. Nueva colección: no toca datos existentes.
const NAME = "team_activity";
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
      { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
      { name: "actor", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      // Quien paga (dueño del negocio).
      { name: "owner", type: "relation", required: false, collectionId: users.id, cascadeDelete: false, maxSelect: 1 },
      { name: "role", type: "select", maxSelect: 1, values: ["owner", "admin", "seller"] },
      { name: "action", type: "text", required: true, max: 60 },
      { name: "target_type", type: "text", max: 40 },
      { name: "target_id", type: "text", max: 60 },
      { name: "credits", type: "number" },
      { name: "meta", type: "json", maxSize: 2000 },
      ...timestamps,
    ],
    indexes: [
      "CREATE INDEX idx_team_activity_business_created ON team_activity (business, created)",
      "CREATE INDEX idx_team_activity_actor_created ON team_activity (actor, created)",
      "CREATE INDEX idx_team_activity_action_created ON team_activity (action, created)",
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
