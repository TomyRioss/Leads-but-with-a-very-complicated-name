import { expect, test, type Page, type Route } from "@playwright/test";

// /campanas?business=<id>: resumen del negocio (competidores + rubros que mejor van) y estado vacío con "Generar campañas".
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
type Overrides = { businesses?: unknown[]; campaigns?: ReturnType<typeof campaign>[]; generate?: Reply };

async function mockWorkspace(page: Page, overrides: Overrides = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const list = [...(overrides.campaigns ?? loruppaCampaigns)];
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
    if (path === "/api/businesses") return route.fulfill({ json: { businesses: overrides.businesses ?? [loruppa, pymeRocket] } });
    if (path === "/api/sales-campaigns/generate" && method === "POST") {
      const reply = overrides.generate ?? { status: 200, json: { campaigns: generatedCampaigns, generated: true } };
      if (reply.status === 200) list.push(...((reply.json as { campaigns: ReturnType<typeof campaign>[] }).campaigns));
      return route.fulfill({ status: reply.status, json: reply.json });
    }
    if (path === "/api/sales-campaigns") {
      const filter = url.searchParams.get("business");
      return route.fulfill({ json: { campaigns: filter ? list.filter((item) => item.businessId === filter) : list } });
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
  await page.goto("/campanas?business=b1");
  await expectLoruppaSummary(page);
});

test("RESUMEN DEL NEGOCIO EN CAMPAÑAS: competidores sin scope se muestran en una lista plana", async ({ page }) => {
  await mockWorkspace(page, { businesses: [{ ...loruppa, competitors: legacyCompetitors }, pymeRocket] });
  await page.goto("/campanas?business=b1");
  const summary = page.getByRole("region", { name: "Resumen de Loruppa" });
  await expect(summary.getByRole("heading", { name: "Competidores", exact: true })).toBeVisible();
  await expect(summary.getByText("2 competidores", { exact: true })).toBeVisible();
  await expect(summary.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(summary.getByText("Wix", { exact: true })).toBeVisible();
  await expect(summary.getByRole("heading", { name: "Locales", exact: true })).toHaveCount(0);
  await expect(summary.getByRole("heading", { name: "Internacionales", exact: true })).toHaveCount(0);
});

test("GENERAR CAMPAÑAS DE UN NEGOCIO: estado vacío, POST con el negocio y luego tarjetas y rubros", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/campanas?business=b2");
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
  await mockWorkspace(page, { generate: { status: 502, json: { error: "generate_failed" } } });
  await page.goto("/campanas?business=b2");
  const button = page.getByRole("button", { name: "Generar campañas" });
  await button.click();
  await expect(page.getByText("No pudimos generar las campañas. Probá de nuevo.")).toBeVisible();
  await expect(button).toBeEnabled();
});

test("RESUMEN DEL NEGOCIO EN CAMPAÑAS: negocio desconocido muestra no encontrado", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/campanas?business=zz-desconocido");
  await expect(page.getByRole("heading", { name: "No encontramos este negocio" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver mis negocios" })).toHaveAttribute("href", /\/negocios$/);
});

for (const width of [390, 1440]) {
  test(`RESUMEN DEL NEGOCIO EN CAMPAÑAS: sin scroll horizontal a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockWorkspace(page);
    await page.goto("/campanas?business=b1");
    await expectLoruppaSummary(page);
    await expectNoHorizontalOverflow(page);

    await page.goto("/campanas?business=b2");
    await expect(page.getByRole("heading", { name: "PymeRocket todavía no tiene campañas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Generar campañas" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}
