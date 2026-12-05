// credit_locks se creó sin campos created/updated (desde PocketBase 0.23 son explícitos): sin `created` un lock
// huérfano nunca vencía y bloqueaba al usuario. Los locks existentes arrancan su vencimiento (15 min) desde la migración.
migrate((app) => {
  const locks = app.findCollectionByNameOrId("credit_locks");
  if (!locks.fields.getByName("created")) {
    locks.fields.add(new AutodateField({ name: "created", onCreate: true, onUpdate: false }));
  }
  if (!locks.fields.getByName("updated")) {
    locks.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
  }
  app.save(locks);

  // record.set() ignora los campos autodate (`created` quedaba vacío), por eso el backfill va por SQL directo.
  const now = new Date().toISOString().replace("T", " ");
  app.db().newQuery("UPDATE credit_locks SET created = {:now}, updated = {:now}").bind({ now: now }).execute();
}, (app) => {
  const locks = app.findCollectionByNameOrId("credit_locks");
  locks.fields.removeByName("created");
  locks.fields.removeByName("updated");
  app.save(locks);
});
