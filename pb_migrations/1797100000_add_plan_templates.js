// Reusable named plans the owner can assign from /owner (custom plans). Subscriptions keep their own copy of the limits,
// so editing or deleting a template never changes an assigned plan. Idempotent.
migrate((app) => {
  if (app.findAllCollections().some((collection) => collection.name === "plan_templates")) return;
  app.save(new Collection({
    type: "base",
    name: "plan_templates",
    fields: [
      new TextField({ name: "name", required: true, max: 60 }),
      new NumberField({ name: "credits", min: 0, onlyInt: true }),
      new NumberField({ name: "price", min: 0 }),
      new TextField({ name: "currency", required: true, max: 3 }),
      // { whatsappMonthly, emailMonthly, scheduledMonthly, maxBusinesses, maxTeamMembers }; a missing key = plan default.
      new JSONField({ name: "limits", maxSize: 2000 }),
      new AutodateField({ name: "created", onCreate: true, onUpdate: false }),
      new AutodateField({ name: "updated", onCreate: true, onUpdate: true }),
    ],
    indexes: ["CREATE UNIQUE INDEX idx_plan_templates_name ON plan_templates (name)"],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
}, (app) => {
  const collection = app.findCollectionByNameOrId("plan_templates");
  if (collection) app.delete(collection);
});
