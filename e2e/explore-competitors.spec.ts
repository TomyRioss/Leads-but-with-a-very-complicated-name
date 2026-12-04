import { expect, test, type Page, type Route } from "@playwright/test";

// Competidores locales / internacionales en /explorar (paso 2) y en /negocios, y el botón "Regenerar" (solo desarrollo).
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase (producción) ni corre IA.

type Competitor = { name: string; domain: string; scope?: "local" | "international"; summary?: string; differentiators?: string[] };

const LOCAL: Competitor[] = [
  { name: "Tiendanube", domain: "tiendanube.com", scope: "local" },
  { name: "Empretienda", domain: "empretienda.com", scope: "local" },
];
const INTERNATIONAL: Competitor[] = [
  { name: "Shopify", domain: "shopify.com", scope: "international" },
  { name: "Wix", domain: "wix.com", scope: "international" },
];
const LEGACY: Competitor[] = [{ name: "Tiendanube", domain: "tiendanube.com" }, { name: "Wix", domain: "wix.com" }];

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia" };
const DIFFERENTIATORS = ["Catálogo listo en 5 minutos sin diseñador", "Pedidos llegan directo al WhatsApp del comercio", "Sin comisión por venta"];
const competitorsData = (competitors: Competitor[], differentiators?: string[]) => ({
  headline: "Catálogo digital sin código",
  valueProps: ["Se arma en minutos", "Pedidos por WhatsApp"],
  buyerSearches: ["catálogo online", "menú digital"],
  ...(differentiators ? { differentiators } : {}),
  competitors,
});
const campaigns = [{ id: "c1", name: "Cafeterías", icon: "utensils", fit: 92, pitch: "Menú **digital**", pain: "Cartas viejas", criteria: ["Tiene Instagram"], examples: ["Cafés"], keywords: ["cafetería"] }];
const fullRun = (competitors: Competitor[], differentiators?: string[]) => ({
  token: "", input: { mode: "web", url: "https://loruppa.com" }, campaignId: "c1",
  product, competitors: competitorsData(competitors, differentiators), campaigns, leads: [], proposals: [],
});

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
const hang = () => new Promise<void>(() => {});

/** Simula /api/*: GET /api/explore devuelve `run`; POST /api/explore/competitors responde `regenerated` por NDJSON; el resto de pasos queda colgado. */
async function mockExplore(page: Page, run: unknown, regenerated?: unknown) {
  const competitorBodies: unknown[] = [];
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/explore") return json(route, run);
    if (pathname === "/api/explore/competitors" && request.method() === "POST") {
      competitorBodies.push(request.postDataJSON());
      if (regenerated === undefined) return hang();
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ data: regenerated })}\n` });
    }
    if (pathname === "/api/explore/claim") return json(route, { error: "unauthorized" }, 401);
    if (pathname.startsWith("/api/explore/")) return hang();
    if (pathname === "/api/auth/me") return json(route, { user: null }, 401);
    return json(route, {});
  });
  return competitorBodies;
}

async function openCompetitorsStep(page: Page) {
  await page.goto("/explorar");
  await page.getByRole("navigation").getByRole("button", { name: /Explorar competidores/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tu producto y tus competidores");
  return page.getByRole("main").getByRole("region", { name: "Tu producto y tus competidores" });
}

test("COMPETIDORES LOCALES E INTERNACIONALES: /explorar agrupa con subtítulos y cuenta el total", async ({ page }) => {
  await mockExplore(page, fullRun([...LOCAL, ...INTERNATIONAL]));
  const block = await openCompetitorsStep(page);
  await expect(block.getByText("4 encontrados", { exact: true })).toBeVisible();
  await expect(block.getByRole("heading", { name: "Locales", exact: true })).toBeVisible();
  await expect(block.getByRole("heading", { name: "Internacionales", exact: true })).toBeVisible();
  const local = block.getByRole("region", { name: "Locales", exact: true });
  const international = block.getByRole("region", { name: "Internacionales", exact: true });
  await expect(local.getByRole("listitem")).toHaveCount(2);
  await expect(international.getByRole("listitem")).toHaveCount(2);
  await expect(local.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(local.getByText("Empretienda", { exact: true })).toBeVisible();
  await expect(international.getByText("Shopify", { exact: true })).toBeVisible();
  await expect(international.getByText("Wix", { exact: true })).toBeVisible();
});

test("DIFERENCIALES: /explorar paso 2 muestra la lista de diferenciales y la oculta en datos viejos", async ({ page }) => {
  await mockExplore(page, fullRun([...LOCAL, ...INTERNATIONAL], DIFFERENTIATORS));
  const block = await openCompetitorsStep(page);
  await expect(block.getByRole("heading", { name: "Diferenciales", exact: true })).toBeVisible();
  for (const item of DIFFERENTIATORS) await expect(block.getByText(item, { exact: true })).toBeVisible();

  const legacy = await page.context().newPage();
  await mockExplore(legacy, fullRun([...LOCAL, ...INTERNATIONAL]));
  const legacyBlock = await openCompetitorsStep(legacy);
  await expect(legacyBlock.getByRole("heading", { name: "Competidores", exact: true })).toBeVisible();
  await expect(legacyBlock.getByRole("heading", { name: "Diferenciales", exact: true })).toHaveCount(0);
});

const DETAILED: Competitor[] = [{
  name: "Tiendanube", domain: "tiendanube.com", scope: "local",
  summary: "Plataforma para armar una tienda online propia.",
  differentiators: ["Catálogo listo en 5 minutos", "Pedidos directo al WhatsApp", "Sin comisión por venta"],
}];

test("DETALLE DE COMPETIDOR: la tarjeta abre un modal con link a la web, resumen y diferenciales", async ({ page }) => {
  await mockExplore(page, fullRun([...DETAILED, ...INTERNATIONAL]));
  const block = await openCompetitorsStep(page);
  const card = block.getByRole("button", { name: "Ver detalle de Tiendanube" });
  await card.focus();
  await page.keyboard.press("Enter"); // La tarjeta es un botón: abre con teclado.
  const dialog = page.getByRole("dialog", { name: "Tiendanube" });
  await expect(dialog).toBeVisible();
  const link = dialog.getByRole("link", { name: "Visitar sitio web" });
  await expect(link).toHaveAttribute("href", "https://tiendanube.com");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  await expect(link).toHaveAttribute("rel", /noreferrer/);
  await expect(dialog.getByText("Plataforma para armar una tienda online propia.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Cómo te diferencias" })).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(3);
  await expect(dialog.getByText("Sin comisión por venta", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/competitor-modal.png" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();
});

test("DETALLE DE COMPETIDOR: datos viejos sin resumen ni diferenciales muestran solo el link", async ({ page }) => {
  await mockExplore(page, fullRun([...LOCAL, ...INTERNATIONAL]));
  const block = await openCompetitorsStep(page);
  await block.getByRole("button", { name: "Ver detalle de Shopify" }).click();
  const dialog = page.getByRole("dialog", { name: "Shopify" });
  await expect(dialog.getByRole("link", { name: "Visitar sitio web" })).toHaveAttribute("href", "https://shopify.com");
  await expect(dialog.getByRole("heading", { name: "Qué hace" })).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Cómo te diferencias" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog).toHaveCount(0);
});

// ORQ-1-0192: el paso pide entre 10 y 16; con el máximo (8 + 8) la grilla no se desborda a 390 ni a 1440.
const many = (scope: "local" | "international", count: number): Competitor[] =>
  Array.from({ length: count }, (_, i) => ({ name: `${scope === "local" ? "Local" : "Global"} ${i + 1}`, domain: `${scope}${i + 1}.com`, scope }));

for (const width of [390, 1440]) {
  test(`COMPETIDORES 10 A 16: /explorar con 16 (8 + 8) muestra ambos grupos y "16 encontrados" a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockExplore(page, fullRun([...many("local", 8), ...many("international", 8)]));
    const block = await openCompetitorsStep(page);
    await expect(block.getByText("16 encontrados", { exact: true })).toBeVisible();
    await expect(block.getByRole("region", { name: "Locales", exact: true }).getByRole("listitem")).toHaveCount(8);
    await expect(block.getByRole("region", { name: "Internacionales", exact: true }).getByRole("listitem")).toHaveCount(8);
    await expect(block.getByText("Global 8", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("COMPETIDORES LOCALES E INTERNACIONALES: /explorar sin locales no muestra el subtítulo Locales", async ({ page }) => {
  await mockExplore(page, fullRun(INTERNATIONAL));
  const block = await openCompetitorsStep(page);
  await expect(block.getByRole("heading", { name: "Internacionales", exact: true })).toBeVisible();
  await expect(block.getByRole("region", { name: "Internacionales", exact: true }).getByRole("listitem")).toHaveCount(2);
  await expect(block.getByRole("heading", { name: "Locales", exact: true })).toHaveCount(0);
  await expect(block.getByRole("region", { name: "Locales", exact: true })).toHaveCount(0);
});

test("COMPETIDORES LOCALES E INTERNACIONALES: /explorar con datos viejos sin alcance muestra una sola lista", async ({ page }) => {
  await mockExplore(page, fullRun(LEGACY));
  const block = await openCompetitorsStep(page);
  await expect(block.getByText("2 encontrados", { exact: true })).toBeVisible();
  await expect(block.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(block.getByText("Wix", { exact: true })).toBeVisible();
  await expect(block.getByRole("heading", { name: "Locales", exact: true })).toHaveCount(0);
  await expect(block.getByRole("heading", { name: "Internacionales", exact: true })).toHaveCount(0);
});

test("REGENERAR COMPETIDORES: botón en desarrollo, a la izquierda de Continuar, pide regenerate:true", async ({ page, request }) => {
  // "Continuar" solo existe con ENVIROMENT=dev (avance manual): lo lee el /api/status real (GET sin escrituras).
  const status = (await (await request.get("/api/status")).json()) as { environment?: string };
  const manualAdvance = status.environment === "dev";
  // Con avance manual, una corrida con el paso 3 pendiente muestra "Continuar"; sin él, la corrida completa evita que el paso 3 arranque solo.
  const run = manualAdvance
    ? { ...fullRun([...LOCAL, ...INTERNATIONAL]), campaigns: null, leads: null, proposals: null, campaignId: "" }
    : fullRun([...LOCAL, ...INTERNATIONAL]);
  const regenerated = competitorsData([{ name: "Mercado Shops", domain: "mercadoshops.com", scope: "local" }, { name: "Squarespace", domain: "squarespace.com", scope: "international" }]);
  const bodies = await mockExplore(page, run, regenerated);
  const block = await openCompetitorsStep(page);

  const regenerate = page.getByRole("button", { name: "Regenerar", exact: true });
  await expect(regenerate).toBeVisible();
  const proceed = page.getByRole("button", { name: "Continuar", exact: true });
  if (manualAdvance) {
    await expect(proceed).toBeVisible();
    const [regenerateBox, continueBox] = await Promise.all([regenerate.boundingBox(), proceed.boundingBox()]);
    expect(regenerateBox && continueBox).toBeTruthy();
    expect(regenerateBox!.x + regenerateBox!.width).toBeLessThanOrEqual(continueBox!.x);
    expect(Math.abs(regenerateBox!.y - continueBox!.y)).toBeLessThan(4);
  } else {
    await expect(proceed).toHaveCount(0);
  }

  await regenerate.click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ regenerate: true });
  await expect(block.getByText("Mercado Shops", { exact: true })).toBeVisible();
  await expect(block.getByText("Squarespace", { exact: true })).toBeVisible();
  await expect(block.getByText("Tiendanube", { exact: true })).toHaveCount(0);
});

// ─── /negocios ───────────────────────────────────────────────────────────────

const user = { id: "comp-e2e", email: "comp@example.com", name: "Comp", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = (id: string, name: string, competitors: Competitor[]) => ({
  id, name, domain: `${id}.com`, summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
  headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos"], buyerSearches: ["catálogo online"],
  competitors, created: "2026-11-20T10:00:00.000Z", onboardingStep: "done",
});

async function mockWorkspace(page: Page, businesses: unknown[]) {
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* storage bloqueado */ } }, user.email);
  // Primero el comodín: las rutas registradas después tienen prioridad.
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses, activeId: (businesses[0] as { id: string }).id } }));
}

test("COMPETIDORES LOCALES E INTERNACIONALES: /negocios agrupa por alcance y oculta grupos vacíos", async ({ page }) => {
  await mockWorkspace(page, [business("b1", "Loruppa", [...LOCAL, ...INTERNATIONAL]), business("b2", "Solo Local", LOCAL)]);
  await page.goto("/negocios");

  const both = page.getByRole("article", { name: "Loruppa" });
  await expect(both).toBeVisible();
  await expect(both.getByText("4 competidores", { exact: true })).toBeVisible();
  await expect(both.getByRole("heading", { name: "Locales", exact: true })).toBeVisible();
  await expect(both.getByRole("heading", { name: "Internacionales", exact: true })).toBeVisible();
  await expect(both.getByRole("region", { name: "Locales", exact: true }).getByRole("listitem")).toHaveCount(2);
  await expect(both.getByRole("region", { name: "Internacionales", exact: true }).getByRole("listitem")).toHaveCount(2);
  await expect(both.getByRole("region", { name: "Internacionales", exact: true }).getByText("Shopify", { exact: true })).toBeVisible();

  const localOnly = page.getByRole("article", { name: "Solo Local" });
  await expect(localOnly).toBeVisible();
  await expect(localOnly.getByRole("heading", { name: "Locales", exact: true })).toBeVisible();
  await expect(localOnly.getByRole("region", { name: "Locales", exact: true }).getByRole("listitem")).toHaveCount(2);
  await expect(localOnly.getByRole("heading", { name: "Internacionales", exact: true })).toHaveCount(0);
});

test("DETALLE DE COMPETIDOR: /negocios abre el mismo modal desde la tarjeta", async ({ page }) => {
  await mockWorkspace(page, [business("b1", "Loruppa", [...DETAILED, ...INTERNATIONAL])]);
  await page.goto("/negocios");
  await page.getByRole("article", { name: "Loruppa" }).getByRole("button", { name: "Ver detalle de Tiendanube" }).click();
  const dialog = page.getByRole("dialog", { name: "Tiendanube" });
  await expect(dialog.getByRole("link", { name: "Visitar sitio web" })).toHaveAttribute("href", "https://tiendanube.com");
  await expect(dialog.getByText("Sin comisión por venta", { exact: true })).toBeVisible();
});
