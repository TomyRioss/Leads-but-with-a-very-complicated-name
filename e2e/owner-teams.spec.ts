import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Owner > "Equipos y vendedores". Sesión y API simuladas en el navegador (page.route): ningún request de UI toca PocketBase
// (e2e corre contra producción, no se escribe nada). El 401 se prueba contra el servidor real: no hay sesión, no se llega a PocketBase.
// OWNER_TEAMS_SHOTS=<carpeta> guarda capturas de escritorio y móvil.
const owner = { id: "u0", email: "owner@leadta.test", name: "Owner", credits: 999, role: "owner", access: "ok", trialEndsAt: "" };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const seller = (i: number) => ({
  userId: `s${i}`, name: i % 4 === 0 ? "" : `Vendedor ${i} de la sucursal norte con apellido muy largo`, email: `vendedor.comercial.${i}@empresa-con-dominio-muy-largo.com.ar`,
  businessId: `b${i % 3}`, businessName: i % 2 ? "Panadería y Confitería Artesanal Los Hermanos Rodríguez Fernández" : "Café del Centro",
  role: i % 5 === 0 ? "admin" : "seller", credits: 400 - i * 25, searches: 30 - i, leads: 200 - i * 10, whatsapp: 50 - i * 2, emails: 20 - i, statusChanges: 20 - i, actions: 90 - i * 4,
  lastActivity: i === 7 ? "" : daysAgo(i), monthlyCap: i % 3 === 0 ? 0 : 500, spentMonth: i % 3 === 0 ? 40 : 100 + i * 60,
});
const businesses = [
  { businessId: "b0", name: "Café del Centro", ownerEmail: "dueno.cafe@empresa.com.ar", ownerName: "Marta Gómez", admins: 1, sellers: 3, actions: 480, memberCredits: 1250, ownerCredits: 300, lastActivity: daysAgo(0) },
  { businessId: "b1", name: "Panadería y Confitería Artesanal Los Hermanos Rodríguez Fernández", ownerEmail: "contacto.comercial.departamento-ventas@empresa-internacional-muy-larga.com.ar", ownerName: "", admins: 0, sellers: 2, actions: 120, memberCredits: 310.5, ownerCredits: 0, lastActivity: daysAgo(4) },
];
const overview = (range: number) => ({
  range, generatedAt: new Date().toISOString(), truncated: false, unavailable: [],
  kpis: { teamBusinesses: 2, admins: 1, sellers: 5, memberAccounts: 6, activeSellers: 4, invitesCreated: 8, invitesAccepted: 5, invitesExpired: 2, acceptanceRate: 0.625, creditsMembers: 1560.5, creditsOwners: 300, messagesWhatsapp: 140, messagesEmail: 52 },
  sellers: Array.from({ length: 18 }, (_, i) => seller(i + 1)),
  businesses,
  alerts: {
    capReached: [{ userId: "s2", name: "Vendedor 2", email: "v2@empresa.com", businessId: "b1", businessName: "Café del Centro", cap: 500, spent: 440, percent: 88 }],
    expiredInvites: [{ id: "i1", businessId: "b0", businessName: "Café del Centro", role: "seller", kind: "email", email: "nuevo.vendedor@empresa.com", expiresAt: daysAgo(3) }, { id: "i2", businessId: "b1", businessName: "Panadería Los Hermanos", role: "admin", kind: "link", email: "", expiresAt: daysAgo(9) }],
    expiredInvitesTotal: 2,
    inactiveSellers: [{ userId: "s7", name: "Vendedor 7", email: "v7@empresa.com", businessId: "b0", businessName: "Café del Centro", lastActivity: "" }],
  },
});
const activityItem = (i: number) => ({
  id: `a${i}`, actorId: i % 2 ? "s1" : "s2", actorName: i % 2 ? "Vendedor 1" : "", actorEmail: i % 2 ? "v1@empresa.com" : "vendedor.comercial.2@empresa-con-dominio-muy-largo.com.ar", role: i % 2 ? "seller" : "admin",
  action: ["lead_search", "message_sent_whatsapp", "lead_status_change", "export_csv", "credits_refund"][i % 5], targetType: "lead", targetId: `l${i}`, credits: i % 5 === 0 ? 12 : 0,
  meta: i % 5 === 0 ? { query: "panaderías en Córdoba", results: 25 } : {}, created: daysAgo(i / 4),
});
const activityPage = (page: number, empty = false) => ({
  business: { id: "b0", name: "Café del Centro" },
  members: [{ id: "s1", name: "Vendedor 1", email: "v1@empresa.com", role: "seller" }, { id: "s2", name: "", email: "v2@empresa.com", role: "admin" }],
  items: empty ? [] : Array.from({ length: 25 }, (_, i) => activityItem(i + (page - 1) * 25)),
  page, totalPages: empty ? 1 : 3, totalItems: empty ? 0 : 61, unavailable: false,
});

async function mockOwner(page: Page, { empty = false, requests = [] as string[] } = {}) {
  // Catch-all primero: las rutas registradas después tienen prioridad. Nada llega al servidor real.
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: owner } }));
  await page.route("**/api/owner/me", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/owner/teams**", (route) => {
    const url = new URL(route.request().url());
    requests.push(`${url.pathname}${url.search}`);
    if (url.pathname === "/api/owner/teams") {
      const body = overview(Number(url.searchParams.get("range")) || 30);
      return route.fulfill({ json: empty ? { ...body, kpis: { ...body.kpis, teamBusinesses: 0, sellers: 0, admins: 0, invitesCreated: 0, invitesAccepted: 0, acceptanceRate: null }, sellers: [], businesses: [], alerts: { capReached: [], expiredInvites: [], expiredInvitesTotal: 0, inactiveSellers: [] } } : body });
    }
    if (url.pathname === "/api/owner/teams/b0/activity") return route.fulfill({ json: activityPage(Number(url.searchParams.get("page")) || 1, empty) });
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 1);
}

async function shot(page: Page, name: string) {
  const dir = process.env.OWNER_TEAMS_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `owner-teams-${name}.png`), fullPage: !name.includes("mobile") });
}

test("api owner/teams: sin sesión responde 401 en las tres rutas", async ({ request }) => {
  for (const url of ["/api/owner/teams?range=30", "/api/owner/teams/abc123/activity?page=1", "/api/owner/teams/export?type=sellers&range=30", "/api/owner/teams/export?type=sellers&range=30&format=xlsx"]) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(401);
  }
});

test("owner equipos: KPIs, alertas, ranking y tabla por negocio", async ({ page }) => {
  const requests: string[] = [];
  await mockOwner(page, { requests });
  await page.goto("/owner?s=equipos");
  await expect(page.getByRole("heading", { level: 1, name: /Equipos y vendedores/ })).toBeVisible();
  await expect(page.locator("main dd").first()).toHaveText("2");
  await expect(page.getByText("62% de aceptación").or(page.getByText("63% de aceptación"))).toBeVisible();
  await expect(page.getByRole("heading", { name: /Alertas/ })).toBeVisible();
  await expect(page.getByText("440 de 500 créditos (88%)")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Ranking de vendedores/ })).toBeVisible();
  // El ranking llega ordenado por créditos y se pagina de a 15.
  await expect(page.locator("main table").first().locator("tbody tr")).toHaveCount(15);
  await expect(page.getByRole("navigation", { name: "Paginación" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Exportar CSV" }).first()).toHaveAttribute("href", "/api/owner/teams/export?type=sellers&range=30");
  await expect(page.getByRole("link", { name: "Exportar CSV" }).nth(1)).toHaveAttribute("href", "/api/owner/teams/export?type=businesses&range=30");
  expect(requests).toContain("/api/owner/teams?range=30");
  await shot(page, "desktop");
});

test("owner equipos: cambiar el rango pide /api/owner/teams con range=7 y ordenar reordena el ranking", async ({ page }) => {
  const requests: string[] = [];
  await mockOwner(page, { requests });
  await page.goto("/owner?s=equipos");
  const first = page.locator("main table").first().locator("tbody tr").first();
  await expect(first).toContainText("vendedor.comercial.1@");
  await page.getByRole("button", { name: "7 días" }).click();
  await expect.poll(() => requests.includes("/api/owner/teams?range=7")).toBe(true);
  await page.getByRole("button", { name: /Ordenar por Búsquedas/ }).click();
  await expect(page.locator("main table").first().locator("tbody tr").first()).toContainText("vendedor.comercial.1@");
  await page.getByRole("button", { name: /Ordenar por Búsquedas/ }).click();
  await expect(page.locator("main table").first().locator("tbody tr").first()).toContainText("vendedor.comercial.18@");
});

test("owner equipos: drill-down a la actividad del negocio con filtros, paginación y export", async ({ page }) => {
  const requests: string[] = [];
  await mockOwner(page, { requests });
  await page.goto("/owner?s=equipos");
  await page.getByRole("button", { name: /Ver actividad: Café del Centro/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Café del Centro/ })).toBeVisible();
  await expect(page.locator("main ol > li")).toHaveCount(25);
  await shot(page, "activity-desktop");

  await page.locator("main select").first().selectOption("s1");
  await page.locator("main select").nth(1).selectOption("lead_search");
  await page.getByLabel("Desde").fill("2026-11-01");
  await expect.poll(() => requests.some((r) => r.includes("/b0/activity") && r.includes("member=s1") && r.includes("action=lead_search") && r.includes("from=2026-11-01"))).toBe(true);
  await expect(page.getByRole("link", { name: "Exportar CSV" })).toHaveAttribute("href", /\/api\/owner\/teams\/export\?member=s1&action=lead_search&from=2026-11-01&type=activity&business=b0/);

  await expect(page.getByRole("link", { name: "Exportar Excel" })).toHaveAttribute("href", /\/api\/owner\/teams\/export\?member=s1&action=lead_search&from=2026-11-01&type=activity&business=b0&format=xlsx/);

  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect.poll(() => requests.some((r) => r.includes("/b0/activity") && r.includes("page=2"))).toBe(true);
  await expect(page.getByText("Página 2 de 3")).toBeVisible();

  await page.getByRole("button", { name: "Limpiar filtros" }).click();
  await page.getByRole("button", { name: /Volver a equipos/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Equipos y vendedores/ })).toBeVisible();
});

test("owner equipos: estado vacío sin equipos", async ({ page }) => {
  await mockOwner(page, { empty: true });
  await page.goto("/owner?s=equipos");
  await expect(page.getByText("Todavía no hay miembros en equipos.")).toBeVisible();
  await expect(page.getByText("Todavía no hay negocios con equipo.")).toBeVisible();
  await expect(page.getByText("Sin alertas por ahora.")).toBeVisible();
});

for (const width of [360, 768, 1280] as const) {
  test(`owner equipos @ ${width}px: sin desborde horizontal`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 1800 : 900 });
    await mockOwner(page);
    await page.goto("/owner?s=equipos");
    await expect(page.getByRole("heading", { name: /Ranking de vendedores/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (width === 360) await shot(page, "mobile");
    await page.getByRole("button", { name: /Ver actividad: Café del Centro/ }).click();
    await expect(page.locator("main ol > li").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (width === 360) await shot(page, "activity-mobile");
  });
}
