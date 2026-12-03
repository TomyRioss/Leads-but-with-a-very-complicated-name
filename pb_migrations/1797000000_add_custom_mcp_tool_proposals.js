// Short-lived user-approved MCP operations. A unique claim makes confirmation single-use across instances.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const businesses = app.findCollectionByNameOrId("businesses");
  const connections = app.findCollectionByNameOrId("custom_mcp_connections");
  app.save(new Collection({
    type: "base",
    name: "custom_mcp_tool_proposals",
    fields: [
      { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "conversation_id", type: "text", required: true, max: 64 },
      { name: "business", type: "relation", collectionId: businesses.id, cascadeDelete: true, maxSelect: 1 },
      { name: "connection", type: "relation", required: true, collectionId: connections.id, cascadeDelete: true, maxSelect: 1 },
      { name: "operation", type: "text", required: true, max: 128 },
      { name: "arguments", type: "json", required: true, maxSize: 12000 },
      { name: "expires_at", type: "date", required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
  const proposal = app.findCollectionByNameOrId("custom_mcp_tool_proposals");
  app.save(new Collection({
    type: "base",
    name: "custom_mcp_tool_claims",
    fields: [
      { name: "proposal", type: "relation", required: true, collectionId: proposal.id, cascadeDelete: true, maxSelect: 1 },
      { name: "user", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  }));
  const claims = app.findCollectionByNameOrId("custom_mcp_tool_claims");
  claims.indexes = ["CREATE UNIQUE INDEX idx_custom_mcp_tool_claims_proposal ON custom_mcp_tool_claims (proposal)"];
  app.save(claims);
}, (app) => {
  const claims = app.findAllCollections().find((item) => item.name === "custom_mcp_tool_claims");
  if (claims) app.delete(claims);
  const proposals = app.findAllCollections().find((item) => item.name === "custom_mcp_tool_proposals");
  if (proposals) app.delete(proposals);
});
