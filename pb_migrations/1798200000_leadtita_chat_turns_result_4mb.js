// leadtita_chat_turns.result: maxSize 500000 -> 4000000 bytes (Leadtita replies up to 1,000,000 characters are stored for idempotent retries). Idempotent.
migrate((app) => {
  const turns = app.findCollectionByNameOrId("leadtita_chat_turns");
  const result = turns.fields.getByName("result");
  if (result && result.maxSize !== 4000000) {
    result.maxSize = 4000000;
    app.save(turns);
  }
}, (app) => {
  const turns = app.findCollectionByNameOrId("leadtita_chat_turns");
  const result = turns.fields.getByName("result");
  if (result && result.maxSize !== 500000) {
    result.maxSize = 500000;
    app.save(turns);
  }
});
