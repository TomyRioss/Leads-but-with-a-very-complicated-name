// Endurecimiento de Equipos: quién creó cada propuesta (el vendedor solo ve y envía las suyas) y tope de usos de los links de invitación.
// Campos opcionales y sin cascada: no tocan datos existentes. Los registros anteriores quedan sin created_by (invisibles para vendedores).
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const proposals = app.findCollectionByNameOrId("proposals");
  if (!proposals.fields.getByName("created_by")) {
    proposals.fields.add(new RelationField({ name: "created_by", required: false, collectionId: users.id, cascadeDelete: false, maxSelect: 1 }));
    app.save(proposals);
  }
  const invites = app.findAllCollections().find((collection) => collection.name === "team_invites");
  if (invites && !invites.fields.getByName("max_uses")) {
    invites.fields.add(new NumberField({ name: "max_uses", min: 0 }));
    app.save(invites);
  }
}, (app) => {
  const proposals = app.findCollectionByNameOrId("proposals");
  if (proposals.fields.getByName("created_by")) {
    proposals.fields.removeByName("created_by");
    app.save(proposals);
  }
  const invites = app.findAllCollections().find((collection) => collection.name === "team_invites");
  if (invites && invites.fields.getByName("max_uses")) {
    invites.fields.removeByName("max_uses");
    app.save(invites);
  }
});
