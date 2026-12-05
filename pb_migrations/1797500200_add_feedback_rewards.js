// One reward per feedback issue: the unique issue_id row is the claim that makes closing idempotent.
// Fields are plain objects (typed instances inside `new Collection({ fields })` are ignored: the collection was created with only `id`;
// 1797500300_fix_feedback_rewards.js repairs that case).
migrate((app) => {
  if (app.findAllCollections().some((collection) => collection.name === "feedback_rewards")) return;

  app.save(new Collection({
    type: "base",
    name: "feedback_rewards",
    fields: [
      { name: "issue_id", type: "text", required: true, max: 100 },
      { name: "user_id", type: "text", max: 40 },
      { name: "credits", type: "number", min: 0 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_feedback_rewards_issue_id ON feedback_rewards (issue_id)"],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
}, (app) => {
  const rewards = app.findAllCollections().find((collection) => collection.name === "feedback_rewards");
  if (rewards) app.delete(rewards);
});
