// Outbox: quién envió cada mensaje (dueño, admin o vendedor), también cuando salió por la cuenta del negocio. Solo cambio aditivo.
//  - lead_contacts.author: id del usuario que envió. Vacío en los envíos anteriores (se muestran como del dueño o, si hay cuenta personal, de su "sender").
migrate((app) => {
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  if (!contacts.fields.getByName("author")) {
    contacts.fields.add(new TextField({ name: "author", max: 15 }));
    app.save(contacts);
  }
}, (app) => {
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  if (contacts.fields.getByName("author")) {
    contacts.fields.removeByName("author");
    app.save(contacts);
  }
});
