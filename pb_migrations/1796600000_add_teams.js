// "Equipos": un equipo por negocio. business_members (rol y tope mensual de créditos por miembro), team_invites (links y mails),
// credit_spend (gasto de créditos por actor y negocio, base del tope mensual) y users.kind ("member" = cuenta creada por invitación, sin créditos propios).
// Como businesses / proposal_templates: solo el servidor (superuser) lee y escribe, todas las reglas en null. Nada se borra ni se reaplica sobre datos existentes.
const serverOnly = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null };
const timestamps = [
  { name: "created", type: "autodate", onCreate: true, onUpdate: false },
  { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
];
const NAMES = ["business_members", "team_invites", "credit_spend"];

migrate((app) => {
  const existing = new Set(app.findAllCollections().map((collection) => collection.name));
  const users = app.findCollectionByNameOrId("users");
  const businesses = app.findCollectionByNameOrId("businesses");

  if (!existing.has("business_members")) {
    app.save(new Collection({
      type: "base",
      name: "business_members",
      fields: [
        { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "role", type: "select", required: true, maxSelect: 1, values: ["owner", "admin", "seller"] },
        // Créditos por mes calendario; 0 = sin tope.
        { name: "monthly_cap", type: "number", min: 0 },
        { name: "active", type: "bool" },
        ...timestamps,
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_business_members_business_user ON business_members (business, user)",
        "CREATE INDEX idx_business_members_user_active ON business_members (user, active)",
      ],
      ...serverOnly,
    }));
  }

  if (!existing.has("team_invites")) {
    app.save(new Collection({
      type: "base",
      name: "team_invites",
      fields: [
        { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        { name: "role", type: "select", required: true, maxSelect: 1, values: ["admin", "seller"] },
        { name: "kind", type: "select", required: true, maxSelect: 1, values: ["link", "email"] },
        { name: "email", type: "text", max: 254 },
        // sha256 del token: el token en claro solo existe en el link.
        { name: "token_hash", type: "text", required: true, max: 64 },
        { name: "expires_at", type: "date" },
        { name: "created_by", type: "relation", required: false, collectionId: users.id, cascadeDelete: false, maxSelect: 1 },
        { name: "revoked", type: "bool" },
        { name: "uses", type: "number", min: 0 },
        { name: "accepted_by", type: "relation", required: false, collectionId: users.id, cascadeDelete: false, maxSelect: 1 },
        { name: "accepted_at", type: "date" },
        ...timestamps,
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_team_invites_token_hash ON team_invites (token_hash)",
        "CREATE INDEX idx_team_invites_business_created ON team_invites (business, created)",
      ],
      ...serverOnly,
    }));
  }

  if (!existing.has("credit_spend")) {
    app.save(new Collection({
      type: "base",
      name: "credit_spend",
      fields: [
        { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        // Quien gastó (actor) y quién pagó (dueño del negocio). amount negativo = reembolso.
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "owner", type: "relation", required: false, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "amount", type: "number" },
        { name: "reason", type: "text", max: 80 },
        ...timestamps,
      ],
      indexes: [
        "CREATE INDEX idx_credit_spend_business_user_created ON credit_spend (business, user, created)",
      ],
      ...serverOnly,
    }));
  }

  // users.kind: vacío = cuenta propia (comportamiento de siempre); "member" = creada por invitación.
  if (!users.fields.getByName("kind")) {
    users.fields.add(new SelectField({ name: "kind", values: ["owner", "member"], maxSelect: 1, required: false }));
    app.save(users);
  }

  // lead_batches.created_by: quién creó el lote (los vendedores solo ven los suyos). Opcional y sin cascada.
  const batches = app.findCollectionByNameOrId("lead_batches");
  if (!batches.fields.getByName("created_by")) {
    batches.fields.add(new RelationField({ name: "created_by", required: false, collectionId: users.id, cascadeDelete: false, maxSelect: 1 }));
    app.save(batches);
  }
}, (app) => {
  for (const name of [...NAMES].reverse()) {
    const collection = app.findAllCollections().find((item) => item.name === name);
    if (collection) app.delete(collection);
  }
  const users = app.findCollectionByNameOrId("users");
  if (users.fields.getByName("kind")) {
    users.fields.removeByName("kind");
    app.save(users);
  }
  const batches = app.findCollectionByNameOrId("lead_batches");
  if (batches.fields.getByName("created_by")) {
    batches.fields.removeByName("created_by");
    app.save(batches);
  }
});
