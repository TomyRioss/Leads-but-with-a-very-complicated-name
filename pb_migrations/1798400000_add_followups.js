// Seguimiento automático de Lead Suite. Solo cambios aditivos; los registros existentes quedan como estaban.
//  - followup_rules: una regla por negocio (activa o no, pasos en días desde el primer contacto, hora y zona de envío, plantillas por canal).
//    Solo el servidor (superuser) lee y escribe: todas las reglas en null; cada consulta filtra por user + business.
//  - scheduled_messages.kind: "manual" (vacío = manual) | "followup"; followup_step: posición del paso (1..5). Las filas de seguimiento
//    usan card_ref "fu:<lead>:<canal>:<paso>", así el índice único (user, card_ref) las hace idempotentes.
//  - proposal_templates.kind: "proposal" (vacío = propuesta) | "followup" (plantilla de seguimiento).
const RULES = "followup_rules";

migrate((app) => {
  if (!app.findAllCollections().some((collection) => collection.name === RULES)) {
    const users = app.findCollectionByNameOrId("users");
    const businesses = app.findCollectionByNameOrId("businesses");
    app.save(new Collection({
      type: "base",
      name: RULES,
      fields: [
        { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { name: "business", type: "relation", required: true, collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
        { name: "enabled", type: "bool" },
        // Cuándo se activó: solo cuentan leads cuyo PRIMER contacto es posterior.
        { name: "enabled_at", type: "date" },
        // Días después del primer contacto, ascendentes y dentro de 1..7: [1,3,7].
        { name: "steps", type: "json", maxSize: 200 },
        { name: "send_hour", type: "number", min: 0, max: 23, onlyInt: true },
        { name: "timezone", type: "text", max: 64 },
        { name: "template_whatsapp", type: "text", max: 15 },
        { name: "template_gmail", type: "text", max: 15 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_followup_rules_user_business ON followup_rules (user, business)",
        "CREATE INDEX idx_followup_rules_enabled ON followup_rules (enabled)",
      ],
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    }));
  }

  const scheduled = app.findCollectionByNameOrId("scheduled_messages");
  let scheduledChanged = false;
  if (!scheduled.fields.getByName("kind")) {
    scheduled.fields.add(new SelectField({ name: "kind", values: ["manual", "followup"], maxSelect: 1, required: false }));
    scheduledChanged = true;
  }
  if (!scheduled.fields.getByName("followup_step")) {
    scheduled.fields.add(new NumberField({ name: "followup_step", min: 0, max: 20, onlyInt: true }));
    scheduledChanged = true;
  }
  if (scheduledChanged) app.save(scheduled);

  const templates = app.findCollectionByNameOrId("proposal_templates");
  if (!templates.fields.getByName("kind")) {
    templates.fields.add(new SelectField({ name: "kind", values: ["proposal", "followup"], maxSelect: 1, required: false }));
    app.save(templates);
  }
}, (app) => {
  const scheduled = app.findCollectionByNameOrId("scheduled_messages");
  if (scheduled.fields.getByName("kind")) {
    // Sin el campo los seguimientos pendientes se enviarían como mensajes manuales: se cancelan antes de quitarlo.
    $app.db().newQuery("UPDATE scheduled_messages SET status = 'cancelled' WHERE kind = 'followup' AND status IN ('scheduled', 'failed')").execute();
    scheduled.fields.removeByName("kind");
  }
  if (scheduled.fields.getByName("followup_step")) scheduled.fields.removeByName("followup_step");
  app.save(scheduled);

  const templates = app.findCollectionByNameOrId("proposal_templates");
  if (templates.fields.getByName("kind")) {
    // Las plantillas de seguimiento no tienen sentido como propuestas de primer contacto.
    $app.db().newQuery("DELETE FROM proposal_templates WHERE kind = 'followup'").execute();
    templates.fields.removeByName("kind");
    app.save(templates);
  }

  const rules = app.findAllCollections().find((item) => item.name === RULES);
  if (rules) app.delete(rules);
});
