// Inbox / Outbox: de qué cuenta de envío salió (o entró) cada contacto de Lead Suite. Solo cambios aditivos; los registros existentes quedan vacíos
// (vacío = cuenta del negocio, que era la única antes de las cuentas propias de vendedores).
//  - lead_contacts.account: "own" (cuenta personal del vendedor) | "business" (cuenta del negocio). Vacío = "business".
//  - lead_contacts.sender: id del miembro dueño de la cuenta personal ("own"). Vacío si salió por la cuenta del negocio.
migrate((app) => {
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  let changed = false;
  if (!contacts.fields.getByName("account")) {
    contacts.fields.add(new SelectField({ name: "account", values: ["own", "business"], maxSelect: 1, required: false }));
    changed = true;
  }
  if (!contacts.fields.getByName("sender")) {
    contacts.fields.add(new TextField({ name: "sender", max: 15 }));
    changed = true;
  }
  if (changed) app.save(contacts);
}, (app) => {
  const contacts = app.findCollectionByNameOrId("lead_contacts");
  for (const name of ["account", "sender"]) if (contacts.fields.getByName(name)) contacts.fields.removeByName(name);
  app.save(contacts);
});
