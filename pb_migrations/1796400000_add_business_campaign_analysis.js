// Análisis IA del negocio en Mis campañas: { differentials, strengths, generatedAt } se guarda en businesses para no recalcularlo en cada visita.
// Campo opcional y aditivo: los negocios existentes quedan sin análisis (el usuario lo genera desde /campanas). Sin esta migración
// el análisis se genera igual pero no persiste (el PATCH ignora el campo desconocido).
migrate((app) => {
  const businesses = app.findCollectionByNameOrId("businesses");
  if (businesses.fields.getByName("campaign_analysis")) return;
  businesses.fields.add(new JSONField({ name: "campaign_analysis", maxSize: 20000 }));
  app.save(businesses);
}, (app) => {
  const businesses = app.findCollectionByNameOrId("businesses");
  businesses.fields.removeByName("campaign_analysis");
  app.save(businesses);
});
