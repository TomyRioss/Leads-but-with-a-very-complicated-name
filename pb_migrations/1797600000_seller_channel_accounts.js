// Cuentas de envío por vendedor (solo cambios aditivos; nada se borra ni se reescribe en datos existentes):
//  - businesses.sellers_use_gmail / sellers_use_whatsapp: el dueño habilita que los vendedores usen el Gmail / WhatsApp del negocio (default false).
//  - business_members.gmail_account / whatsapp_account: cuenta activa elegida por el miembro ("own" = la suya, "business" = la del negocio). Vacío = automático.
//  - google_connections.personal: conexión Google propia de un usuario (business vacío). Una por usuario.
//  - scheduled_messages.sender: quien programó el envío (para resolver su cuenta al despachar).
//  - daily_sends: contador informativo de enviados por día (hora de Buenos Aires) y por usuario que envía. Solo el servidor lo lee y escribe.
const COLLECTION = "daily_sends";

migrate((app) => {
  const businesses = app.findCollectionByNameOrId("businesses");
  let changed = false;
  for (const name of ["sellers_use_gmail", "sellers_use_whatsapp"]) {
    if (!businesses.fields.getByName(name)) { businesses.fields.add(new BoolField({ name })); changed = true; }
  }
  if (changed) app.save(businesses);

  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members) {
    let membersChanged = false;
    for (const name of ["gmail_account", "whatsapp_account"]) {
      if (!members.fields.getByName(name)) { members.fields.add(new SelectField({ name, values: ["own", "business"], maxSelect: 1, required: false })); membersChanged = true; }
    }
    if (membersChanged) app.save(members);
  }

  const connections = app.findAllCollections().find((collection) => collection.name === "google_connections");
  if (connections) {
    // Primero la columna, después el índice que la referencia.
    if (!connections.fields.getByName("personal")) {
      connections.fields.add(new BoolField({ name: "personal" }));
      app.save(connections);
    }
    const saved = app.findCollectionByNameOrId("google_connections");
    if (!saved.indexes.some((index) => index.includes("idx_google_connections_personal"))) {
      saved.indexes = [...saved.indexes, "CREATE UNIQUE INDEX idx_google_connections_personal ON google_connections (user) WHERE personal = 1"];
      app.save(saved);
    }
  }

  const scheduled = app.findAllCollections().find((collection) => collection.name === "scheduled_messages");
  if (scheduled && !scheduled.fields.getByName("sender")) {
    scheduled.fields.add(new TextField({ name: "sender", max: 15 }));
    app.save(scheduled);
  }

  if (!app.findAllCollections().some((collection) => collection.name === COLLECTION)) {
    const users = app.findCollectionByNameOrId("users");
    // Campos como objetos planos: las instancias tipadas dentro de `new Collection({ fields })` se ignoran.
    app.save(new Collection({
      type: "base",
      name: COLLECTION,
      fields: [
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        // YYYY-MM-DD en America/Argentina/Buenos_Aires.
        { name: "day", type: "text", required: true, min: 10, max: 10 },
        { name: "email", type: "number", min: 0 },
        { name: "whatsapp", type: "number", min: 0 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    }));
    const saved = app.findCollectionByNameOrId(COLLECTION);
    saved.indexes = ["CREATE UNIQUE INDEX idx_daily_sends_user_day ON daily_sends (user, day)"];
    app.save(saved);
  }
}, (app) => {
  const counter = app.findAllCollections().find((collection) => collection.name === COLLECTION);
  if (counter) app.delete(counter);

  const scheduled = app.findAllCollections().find((collection) => collection.name === "scheduled_messages");
  if (scheduled && scheduled.fields.getByName("sender")) { scheduled.fields.removeByName("sender"); app.save(scheduled); }

  const connections = app.findAllCollections().find((collection) => collection.name === "google_connections");
  if (connections) {
    connections.indexes = connections.indexes.filter((index) => !index.includes("idx_google_connections_personal"));
    app.save(connections);
    const saved = app.findCollectionByNameOrId("google_connections");
    if (saved.fields.getByName("personal")) { saved.fields.removeByName("personal"); app.save(saved); }
  }

  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members) {
    for (const name of ["gmail_account", "whatsapp_account"]) if (members.fields.getByName(name)) members.fields.removeByName(name);
    app.save(members);
  }

  const businesses = app.findCollectionByNameOrId("businesses");
  for (const name of ["sellers_use_gmail", "sellers_use_whatsapp"]) if (businesses.fields.getByName(name)) businesses.fields.removeByName(name);
  app.save(businesses);
});
