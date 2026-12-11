// Compartir el WhatsApp propio de un vendedor con dueño y administradores (solo cambio aditivo):
//  - business_members.whatsapp_share: "none" (default; vacío = none) | "chats" (dueño/admin ven los chats) | "manage" (además pueden responder con su WhatsApp).
//    Solo el propio vendedor lo cambia (la ruta lo impone); la colección sigue sin reglas de API.
// "Quién escribió" cada mensaje usa lead_contacts.author (migración 1798700000_lead_contacts_author).
migrate((app) => {
  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members && !members.fields.getByName("whatsapp_share")) {
    members.fields.add(new SelectField({ name: "whatsapp_share", values: ["none", "chats", "manage"], maxSelect: 1, required: false }));
    app.save(members);
  }
}, (app) => {
  const members = app.findAllCollections().find((collection) => collection.name === "business_members");
  if (members && members.fields.getByName("whatsapp_share")) {
    members.fields.removeByName("whatsapp_share");
    app.save(members);
  }
});
