// "Actualización Automática" de Contactados: preferencia por usuario y ref del mensaje de WhatsApp en cada contacto,
// para que el cron diario pueda revisar respuestas con syncWhatsAppContacts. Campos opcionales: el código tolera su ausencia.
const userField = "auto_update_contacts";
const refField = "whatsapp_ref";
const refIndex = "CREATE INDEX idx_lead_contacts_user_whatsapp_ref ON lead_contacts (user, whatsapp_ref)";

migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  if (!users.fields.getByName(userField)) {
    users.fields.add(new BoolField({ name: userField }));
    app.save(users);
  }
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  if (!contacts.fields.getByName(refField)) {
    contacts.fields.add(new TextField({ name: refField, max: 40, pattern: "^[a-f0-9]{40}$" }));
    app.save(contacts);
  }
  const saved = app.findCollectionByNameOrId("lead_contacts");
  if (!saved.indexes.includes(refIndex)) {
    saved.indexes = [...saved.indexes, refIndex];
    app.save(saved);
  }
}, (app) => {
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  contacts.indexes = contacts.indexes.filter((index) => index !== refIndex);
  if (contacts.fields.getByName(refField)) contacts.fields.removeByName(refField);
  app.save(contacts);
  const users = app.findCollectionByNameOrId("users");
  if (users.fields.getByName(userField)) {
    users.fields.removeByName(userField);
    app.save(users);
  }
});
