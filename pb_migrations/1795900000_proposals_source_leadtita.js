// proposals también guarda borradores de Leadtita (sin campaña): source distingue el origen y source_ref deduplica.
// source vacío = "explore": los registros viejos quedan vacíos y se leen como explore, sin backfill.
// source_ref: hash del contenido del borrador de Leadtita; único por user cuando no está vacío.
const BATCH = 500;
const INDEXES = [
  ["idx_proposals_user_source_created", "CREATE INDEX idx_proposals_user_source_created ON proposals (user, source, created)"],
  ["idx_proposals_user_source_ref", "CREATE UNIQUE INDEX idx_proposals_user_source_ref ON proposals (user, source_ref) WHERE source_ref != ''"],
];
const hasIndex = (indexes, name) => indexes.some((index) => index.includes(`${name} `));

migrate((app) => {
  const proposals = app.findAllCollections().find((item) => item.name === "proposals");
  if (!proposals) return;

  // Primero las columnas, después los índices que las referencian.
  let changed = false;
  if (!proposals.fields.getByName("source")) {
    proposals.fields.add(new SelectField({ name: "source", values: ["explore", "leadtita"], maxSelect: 1, required: false }));
    changed = true;
  }
  if (!proposals.fields.getByName("source_ref")) {
    proposals.fields.add(new TextField({ name: "source_ref", max: 64, required: false }));
    changed = true;
  }
  const campaign = proposals.fields.getByName("campaign");
  if (campaign && campaign.required) {
    campaign.required = false;
    changed = true;
  }
  if (changed) app.save(proposals);

  const saved = app.findCollectionByNameOrId("proposals");
  const missing = INDEXES.filter(([name]) => !hasIndex(saved.indexes, name));
  if (missing.length === 0) return;
  saved.indexes = [...saved.indexes, ...missing.map(([, sql]) => sql)];
  app.save(saved);
}, (app) => {
  const proposals = app.findAllCollections().find((item) => item.name === "proposals");
  if (!proposals) return;

  // campaign vuelve a ser obligatorio: se borran las propuestas sin campaña (los borradores de Leadtita), que no lo cumplen.
  while (true) {
    const orphans = app.findRecordsByFilter("proposals", "campaign = ''", "id", BATCH, 0);
    if (orphans.length === 0) break;
    for (const record of orphans) app.delete(record);
  }

  // Primero los índices, después las columnas que referencian.
  const withoutIndexes = app.findCollectionByNameOrId("proposals");
  withoutIndexes.indexes = withoutIndexes.indexes.filter((index) => !INDEXES.some(([name]) => index.includes(`${name} `)));
  app.save(withoutIndexes);

  const collection = app.findCollectionByNameOrId("proposals");
  if (collection.fields.getByName("source_ref")) collection.fields.removeByName("source_ref");
  if (collection.fields.getByName("source")) collection.fields.removeByName("source");
  const campaign = collection.fields.getByName("campaign");
  if (campaign) campaign.required = true;
  app.save(collection);
});
