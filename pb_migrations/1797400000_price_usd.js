// USD reference price of a plan: informational (Mercado Pago charges the ARS price). Optional on subscriptions and plan templates;
// rows without it keep working (the app falls back to the catalog price or to the USD price of USD-only plans). Idempotent.
migrate((app) => {
  for (const name of ["subscriptions", "plan_templates"]) {
    const collection = app.findCollectionByNameOrId(name);
    if (collection.fields.getByName("price_usd")) continue;
    collection.fields.add(new NumberField({ name: "price_usd", min: 0 }));
    app.save(collection);
  }
}, (app) => {
  for (const name of ["subscriptions", "plan_templates"]) {
    const collection = app.findCollectionByNameOrId(name);
    if (!collection.fields.getByName("price_usd")) continue;
    collection.fields.removeByName("price_usd");
    app.save(collection);
  }
});
