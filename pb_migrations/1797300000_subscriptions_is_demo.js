// Demo subscriptions: owner flag that excludes a subscription from MRR and revenue metrics. Default false. Idempotent.
migrate((app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  if (!subscriptions.fields.getByName("is_demo")) {
    subscriptions.fields.add(new BoolField({ name: "is_demo" }));
    app.save(subscriptions);
  }
}, (app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  if (subscriptions.fields.getByName("is_demo")) {
    subscriptions.fields.removeByName("is_demo");
    app.save(subscriptions);
  }
});
