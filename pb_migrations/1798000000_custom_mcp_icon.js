// custom_mcp_connections.icon: optional custom logo (https URL or small image data URL). Empty = use the favicon of the MCP server host. Additive and idempotent.
migrate((app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_connections");
  if (!collection.fields.getByName("icon")) {
    collection.fields.add(new TextField({ name: "icon", max: 20000 }));
    app.save(collection);
  }
}, (app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_connections");
  if (collection.fields.getByName("icon")) {
    collection.fields.removeByName("icon");
    app.save(collection);
  }
});
