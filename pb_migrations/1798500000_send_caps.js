// Topes de envío (solo cambios aditivos; nada se borra ni se reescribe en datos existentes). 0 / vacío = sin tope.
//  - businesses.gmail_daily_cap / whatsapp_daily_cap: máximo de envíos por día (hora de Buenos Aires) de la cuenta Gmail / el número de WhatsApp del negocio,
//    sumando a todos los vendedores que lo usan. Los fija el dueño.
//  - business_members.gmail_daily_cap / gmail_monthly_cap / whatsapp_daily_cap / whatsapp_monthly_cap: topes por vendedor (diario y mensual, por canal).
//  - send_counters: enviados por día, cuenta, canal y quien envía. Alimenta "enviados hoy" por número y los topes. Solo el servidor lo lee y escribe.
// El tope mensual del plan (lib/plans.ts) sigue siendo el techo de todo; estos topes solo lo achican.
const COLLECTION = "send_counters";
const BUSINESS_FIELDS = ["gmail_daily_cap", "whatsapp_daily_cap"];
const MEMBER_FIELDS = ["gmail_daily_cap", "gmail_monthly_cap", "whatsapp_daily_cap", "whatsapp_monthly_cap"];

migrate((app) => {
  const businesses = app.findCollectionByNameOrId("businesses");
  let changed = false;
  for (const name of BUSINESS_FIELDS) {
    if (!businesses.fields.getByName(name)) { businesses.fields.add(new NumberField({ name, min: 0, max: 1000000, onlyInt: true })); changed = true; }
  }
  if (changed) app.save(businesses);

  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members) {
    let membersChanged = false;
    for (const name of MEMBER_FIELDS) {
      if (!members.fields.getByName(name)) { members.fields.add(new NumberField({ name, min: 0, max: 1000000, onlyInt: true })); membersChanged = true; }
    }
    if (membersChanged) app.save(members);
  }

  if (!app.findAllCollections().some((collection) => collection.name === COLLECTION)) {
    // Campos como objetos planos: las instancias tipadas dentro de `new Collection({ fields })` se ignoran.
    app.save(new Collection({
      type: "base",
      name: COLLECTION,
      fields: [
        // Negocio por el que salió el envío ("" = sin negocio de referencia).
        { name: "business", type: "text", max: 15 },
        // Cuenta de envío: "b:<businessId>" = la del negocio, "u:<userId>" = la propia de un vendedor.
        { name: "account", type: "text", required: true, min: 1, max: 40 },
        { name: "channel", type: "select", required: true, maxSelect: 1, values: ["email", "whatsapp"] },
        // Quien envía (users.id).
        { name: "sender", type: "text", required: true, min: 15, max: 15 },
        // YYYY-MM-DD en America/Argentina/Buenos_Aires.
        { name: "day", type: "text", required: true, min: 10, max: 10 },
        { name: "sent", type: "number", min: 0, onlyInt: true },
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
    saved.indexes = [
      "CREATE UNIQUE INDEX idx_send_counters_key ON send_counters (business, account, channel, sender, day)",
      "CREATE INDEX idx_send_counters_account_day ON send_counters (account, channel, day)",
      "CREATE INDEX idx_send_counters_sender_day ON send_counters (business, sender, channel, day)",
    ];
    app.save(saved);
  }
}, (app) => {
  const counters = app.findAllCollections().find((collection) => collection.name === COLLECTION);
  if (counters) app.delete(counters);

  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members) {
    for (const name of MEMBER_FIELDS) if (members.fields.getByName(name)) members.fields.removeByName(name);
    app.save(members);
  }

  const businesses = app.findCollectionByNameOrId("businesses");
  for (const name of BUSINESS_FIELDS) if (businesses.fields.getByName(name)) businesses.fields.removeByName(name);
  app.save(businesses);
});
