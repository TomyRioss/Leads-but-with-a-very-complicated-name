// MCP connector grants atados a un negocio: el usuario lo elige en el consent y el MCP opera solo sobre ese negocio.
//  - mcp_grants.business_id: id del negocio (businesses). Texto, no relación: grants viejos quedan vacíos y un negocio borrado no debe
//    borrar en cascada la conexión (la llamada falla con un aviso y el usuario puede reconectar). Vacío = comportamiento anterior:
//    el MCP usa el negocio activo del usuario en cada llamada.
// Los auth codes son stateless (firmados), no hay colección que cambiar. Solo cambio aditivo e idempotente.
migrate((app) => {
  const grants = app.findCollectionByNameOrId("mcp_grants");
  if (grants.fields.getByName("business_id")) return;
  grants.fields.add(new TextField({ name: "business_id", required: false, max: 30 }));
  app.save(grants);
}, (app) => {
  const grants = app.findCollectionByNameOrId("mcp_grants");
  if (!grants.fields.getByName("business_id")) return;
  grants.fields.removeByName("business_id");
  app.save(grants);
});
