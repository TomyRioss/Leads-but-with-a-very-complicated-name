// Varios números de WhatsApp (solo cambios aditivos; nada se borra ni se reescribe en datos existentes).
//  - whatsapp_numbers: un registro por número vinculable.
//      business_id      negocio al que pertenece (en los personales: donde se creó; el uso no depende de él).
//      owner_user_id    "" = número del negocio (compartido); users.id = número personal de ese usuario.
//      kind             "business" | "personal".
//      session_id       id de la sesión del worker (15 alfanuméricos, único). La conexión que ya existía conserva su clave:
//                       el negocio usa businessId y el personal usa userId, así que las sesiones vinculadas siguen funcionando sin re-vincular
//                       y sin tocar el worker (que ya identifica sesiones por un id opaco de 15 caracteres).
//      phone, label     último teléfono visto (solo dígitos) y nombre opcional.
//      status           último estado visto del worker (informativo; el estado en vivo lo da el worker).
//  - whatsapp_number_defaults: número predeterminado de envío por usuario y negocio (user_id + business_id únicos). Un número de negocio es
//    compartido, por eso el predeterminado no vive en la fila del número sino acá.
// Backfill idempotente: una fila "business" por negocio existente (session_id = businessId) y una "personal" por vendedor activo (session_id = userId).
const NUMBERS = "whatsapp_numbers";
const DEFAULTS = "whatsapp_number_defaults";
const BATCH = 500;

function exists(app, name) {
  return app.findAllCollections().some((collection) => collection.name === name);
}

function pageAll(app, collection, filter, each) {
  let offset = 0;
  while (true) {
    const rows = app.findRecordsByFilter(collection, filter, "id", BATCH, offset);
    if (rows.length === 0) return;
    for (const row of rows) each(row);
    if (rows.length < BATCH) return;
    offset += BATCH;
  }
}

migrate((app) => {
  if (!exists(app, NUMBERS)) {
    app.save(new Collection({
      type: "base",
      name: NUMBERS,
      fields: [
        { name: "business_id", type: "text", required: true, min: 15, max: 15 },
        { name: "owner_user_id", type: "text", max: 15 },
        { name: "kind", type: "select", required: true, maxSelect: 1, values: ["personal", "business"] },
        { name: "phone", type: "text", max: 20 },
        { name: "label", type: "text", max: 60 },
        { name: "session_id", type: "text", required: true, min: 15, max: 15 },
        { name: "status", type: "select", maxSelect: 1, values: ["disconnected", "connecting", "qr", "connected"] },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      // Solo el servidor (superusuario) lee y escribe: la app valida permisos en cada ruta.
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    }));
    const saved = app.findCollectionByNameOrId(NUMBERS);
    saved.indexes = [
      "CREATE UNIQUE INDEX idx_whatsapp_numbers_session ON whatsapp_numbers (session_id)",
      "CREATE INDEX idx_whatsapp_numbers_business ON whatsapp_numbers (business_id, kind)",
      "CREATE INDEX idx_whatsapp_numbers_owner ON whatsapp_numbers (owner_user_id, kind)",
    ];
    app.save(saved);
  }

  if (!exists(app, DEFAULTS)) {
    app.save(new Collection({
      type: "base",
      name: DEFAULTS,
      fields: [
        { name: "user_id", type: "text", required: true, min: 15, max: 15 },
        { name: "business_id", type: "text", required: true, min: 15, max: 15 },
        { name: "number_id", type: "text", required: true, min: 15, max: 15 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    }));
    const saved = app.findCollectionByNameOrId(DEFAULTS);
    saved.indexes = ["CREATE UNIQUE INDEX idx_whatsapp_number_defaults_user_business ON whatsapp_number_defaults (user_id, business_id)"];
    app.save(saved);
  }

  const numbers = app.findCollectionByNameOrId(NUMBERS);
  const defaults = app.findCollectionByNameOrId(DEFAULTS);
  const hasSession = (session) => app.findRecordsByFilter(NUMBERS, "session_id = {:session}", "id", 1, 0, { session }).length > 0;

  // Conexión actual del negocio -> número "business" (session_id = id del negocio).
  pageAll(app, "businesses", "id != ''", (business) => {
    if (hasSession(business.id)) return;
    const row = new Record(numbers);
    row.set("business_id", business.id);
    row.set("owner_user_id", "");
    row.set("kind", "business");
    row.set("phone", "");
    row.set("label", "");
    row.set("session_id", business.id);
    row.set("status", "disconnected");
    app.save(row);
  });

  // WhatsApp propio de cada vendedor activo -> número "personal" (session_id = id del usuario) y su elección anterior como predeterminado.
  const seen = {};
  pageAll(app, "business_members", "role = 'seller' && active = true", (member) => {
    const user = String(member.get("user") || "");
    const business = String(member.get("business") || "");
    if (!user || !business) return;
    if (!seen[user] && !hasSession(user)) {
      const row = new Record(numbers);
      row.set("business_id", business);
      row.set("owner_user_id", user);
      row.set("kind", "personal");
      row.set("phone", "");
      row.set("label", "");
      row.set("session_id", user);
      row.set("status", "disconnected");
      app.save(row);
    }
    seen[user] = true;
    const choice = String(member.get("whatsapp_account") || "");
    if (choice !== "own" && choice !== "business") return;
    if (app.findRecordsByFilter(DEFAULTS, "user_id = {:user} && business_id = {:business}", "id", 1, 0, { user, business }).length > 0) return;
    const target = app.findRecordsByFilter(NUMBERS, "session_id = {:session}", "id", 1, 0, { session: choice === "own" ? user : business });
    if (target.length === 0) return;
    const def = new Record(defaults);
    def.set("user_id", user);
    def.set("business_id", business);
    def.set("number_id", target[0].id);
    app.save(def);
  });
}, (app) => {
  for (const name of [DEFAULTS, NUMBERS]) {
    const collection = app.findAllCollections().find((item) => item.name === name);
    if (collection) app.delete(collection);
  }
});
