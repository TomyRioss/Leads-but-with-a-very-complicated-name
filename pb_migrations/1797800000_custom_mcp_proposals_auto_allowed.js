// custom_mcp_tool_proposals.auto_allowed: el servidor decide al crear la propuesta si el cliente puede confirmarla sin clic (auto).
// Bool, default false: las filas existentes (sin valor) cuentan como false = requieren clic manual. Aditivo e idempotente.
migrate((app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_tool_proposals");
  if (!collection.fields.getByName("auto_allowed")) {
    collection.fields.add(new BoolField({ name: "auto_allowed" }));
    app.save(collection);
  }
}, (app) => {
  const collection = app.findCollectionByNameOrId("custom_mcp_tool_proposals");
  if (collection.fields.getByName("auto_allowed")) {
    collection.fields.removeByName("auto_allowed");
    app.save(collection);
  }
});
