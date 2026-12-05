// One reward per feedback issue: the unique issue_id row is the claim that makes closing idempotent.
migrate((app) => {
  if (app.findAllCollections().some((collection) => collection.name === "feedback_rewards")) return;

  const rewards = new Collection({
    type: "base",
    name: "feedback_rewards",
    fields: [
      new TextField({ name: "issue_id", required: true, max: 100 }),
      new TextField({ name: "user_id", max: 40 }),
      new NumberField({ name: "credits", min: 0 }),
      new AutodateField({ name: "created", onCreate: true, onUpdate: false }),
      new AutodateField({ name: "updated", onCreate: true, onUpdate: true }),
    ],
    indexes: ["CREATE UNIQUE INDEX idx_feedback_rewards_issue_id ON feedback_rewards (issue_id)"],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  });
  app.save(rewards);
}, (app) => {
  const rewards = app.findAllCollections().find((collection) => collection.name === "feedback_rewards");
  if (rewards) app.delete(rewards);
});
