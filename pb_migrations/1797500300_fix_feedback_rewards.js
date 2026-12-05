// Repairs feedback_rewards when 1797500200 created it with only `id` (typed field instances were ignored): adds the missing fields
// and the unique issue_id index. Rows without issue_id (created by the broken collection, which accepted any body) are removed
// first, because they can never be a valid claim and would break the unique index. Idempotent: no-op on a healthy collection.
migrate((app) => {
  const rewards = app.findAllCollections().find((collection) => collection.name === "feedback_rewards");
  if (!rewards) return;

  if (!rewards.fields.getByName("issue_id")) {
    app.db().newQuery("DELETE FROM feedback_rewards").execute();
    rewards.fields.add(new TextField({ name: "issue_id", required: true, max: 100 }));
  }
  if (!rewards.fields.getByName("user_id")) rewards.fields.add(new TextField({ name: "user_id", max: 40 }));
  if (!rewards.fields.getByName("credits")) rewards.fields.add(new NumberField({ name: "credits", min: 0 }));
  if (!rewards.fields.getByName("created")) rewards.fields.add(new AutodateField({ name: "created", onCreate: true, onUpdate: false }));
  if (!rewards.fields.getByName("updated")) rewards.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
  rewards.addIndex("idx_feedback_rewards_issue_id", true, "issue_id", "");
  app.save(rewards);
}, (app) => {
  // No down: dropping the fields again would recreate the broken state.
});
