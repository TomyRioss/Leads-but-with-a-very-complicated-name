// leadtita_conversations.messages: maxSize 2000000 -> 20000000 bytes (long conversations with replies up to 1,000,000 characters; 1000 messages). Idempotent.
migrate((app) => {
  const conversations = app.findCollectionByNameOrId("leadtita_conversations");
  const messages = conversations.fields.getByName("messages");
  if (messages && messages.maxSize !== 20000000) {
    messages.maxSize = 20000000;
    app.save(conversations);
  }
}, (app) => {
  const conversations = app.findCollectionByNameOrId("leadtita_conversations");
  const messages = conversations.fields.getByName("messages");
  if (messages && messages.maxSize !== 2000000) {
    messages.maxSize = 2000000;
    app.save(conversations);
  }
});
