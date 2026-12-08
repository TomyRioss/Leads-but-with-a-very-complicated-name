// Datos del navegador del checkout (cookies _fbp/_fbc, IP y user agent) para enviar el Purchase de cada cobro a la Conversions API de Meta.
// Solo cambios aditivos; vacío = sin dato. Idempotente.
const FIELDS = ["meta_fbp", "meta_fbc", "meta_client_ip", "meta_user_agent"];

migrate((app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  let changed = false;
  for (const name of FIELDS) {
    if (!subscriptions.fields.getByName(name)) { subscriptions.fields.add(new TextField({ name, max: 512 })); changed = true; }
  }
  if (changed) app.save(subscriptions);
}, (app) => {
  const subscriptions = app.findCollectionByNameOrId("subscriptions");
  let changed = false;
  for (const name of FIELDS) {
    if (subscriptions.fields.getByName(name)) { subscriptions.fields.removeByName(name); changed = true; }
  }
  if (changed) app.save(subscriptions);
});
