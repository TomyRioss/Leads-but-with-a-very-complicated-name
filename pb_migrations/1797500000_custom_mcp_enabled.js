// custom_mcp_connections.enabled: toggle to pause a connection without deleting it. Existing rows are backfilled to true. Idempotent.
migrate((app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_connections");
  if (!collection.fields.getByName("enabled")) {
    collection.fields.add(new BoolField({ name: "enabled" }));
    app.save(collection);
  }
  app.db().newQuery("UPDATE custom_mcp_connections SET enabled = 1 WHERE enabled IS NULL OR enabled = 0 OR enabled = ''").execute();
}, (app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_connections");
  if (collection.fields.getByName("enabled")) {
    collection.fields.removeByName("enabled");
    app.save(collection);
  }
});
