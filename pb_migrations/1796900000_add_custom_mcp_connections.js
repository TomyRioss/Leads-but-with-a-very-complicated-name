// Private custom MCP server connections. OAuth material and credentials are encrypted by the app.
migrate((app) => {
  if (app.findAllCollections().some((collection) => collection.name === "custom_mcp_connections")) return;
  const users = app.findCollectionByNameOrId("users");
  const businesses = app.findCollectionByNameOrId("businesses");
  app.save(new Collection({
    type: "base",
    name: "custom_mcp_connections",
    fields: [
      { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "business", type: "relation", collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
      { name: "scope", type: "select", required: true, maxSelect: 1, values: ["account", "business"] },
      { name: "name", type: "text", required: true, max: 80 },
      { name: "url", type: "url", required: true, max: 2048 },
      { name: "auth_mode", type: "select", required: true, maxSelect: 1, values: ["none", "token", "oauth"] },
      { name: "auth_data_enc", type: "text", max: 20000 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
  const saved = app.findCollectionByNameOrId("custom_mcp_connections");
  saved.indexes = [
    "CREATE INDEX idx_custom_mcp_connections_user_scope ON custom_mcp_connections (user, scope)",
    "CREATE INDEX idx_custom_mcp_connections_business ON custom_mcp_connections (business, scope)",
  ];
  app.save(saved);

  // One-time OAuth callbacks. The unique hash makes concurrent callback replays claimable only once.
  app.save(new Collection({
    type: "base",
    name: "custom_mcp_oauth_states",
    fields: [
      { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "connection", type: "relation", required: true, collectionId: saved.id, cascadeDelete: true, maxSelect: 1 },
      { name: "state_hash", type: "text", required: true, max: 64 },
      { name: "expires_at", type: "date", required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
  const states = app.findCollectionByNameOrId("custom_mcp_oauth_states");
  states.indexes = ["CREATE UNIQUE INDEX idx_custom_mcp_oauth_states_hash ON custom_mcp_oauth_states (state_hash)"];
  app.save(states);
}, (app) => {
  const states = app.findAllCollections().find((item) => item.name === "custom_mcp_oauth_states");
  if (states) app.delete(states);
  const collection = app.findAllCollections().find((item) => item.name === "custom_mcp_connections");
  if (collection) app.delete(collection);
});
