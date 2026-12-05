import { expect, test, type Page, type Route } from "@playwright/test";

// /campanas (negocio activo): sin encabezado de página (h1 solo para lectores), pestañas Campañas / Plantillas de propuestas, resumen del negocio
// (arriba rubros que mejor van + análisis de Leadta, abajo competidores) y estado vacío con "Generar campañas".
// Sesión y API simuladas en el navegador: ningún request toca PocketBase ni la IA (e2e corre contra producción).
test.use({ contextOptions: { reducedMotion: "reduce" } });

const user = { id: "cb-e2e", email: "cb@example.com", name: "CB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

const scopedCompetitors = [
  { name: "Tiendanube", domain: "tiendanube.com", scope: "local" },
  { name: "Mercado Shops", domain: "mercadoshops.com", scope: "local" },
  { name: "Shopify", domain: "shopify.com", scope: "international" },
  { name: "Wix", domain: "wix.com", scope: "international" },
];
const legacyCompetitors = [
  { name: "Tiendanube", domain: "tiendanube.com" },
  { name: "Wix", domain: "wix.com" },
];

const baseBusiness = {
  summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
  headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos"], buyerSearches: ["catálogo online"],
  created: "2026-11-20T10:00:00.000Z",
};
const loruppa = { ...baseBusiness, id: "b1", name: "Loruppa", domain: "loruppa.com", competitors: scopedCompetitors };
const pymeRocket = {
  ...baseBusiness, id: "b2", name: "PymeRocket", domain: "pymerocket.com", summary: "Software de gestión para pymes.",
  competitors: [{ name: "Alegra", domain: "alegra.com", scope: "local" }, { name: "QuickBooks", domain: "quickbooks.com", scope: "international" }],
};

const campaign = (id: string, businessId: string, name: string, fit: number) => ({
  id, businessId, name, icon: "store", fit, pitch: "Pitch", pain: "Dolor", criteria: ["Tiene Instagram"], examples: [], keywords: [name.toLowerCase()],
  batchIds: [], leadCount: 0, proposalCount: 0, created: "2026-11-20T10:00:00.000Z",
});
// Orden NO ordenado a propósito: la UI debe ordenar por encaje descendente.
const loruppaCampaigns = [campaign("c1", "b1", "Ferreterías", 71), campaign("c2", "b1", "Cafeterías", 92)];
const generatedCampaigns = [campaign("g1", "b2", "Gimnasios", 64), campaign("g2", "b2", "Clínicas", 88)];

type Reply = { status: number; json: unknown };
type Analysis = { differentials: { title: string; detail: string }[]; strengths: { title: string; detail: string }[]; generatedAt: string };
type Overrides = {
  businesses?: unknown[]; campaigns?: ReturnType<typeof campaign>[]; generate?: Reply; active?: string;
  // Análisis guardado del negocio (null = sin generar), respuesta del POST y respuesta del GET (para simular fallos).
  analysis?: Analysis | null; analysisGenerate?: Reply; analysisLoad?: Reply;
  // Respuesta del PATCH /api/businesses/<id> (ficha editada desde "¿Los datos están mal?"); por defecto devuelve el negocio con el cuerpo aplicado.
  businessPatch?: Reply;
};

const generatedAnalysis: Analysis = {
  differentials: [
    { title: "Se arma sin programadores", detail: "Tus clientes publican su catálogo en minutos, algo que Tiendanube no ofrece sin plan pago." },
    { title: "Precio en moneda local", detail: "Cobrás en pesos colombianos, sin sorpresas de tipo de cambio como Shopify." },
  ],
  strengths: [
    { title: "Puesta en marcha rápida", detail: "Un comercio vende online el mismo día que se registra." },
  ],
  generatedAt: "2026-12-02T10:00:00.000Z",
};

async function mockWorkspace(page: Page, overrides: Overrides = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  // Negocio activo del servidor simulado: PATCH /api/businesses/active lo cambia y las campañas salen siempre del activo.
  let active = overrides.active ?? "b1";
  const list = [...(overrides.campaigns ?? loruppaCampaigns)];
  let storedAnalysis = overrides.analysis ?? null;
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/(businesses|sales-campaigns|proposals)(\/|\?|$)/, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    calls.push({ method, path: url.pathname + url.search, body });
    const path = url.pathname;
    if (/^\/api\/businesses\/(?!active$)[^/]+$/.test(path) && method === "PATCH") {
      if (overrides.businessPatch) return route.fulfill({ status: overrides.businessPatch.status, json: overrides.businessPatch.json });
      const id = path.split("/").pop();
      const current = [loruppa, pymeRocket].find((item) => item.id === id) ?? loruppa;
      return route.fulfill({ json: { business: { ...current, ...(body as object) } } });
    }
    if (path === "/api/businesses") return route.fulfill({ json: { businesses: overrides.businesses ?? [loruppa, pymeRocket], activeId: active } });
    if (path === "/api/businesses/active" && method === "PATCH") {
      active = (body as { businessId: string }).businessId;
      return route.fulfill({ json: { activeId: active } });
    }
    if (path === "/api/sales-campaigns/generate" && method === "POST") {
      const reply = overrides.generate ?? { status: 200, json: { campaigns: generatedCampaigns, generated: true } };
      if (reply.status === 200) list.push(...((reply.json as { campaigns: ReturnType<typeof campaign>[] }).campaigns));
      return route.fulfill({ status: reply.status, json: reply.json });
    }
    if (path === "/api/sales-campaigns") {
      return route.fulfill({ json: { businessId: active, campaigns: list.filter((item) => item.businessId === active) } });
    }
    if (/^\/api\/businesses\/[^/]+\/analysis$/.test(path)) {
      if (method === "GET") return route.fulfill(overrides.analysisLoad ? { status: overrides.analysisLoad.status, json: overrides.analysisLoad.json } : { json: { analysis: storedAnalysis } });
      const reply = overrides.analysisGenerate ?? { status: 200, json: { analysis: generatedAnalysis, generated: true } };
      if (reply.status === 200) storedAnalysis = (reply.json as { analysis: Analysis }).analysis;
      return route.fulfill({ status: reply.status, json: reply.json });
    }
    if (/^\/api\/sales-campaigns\/[^/]+\/leads$/.test(path)) return route.fulfill({ json: { leads: [] } });
    if (path === "/api/proposals") return route.fulfill({ json: { proposals: [] } });
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return calls;
}

async function expectNoHorizontalOverflow(page: Page) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(fits).toBe(true);
}

async function expectLoruppaSummary(page: Page) {
  const summary = page.getByRole("region", { name: "Resumen de Loruppa" });
  await expect(summary.getByRole("heading", { name: "Competidores", exact: true })).toBeVisible();
  await expect(summary.getByText("4 competidores", { exact: true })).toBeVisible();

  const local = summary.getByRole("region", { name: "Locales", exact: true });
  const international = summary.getByRole("region", { name: "Internacionales", exact: true });
  await expect(local.getByRole("heading", { name: "Locales", exact: true })).toBeVisible();
  await expect(international.getByRole("heading", { name: "Internacionales", exact: true })).toBeVisible();
  await expect(local.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(local.getByText("mercadoshops.com", { exact: true })).toBeVisible();
  await expect(international.getByText("Shopify", { exact: true })).toBeVisible();
  await expect(international.getByText("wix.com", { exact: true })).toBeVisible();
  await expect(local.getByText("Shopify", { exact: true })).toHaveCount(0);

  await expect(summary.getByRole("heading", { name: "Rubros que mejor van", exact: true })).toBeVisible();
  await expect(summary.getByText("Tipos de negocio ordenados por encaje con lo que vendés.")).toBeVisible();
  const items = summary.getByRole("list", { name: "Rubros que mejor van" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Cafeterías");
  await expect(items.nth(0)).toContainText("92% de encaje");
  await expect(items.nth(1)).toContainText("Ferreterías");
  await expect(items.nth(1)).toContainText("71% de encaje");
}

test("RESUMEN DEL NEGOCIO EN CAMPAÑAS: competidores Locales/Internacionales y rubros ordenados por encaje", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/campanas");
  await expectLoruppaSummary(page);
});

test("RESUMEN DEL NEGOCIO EN CAMPAÑAS: competidores sin scope se muestran en una lista plana", async ({ page }) => {
  await mockWorkspace(page, { businesses: [{ ...loruppa, competitors: legacyCompetitors }, pymeRocket] });
  await page.goto("/campanas");
  const summary = page.getByRole("region", { name: "Resumen de Loruppa" });
  await expect(summary.getByRole("heading", { name: "Competidores", exact: true })).toBeVisible();
  await expect(summary.getByText("2 competidores", { exact: true })).toBeVisible();
  await expect(summary.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(summary.getByText("Wix", { exact: true })).toBeVisible();
  await expect(summary.getByRole("heading", { name: "Locales", exact: true })).toHaveCount(0);
  await expect(summary.getByRole("heading", { name: "Internacionales", exact: true })).toHaveCount(0);
});

test("GENERAR CAMPAÑAS DE UN NEGOCIO: estado vacío, POST con el negocio y luego tarjetas y rubros", async ({ page }) => {
  const calls = await mockWorkspace(page, { active: "b2" });
  await page.goto("/campanas");
  await expect(page.getByRole("heading", { name: "PymeRocket todavía no tiene campañas" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Analizar en Explorar" })).toHaveAttribute("href", /\/explorar$/);
  const summary = page.getByRole("region", { name: "Resumen de PymeRocket" });
  await expect(summary.getByRole("heading", { name: "Rubros que mejor van" })).toHaveCount(0);

  await page.getByRole("button", { name: "Generar campañas" }).click();
  await expect(page.getByRole("button", { name: /Clínicas/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Gimnasios/ })).toBeVisible();
  const generate = calls.find((call) => call.method === "POST" && call.path === "/api/sales-campaigns/generate");
  expect(generate?.body).toEqual({ business: "b2" });

  const items = summary.getByRole("list", { name: "Rubros que mejor van" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Clínicas");
  await expect(items.nth(0)).toContainText("88% de encaje");
  await expect(items.nth(1)).toContainText("Gimnasios");
});

test("GENERAR CAMPAÑAS DE UN NEGOCIO: si falla muestra el error y deja reintentar", async ({ page }) => {
  await mockWorkspace(page, { active: "b2", generate: { status: 502, json: { error: "generate_failed" } } });
  await page.goto("/campanas");
  const button = page.getByRole("button", { name: "Generar campañas" });
  await button.click();
  await expect(page.getByText("No pudimos generar las campañas. Probá de nuevo.")).toBeVisible();
  await expect(button).toBeEnabled();
});

test("CAMBIAR NEGOCIO ACTIVO: Mis campañas recarga con las campañas del negocio elegido y sin 'Quitar filtro'", async ({ page }) => {
  const calls = await mockWorkspace(page, { campaigns: [...loruppaCampaigns, campaign("p1", "b2", "Gimnasios", 64)] });
  await page.goto("/campanas");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Gimnasios/ })).toHaveCount(0);
  await expect(page.getByText(/^Negocio: /)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Quitar filtro" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Quitar filtro" })).toHaveCount(0);
  // Nunca se pide con ?business=: el servidor usa el negocio activo.
  expect(calls.some((call) => call.path.startsWith("/api/sales-campaigns?business="))).toBe(false);

  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await nav.getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: "PymeRocket" }).click();
  await expect(page.getByRole("button", { name: /Gimnasios/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Resumen de PymeRocket" })).toBeVisible();
  expect(calls.filter((call) => call.method === "PATCH" && call.path === "/api/businesses/active")).toHaveLength(1);
});

for (const width of [390, 1440]) {
  test(`RESUMEN DEL NEGOCIO EN CAMPAÑAS: sin scroll horizontal a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockWorkspace(page);
    await page.goto("/campanas");
    await expectLoruppaSummary(page);
    await expectNoHorizontalOverflow(page);

    // El selector del sidebar no se ve a 390px: se activa el otro negocio en el servidor simulado y se recarga.
    await page.evaluate(() => fetch("/api/businesses/active", { method: "PATCH", body: JSON.stringify({ businessId: "b2" }) }));
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/campanas");
    await expect(page.getByRole("heading", { name: "PymeRocket todavía no tiene campañas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Generar campañas" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}

test("ANÁLISIS DEL NEGOCIO: sin análisis guardado se genera solo (sin botón) y se muestra sin clickear", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  const differentials = card.getByRole("region", { name: "Diferenciales para tu ICP" });
  const strengths = card.getByRole("region", { name: "Ángulos para tus propuestas" });
  await expect(differentials.getByRole("listitem")).toHaveCount(2);
  await expect(differentials.getByText("Se arma sin programadores")).toBeVisible();
  await expect(differentials.getByText("Precio en moneda local")).toBeVisible();
  await expect(strengths.getByRole("listitem")).toHaveCount(1);
  await expect(strengths.getByText("Puesta en marcha rápida")).toBeVisible();
  await expect(card.getByRole("button", { name: "¿Los datos están mal?" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Regenerar" })).toHaveCount(0);
  // Ya no hay estado vacío ni botón para generar.
  await expect(card.getByRole("button", { name: "Generar análisis" })).toHaveCount(0);
  await expect(card.getByText("Todavía no analizamos este negocio.", { exact: false })).toHaveCount(0);
  // Un GET y UN solo POST (el doble montaje de React no duplica la generación).
  expect(calls.filter((call) => call.path === "/api/businesses/b1/analysis").map((call) => call.method)).toEqual(["GET", "POST"]);
  expect(calls.find((call) => call.method === "POST" && call.path === "/api/businesses/b1/analysis")?.body).toEqual({ regenerate: false });
});

test("ANÁLISIS DEL NEGOCIO: mientras se genera muestra 'Analizando tu negocio…'", async ({ page }) => {
  await mockWorkspace(page);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/businesses/b1/analysis", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await gate;
    return route.fulfill({ json: { analysis: generatedAnalysis, generated: true } });
  });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await expect(card.getByRole("status")).toContainText("Analizando tu negocio…");
  await expect(card.getByRole("button", { name: "Generar análisis" })).toHaveCount(0);
  release();
  await expect(card.getByText("Se arma sin programadores")).toBeVisible();
  await expect(card.getByRole("status")).toHaveCount(0);
});

const analysisPosts = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((call) => call.method === "POST" && call.path === "/api/businesses/b1/analysis");
const businessPatches = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((call) => call.method === "PATCH" && call.path === "/api/businesses/b1");

test("ANÁLISIS DEL NEGOCIO: con análisis guardado se muestra sin generar y ya no hay botón Regenerar", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await expect(card.getByText("Se arma sin programadores")).toBeVisible();
  await expect(card.getByText("Generado el", { exact: false })).toBeVisible();
  await expect(card.getByRole("button", { name: "Regenerar" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "¿Los datos están mal?" })).toBeVisible();
  expect(analysisPosts(calls)).toHaveLength(0);
});

test("ANÁLISIS DEL NEGOCIO: ¿Los datos están mal? abre la ficha, guarda con PATCH y regenera el análisis", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await card.getByRole("button", { name: "¿Los datos están mal?" }).click();
  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Al guardar, actualizamos el análisis con estos datos.")).toBeVisible();
  await expect(dialog.getByLabel("Descripción")).toHaveValue("Catálogo digital para comercios.");
  await dialog.getByLabel("Descripción").fill("Catálogo digital para ferreterías y cafeterías.");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => analysisPosts(calls).length).toBe(1);
  expect(businessPatches(calls)).toHaveLength(1);
  expect(businessPatches(calls)[0].body).toMatchObject({ name: "Loruppa", summary: "Catálogo digital para ferreterías y cafeterías.", valueProps: ["Se arma en minutos"] });
  expect(analysisPosts(calls)[0].body).toEqual({ regenerate: true });
  // El PATCH va antes que la regeneración (el análisis lee la ficha guardada).
  const order = calls.filter((call) => call.method !== "GET" && call.path.startsWith("/api/businesses/b1")).map((call) => call.method);
  expect(order).toEqual(["PATCH", "POST"]);
  await expect(card.getByText("Se arma sin programadores")).toBeVisible();
  // La ficha editada queda en la vista: al reabrir trae el valor nuevo.
  await card.getByRole("button", { name: "¿Los datos están mal?" }).click();
  await expect(page.getByRole("dialog", { name: "Administrar negocio" }).getByLabel("Descripción")).toHaveValue("Catálogo digital para ferreterías y cafeterías.");
});

test("ANÁLISIS DEL NEGOCIO: si el cambio no toca lo que lee el análisis se guarda sin regenerar (sin gasto de IA)", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await card.getByRole("button", { name: "¿Los datos están mal?" }).click();
  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await dialog.getByLabel("Qué busca su comprador").fill("catálogo online\ntienda web");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => businessPatches(calls).length).toBe(1);
  await page.waitForTimeout(300);
  expect(analysisPosts(calls)).toHaveLength(0);
});

test("ANÁLISIS DEL NEGOCIO: cancelar o error al guardar no regenera; el error se ve en el diálogo", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis, businessPatch: { status: 403, json: { error: "forbidden" } } });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await card.getByRole("button", { name: "¿Los datos están mal?" }).click();
  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await dialog.getByLabel("Nombre").fill("Loruppa Pro");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Nombre").fill("   ");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Escribí el nombre del negocio.");
  expect(businessPatches(calls)).toHaveLength(1); // el nombre vacío ni siquiera sale al servidor
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toHaveCount(0);
  expect(analysisPosts(calls)).toHaveLength(0);
  await expect(card.getByText("Se arma sin programadores")).toBeVisible();
});

test("ANÁLISIS DEL NEGOCIO: si guarda pero falla la regeneración muestra el error con Reintentar (regenera de nuevo)", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis, analysisGenerate: { status: 429, json: { error: "rate_limited" } } });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await card.getByRole("button", { name: "¿Los datos están mal?" }).click();
  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await dialog.getByLabel("Título de la propuesta de valor").fill("Catálogo sin código");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card.getByText("Se arma sin programadores")).toBeVisible(); // el análisis anterior sigue visible
  await card.getByRole("button", { name: "Reintentar" }).click();
  await expect.poll(() => analysisPosts(calls).length).toBe(2);
  expect(analysisPosts(calls).map((call) => call.body)).toEqual([{ regenerate: true }, { regenerate: true }]);
});

test("ANÁLISIS DEL NEGOCIO: un vendedor del equipo no ve ¿Los datos están mal? (solo lee)", async ({ page }) => {
  await mockWorkspace(page, { analysis: generatedAnalysis, businesses: [{ ...loruppa, role: "seller" }, pymeRocket] });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await expect(card.getByText("Se arma sin programadores")).toBeVisible();
  await expect(card.getByRole("button", { name: "¿Los datos están mal?" })).toHaveCount(0);
});

test("ANÁLISIS DEL NEGOCIO: el formulario también funciona en inglés (Is the data wrong?)", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/en/campanas");
  const card = page.getByRole("region", { name: "Loruppa analysis" });
  await card.getByRole("button", { name: "Is the data wrong?" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("When you save, we update the analysis with this data.")).toBeVisible();
  await dialog.getByLabel("Name").fill("Loruppa Pro");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => analysisPosts(calls).length).toBe(1);
});

test("ANÁLISIS DEL NEGOCIO: si falla la generación automática muestra el error con Reintentar; si falla la carga ofrece Reintentar", async ({ page }) => {
  const calls = await mockWorkspace(page, { analysisGenerate: { status: 502, json: { error: "generate_failed" } } });
  await page.goto("/campanas");
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  await expect(card.getByText("No pudimos generar el análisis. Probá de nuevo.")).toBeVisible();
  // No reintenta solo: un único POST hasta que el usuario toque Reintentar.
  await page.waitForTimeout(300);
  expect(calls.filter((call) => call.method === "POST" && call.path === "/api/businesses/b1/analysis")).toHaveLength(1);
  await expect(card.getByRole("button", { name: "Generar análisis" })).toHaveCount(0);
  await card.getByRole("button", { name: "Reintentar" }).click();
  await expect.poll(() => calls.filter((call) => call.method === "POST" && call.path === "/api/businesses/b1/analysis").length).toBe(2);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockWorkspace(page, { analysisLoad: { status: 503, json: { error: "workspace_unavailable" } } });
  await page.reload();
  await expect(page.getByRole("region", { name: "Análisis de Loruppa" }).getByText("No pudimos cargar el análisis.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Análisis de Loruppa" }).getByRole("button", { name: "Reintentar" })).toBeVisible();
});

test("ANÁLISIS DEL NEGOCIO: no aparece sin campañas y en inglés usa los textos en inglés", async ({ page }) => {
  await mockWorkspace(page, { active: "b2" });
  await page.goto("/campanas");
  await expect(page.getByRole("heading", { name: "PymeRocket todavía no tiene campañas" })).toBeVisible();
  await expect(page.getByRole("region", { name: /Análisis de/ })).toHaveCount(0);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/en/campanas");
  const card = page.getByRole("region", { name: "Loruppa analysis" });
  await expect(card.getByRole("region", { name: "Differentiators for your ICP" })).toBeVisible();
  await expect(card.getByRole("region", { name: "Angles for your proposals" })).toBeVisible();
});

test("ELIMINAR LEADS DE LA CAMPAÑA SELECCIONADA: Mis campañas ya no muestra la sección de leads ni pide los leads", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/campanas");
  await page.getByRole("button", { name: /Cafeterías/ }).click();
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: /^Leads de / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buscar más leads" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ver propuestas" })).toHaveCount(0);
  await expect(page.getByText(/^Búsqueda: /)).toHaveCount(0);
  expect(calls.some((call) => /\/api\/sales-campaigns\/[^/]+\/leads/.test(call.path))).toBe(false);
});

test("ANÁLISIS DEL NEGOCIO: sin scroll horizontal a 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/campanas");
  await expect(page.getByRole("region", { name: "Análisis de Loruppa" }).getByText("Se arma sin programadores")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("MIS CAMPAÑAS sin encabezado de página: sin título visible, subtítulo ni chips; h1 solo para lectores", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/campanas");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toBeVisible();
  const h1 = page.getByRole("heading", { level: 1, name: "Mis campañas" });
  await expect(h1).toHaveCount(1);
  const box = await h1.boundingBox();
  expect((box?.width ?? 0) <= 1 && (box?.height ?? 0) <= 1).toBe(true); // sr-only
  await expect(page.getByText("Los rubros a los que conviene venderle a cada negocio, con sus leads.")).toHaveCount(0);
  await expect(page.getByText(/^\d+ campañas?$/)).toHaveCount(0);
  await expect(page.getByText(/^Negocio: /)).toHaveCount(0);
});

test("RESUMEN DEL NEGOCIO EN CAMPAÑAS: arriba rubros y análisis (columnas lado a lado), abajo competidores a ancho completo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { analysis: generatedAnalysis });
  await page.goto("/campanas");
  const summary = page.getByRole("region", { name: "Resumen de Loruppa" });
  const segments = await summary.getByRole("heading", { name: "Rubros que mejor van" }).boundingBox();
  const card = page.getByRole("region", { name: "Análisis de Loruppa" });
  const analysis = await card.boundingBox();
  const competitors = await summary.getByRole("heading", { name: "Competidores", exact: true }).boundingBox();
  expect(segments && analysis && competitors).toBeTruthy();
  // Rubros, luego Análisis, luego Competidores; los tres a ancho completo del resumen.
  expect(segments!.y).toBeLessThan(analysis!.y);
  expect(competitors!.y).toBeGreaterThan(analysis!.y + analysis!.height - 1);
  const summaryBox = (await summary.boundingBox())!;
  expect(analysis!.width).toBeGreaterThan(summaryBox.width - 2);
  // Diferenciales | Puntos fuertes en dos columnas.
  const left = (await card.getByRole("region", { name: "Diferenciales para tu ICP" }).boundingBox())!;
  const right = (await card.getByRole("region", { name: "Ángulos para tus propuestas" }).boundingBox())!;
  expect(Math.abs(left.y - right.y)).toBeLessThan(4);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  // La fecha y "¿Los datos están mal?" viven en el encabezado de la card.
  const date = (await card.getByText("Generado el", { exact: false }).boundingBox())!;
  const regenerate = (await card.getByRole("button", { name: "¿Los datos están mal?" }).boundingBox())!;
  expect(regenerate.y).toBeLessThan(left.y);
  expect(Math.abs(date.y - regenerate.y)).toBeLessThan(30);
  // La grilla de competidores usa el ancho completo: las 2 tarjetas locales en una sola fila.
  const tops = await summary.getByRole("region", { name: "Locales", exact: true }).getByRole("listitem").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
  expect(tops).toHaveLength(2);
  expect(new Set(tops).size).toBe(1);
});

test("MIS CAMPAÑAS: pestañas Campañas / Plantillas de propuestas, estado en ?tab= y enlace directo", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(/\/api\/proposal-templates(\/|\?|$)/, (route) => route.fulfill({ json: { businessId: "b1", templates: [] } }));
  await page.goto("/campanas");
  const tabs = page.getByRole("tablist", { name: "Pestañas de Mis campañas" });
  await expect(tabs.getByRole("tab", { name: "Campañas" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toBeVisible();
  await tabs.getByRole("tab", { name: "Plantillas de propuestas" }).click();
  await expect(page).toHaveURL(/\/campanas\?tab=plantillas$/);
  await expect(page.getByRole("button", { name: "Crear" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(tabs.getByRole("tab", { name: "Campañas" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/campanas$/);
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toBeVisible();
  await page.goto("/campanas?tab=plantillas");
  await expect(tabs.getByRole("tab", { name: "Plantillas de propuestas" })).toHaveAttribute("aria-selected", "true");
});
