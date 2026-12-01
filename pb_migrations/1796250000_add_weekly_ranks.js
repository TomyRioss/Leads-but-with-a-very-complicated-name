// Rango semanal de Lead Suite: lead_suite_reports.week_rank (1..7, 0 = sin actividad) y lead_suite_week_ranks
// (conteo de usuarios por rango y semana; solo agregados). Solo el servidor (superuser) lee y escribe ambos.
migrate((app) => {
  const reports = app.findCollectionByNameOrId("lead_suite_reports");
  if (!reports.fields.getByName("week_rank")) {
    reports.fields.add(new NumberField({ name: "week_rank", min: 0, max: 7, onlyInt: true }));
    app.save(reports);
  }
  // Primero se guarda la columna y después el índice que la referencia (patrón de 1794500000).
  const savedReports = app.findCollectionByNameOrId("lead_suite_reports");
  const rankIndex = "idx_lead_suite_reports_week_rank";
  if (!savedReports.indexes.some((index) => index.includes(rankIndex))) {
    savedReports.indexes = [...savedReports.indexes, `CREATE INDEX ${rankIndex} ON lead_suite_reports (week_start, week_rank)`];
    app.save(savedReports);
  }

  const existing = app.findAllCollections().map((collection) => collection.name);
  if (!existing.includes("lead_suite_week_ranks")) {
    // Campos como objetos { name, type } (patrón de 1794350000, el que se aplica en el VPS); el índice va en un segundo guardado.
    app.save(new Collection({
      type: "base",
      name: "lead_suite_week_ranks",
      fields: [
        { name: "week_start", type: "date", required: true },
        { name: "counts", type: "json", maxSize: 2000 },
        { name: "total", type: "number" },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    }));
    const saved = app.findCollectionByNameOrId("lead_suite_week_ranks");
    saved.indexes = ["CREATE UNIQUE INDEX idx_lead_suite_week_ranks_week ON lead_suite_week_ranks (week_start)"];
    app.save(saved);
  }
}, (app) => {
  const weekRanks = app.findAllCollections().find((collection) => collection.name === "lead_suite_week_ranks");
  if (weekRanks) app.delete(weekRanks);
  const reports = app.findCollectionByNameOrId("lead_suite_reports");
  reports.indexes = reports.indexes.filter((index) => !index.includes("idx_lead_suite_reports_week_rank"));
  if (reports.fields.getByName("week_rank")) reports.fields.removeByName("week_rank");
  app.save(reports);
});
