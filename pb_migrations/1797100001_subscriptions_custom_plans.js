// Custom plans and manual subscriptions: new optional fields on subscriptions. Existing rows keep working untouched
// (billing_mode "" = derived from external_reference: "mp_..." is Mercado Pago). Idempotent.
migrate((app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  const add = (field) => {
    if (!subscriptions.fields.getByName(field.name)) subscriptions.fields.add(field);
  };
  add(new TextField({ name: "plan_name", max: 60 }));
  add(new TextField({ name: "billing_mode", max: 12 }));
  add(new JSONField({ name: "custom_limits", maxSize: 2000 }));
  add(new NumberField({ name: "price", min: 0 }));
  add(new TextField({ name: "currency", max: 3 }));
  add(new DateField({ name: "current_period_end" }));
  add(new DateField({ name: "ends_at" }));
  add(new TextField({ name: "template_id", max: 30 }));
  if (!subscriptions.indexes.some((index) => index.includes("idx_subscriptions_manual_renewal"))) {
    subscriptions.indexes.push("CREATE INDEX idx_subscriptions_manual_renewal ON subscriptions (billing_mode, status, current_period_end)");
  }
  app.save(subscriptions);
}, (app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  subscriptions.indexes = subscriptions.indexes.filter((index) => !index.includes("idx_subscriptions_manual_renewal"));
  for (const name of ["plan_name", "billing_mode", "custom_limits", "price", "currency", "current_period_end", "ends_at", "template_id"]) subscriptions.fields.removeByName(name);
  app.save(subscriptions);
});
