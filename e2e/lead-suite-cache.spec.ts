import { expect, test, type Page, type Route } from "@playwright/test";

// Caché stale-while-revalidate de /lead-suite (lib/client/use-swr.ts): volver a una pestaña o rango no repite el pedido y se ve al instante,
// cambiar de negocio no mezcla datos, refrescar y las mutaciones revalidan, y cerrar sesión / cambiar de usuario no filtra datos.
// Con sesión, todo /api/* se simula en el navegador (nada llega a PocketBase de producción). Cada endpoint responde con `latency` ms de demora:
// lo que aparece antes de esa demora salió del caché, no de la red.

const A = "bizAAAAAAAAAAAA";
const B = "bizBBBBBBBBBBBB";
const DAY_MS = 86_400_000;
const LATENCY = 900;
const business = (id: string, name: string) => ({
  id, name, domain: `${name.toLowerCase()}.com`, summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z",
});
const businesses = [business(A, "Alfa"), business(B, "Beta")];
// Cada usuario y negocio devuelve cifras distintas: si algo se mezcla, el número visible lo delata.
const contacted = (userId: string, biz: string) => (userId === "u1" ? 100 : 200) + (biz === B ? 10 : 0);
const delta = { value: 1, previous: 1 };
const zeros = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));

type Mock = {
  user: { id: string; email: string; name: string; credits: number; role: string; access: string; trialEndsAt: string };
  active: string;
  latency: number;
  /** Retraso extra solo para el dashboard (p. ej. para observar lo cacheado mientras llega la respuesta). */
  dashboardExtra: number;
  counts: Record<string, number>;
  /** Por negocio: pedidos al dashboard. */
  dashboardBy: Record<string, number>;
};

const userOf = (id: string) => ({ id, email: `${id}@example.com`, name: id, credits: 50, role: "user", access: "ok", trialEndsAt: "" });
const lead = (id: string, name: string) => ({ id, name, category: "Pizzería", city: "CABA", phone: "", website: "", batchId: "abcdefghij12345", contactStatus: "contacted", lastContactedAt: null });

async function mockApi(page: Page, init: Partial<Mock> = {}) {
  const state: Mock = { user: userOf("u1"), active: A, latency: LATENCY, dashboardExtra: 0, counts: {}, dashboardBy: {}, ...init };
  const count = (name: string) => { state.counts[name] = (state.counts[name] ?? 0) + 1; };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, state.user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname === "/api/businesses/active" && request.method() === "PATCH") {
      state.active = (request.postDataJSON() as { businessId: string }).businessId;
      return json(route, { activeId: state.active });
    }
    if (pathname === "/api/auth/logout" && request.method() === "POST") return json(route, { ok: true });
    if (pathname === "/api/lead-suite/leads/archive" && request.method() === "POST") {
      return json(route, { archived: true, ids: (request.postDataJSON() as { leadIds: string[] }).leadIds });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user: state.user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses, activeId: state.active });
    if (!pathname.startsWith("/api/lead-suite/")) return json(route, {});
    // Un negocio/usuario se fija al recibir el pedido, no al responder: así una respuesta tardía conserva su dueño.
    const biz = state.active;
    const userId = state.user.id;
    count(pathname.replace("/api/lead-suite/", ""));
    if (pathname === "/api/lead-suite/dashboard") {
      state.dashboardBy[biz] = (state.dashboardBy[biz] ?? 0) + 1;
      await new Promise((resolve) => setTimeout(resolve, state.dashboardExtra));
    }
    await new Promise((resolve) => setTimeout(resolve, state.latency));
    if (pathname === "/api/lead-suite/dashboard") {
      const days = Math.round((Date.parse(url.searchParams.get("to") ?? "") - Date.parse(url.searchParams.get("from") ?? "")) / DAY_MS);
      return json(route, {
        businessId: biz,
        recentContacts: [],
        metrics: {
          range: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" }, totalContactedLeads: contacted(userId, biz), contactsInRange: days, leadsContactedInRange: 1,
          byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
          byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
          byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
        },
      });
    }
    if (pathname === "/api/lead-suite/insights") {
      const days = Math.round((Date.parse(url.searchParams.get("to") ?? "") - Date.parse(url.searchParams.get("from") ?? "")) / DAY_MS);
      return json(route, {
        businessId: biz,
        metrics: {
          range: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" }, timeZone: "UTC", totalContacts: 20,
          kpis: { contacts: { value: days, previous: 1 }, replyRate: delta, avgReplyHours: delta, bestChannel: null, bestHour: null, overdue: 6 },
          trendUnit: "day", trend: [{ date: "2026-11-30", sent: 4, replies: 1 }], funnel: [{ stage: "contacted", count: 20, rateFromPrev: null }],
          channels: [{ channel: "whatsapp", sent: 20, leads: 20, replied: 6, replyRate: 0.3 }], heat: { sent: zeros(), replies: zeros() },
          categories: [], cities: [], overdue: [], weekly: null,
        },
        analysis: { source: "fallback", generatedAt: "2026-12-01T12:00:00Z", observations: [`Análisis ${biz}`] },
        refreshesLeft: 1,
      });
    }
    if (pathname === "/api/lead-suite/report") {
      return json(route, {
        businessId: biz, report: null, distribution: null,
        prediction: { weekStart: "2026-11-30", rank: 3, current: { contacts: 20, replies: 3, meetings: 0 }, projected: { contacts: 45, replies: 7, meetings: 0 } },
        nextReportAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
      });
    }
    if (pathname === "/api/lead-suite/leads") {
      return json(route, { businessId: biz, items: [lead("l1", `Lead de ${biz === A ? "Alfa" : "Beta"}`), lead("l2", "Segundo lead")], page: 1, totalPages: 1 });
    }
    return json(route, {});
  });
  return state;
}

const kpi = (page: Page, label: string) => page.locator(".ls-kpi").filter({ hasText: label });
const tab = (page: Page, name: string) => page.getByRole("tab", { name });
// Antes que LATENCY: si aparece, salió del caché.
const INSTANT = 350;
const settle = (page: Page) => page.waitForTimeout(LATENCY + 500);

async function openAndPrefetch(page: Page, state: Mock) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/lead-suite");
  await expect(kpi(page, "Leads contactados")).toContainText(String(contacted(state.user.id, A)));
  // Precarga de pestañas vecinas tras la primera carga: Resumen (insights) y Reporte semanal.
  await expect.poll(() => state.counts["insights"] ?? 0).toBe(1);
  await expect.poll(() => state.counts["report"] ?? 0).toBe(1);
  await settle(page);
}

test("CACHÉ LEAD SUITE: pestañas ya vistas o precargadas se muestran al instante y no repiten el pedido", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  const before = { ...state.counts };
  expect(before["dashboard"]).toBe(1);
  expect(before["leads"]).toBe(1);

  await tab(page, "Resumen").click();
  await expect(page.locator(".lsm-kpis")).toBeVisible({ timeout: INSTANT });
  await tab(page, "Reporte semanal").click();
  await expect(page.getByTestId("ls-weekly-countdown")).toBeVisible({ timeout: INSTANT });
  await tab(page, "Mis leads").click();
  await expect(page.getByText("Lead de Alfa")).toBeVisible({ timeout: INSTANT });
  await tab(page, "Contactados").click();
  await expect(kpi(page, "Leads contactados")).toBeVisible({ timeout: INSTANT });
  await tab(page, "Resumen").click();
  await expect(page.locator(".lsm-kpis")).toBeVisible({ timeout: INSTANT });
  await settle(page);
  expect(state.counts).toEqual(before);
});

test("CACHÉ LEAD SUITE: volver a un rango ya visto es instantáneo y no repite el pedido", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  await expect(kpi(page, "Contactos en el rango")).toContainText("30");

  await page.getByText("7 días", { exact: true }).click();
  // Rango nuevo: nunca se muestra el de 30 días con la etiqueta de 7; carga y llega lo de 7.
  await expect(kpi(page, "Contactos en el rango")).toHaveCount(0);
  await expect(kpi(page, "Contactos en el rango")).toContainText("7");
  expect(state.counts["dashboard"]).toBe(2);

  await page.getByText("30 días", { exact: true }).click();
  await expect(kpi(page, "Contactos en el rango")).toContainText("30", { timeout: INSTANT });
  await page.getByText("7 días", { exact: true }).click();
  await expect(kpi(page, "Contactos en el rango")).toContainText("7", { timeout: INSTANT });
  await settle(page);
  expect(state.counts["dashboard"]).toBe(2);
});

test("CACHÉ LEAD SUITE: el botón Actualizar fuerza un pedido nuevo y deja lo anterior visible mientras llega", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  const dashboards = state.counts["dashboard"];

  await page.getByRole("button", { name: "Actualizar" }).click();
  // Mientras llega la respuesta nueva, lo viejo sigue a la vista (sin spinner a pantalla completa).
  await expect(kpi(page, "Leads contactados")).toContainText("100");
  await expect.poll(() => state.counts["dashboard"]).toBe(dashboards + 1);
  await expect.poll(() => state.counts["leads"]).toBe(2);
});

test("CACHÉ LEAD SUITE: cambiar de negocio no muestra datos del anterior y al volver se ve lo cacheado revalidando", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);

  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  const switchTo = async (from: string, to: string) => {
    await nav.getByRole("button", { name: `Espacio de Trabajo: ${from}`, exact: true }).click();
    await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: to }).click();
  };

  await switchTo("Alfa", "Beta");
  // Beta no tiene caché: ni rastro de Alfa mientras carga.
  await expect(kpi(page, "Leads contactados")).toHaveCount(0);
  await expect(kpi(page, "Leads contactados")).toContainText(String(contacted("u1", B)));
  expect(state.dashboardBy[B]).toBe(1);

  const alfaBefore = state.dashboardBy[A];
  await switchTo("Beta", "Alfa");
  // Alfa estaba cacheado: aparece antes de que responda la red y se revalida (el cambio de negocio dejó todo viejo).
  await expect(kpi(page, "Leads contactados")).toContainText(String(contacted("u1", A)), { timeout: INSTANT });
  await expect.poll(() => state.dashboardBy[A]).toBe(alfaBefore + 1);
});

test("CACHÉ LEAD SUITE: archivar un lead deja viejo lo cacheado y se revalida al volver a Contactados", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  await tab(page, "Mis leads").click();
  const dashboards = state.counts["dashboard"];
  const leadsBefore = state.counts["leads"];

  await page.getByRole("button", { name: "Archivar Lead de Alfa" }).click();
  await expect(page.getByText("Lead de Alfa")).toHaveCount(0);
  await expect.poll(() => state.counts["leads"]).toBe(leadsBefore + 1);
  await expect.poll(() => state.counts["dashboard"]).toBe(dashboards + 1);
});

test("CACHÉ LEAD SUITE: recargar muestra lo cacheado de la misma cuenta al instante y lo revalida", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  const dashboards = state.counts["dashboard"];
  state.dashboardExtra = 4000;

  await page.reload();
  // sessionStorage: aparece apenas la sesión confirma el dueño, mucho antes de que responda el dashboard (LATENCY + 4 s).
  await expect(kpi(page, "Leads contactados")).toContainText("100", { timeout: 3000 });
  await expect.poll(() => state.counts["dashboard"]).toBe(dashboards + 1);
});

test("CACHÉ LEAD SUITE: otro usuario en el mismo navegador nunca ve lo cacheado de la cuenta anterior", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("leadta:swr:u1|")).length)).toBeGreaterThan(0);

  state.user = userOf("u2");
  state.dashboardExtra = 6000;
  await page.reload();
  // Con la sesión de u2 confirmada y el dashboard aún en vuelo: nada de u1 (100), solo carga.
  await expect.poll(async () => (await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("leadta:swr:u1|")).length)), { timeout: 5000 }).toBe(0);
  await expect(kpi(page, "Leads contactados")).toHaveCount(0);
  await expect(kpi(page, "Leads contactados")).toContainText(String(contacted("u2", A)), { timeout: 12_000 });
  await tab(page, "Mis leads").click();
  await expect(page.getByText("Lead de Alfa")).toBeVisible();
});

test("CACHÉ LEAD SUITE: cerrar sesión borra todo lo cacheado", async ({ page }) => {
  const state = await mockApi(page);
  await openAndPrefetch(page, state);
  // Datos cacheados = claves "leadta:swr:<usuario>|<negocio>|..."; "leadta:swr:owner" solo guarda el id del dueño.
  const swrKeys = () => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("leadta:swr:") && key.includes("|")));
  expect((await swrKeys()).length).toBeGreaterThan(1);

  await page.locator(".side-nav-account-trigger").click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await swrKeys()).toEqual([]);
});

test.describe("sin sesión", () => {
  for (const path of ["/api/lead-suite/dashboard", "/api/lead-suite/leads", "/api/lead-suite/insights", "/api/lead-suite/report"]) {
    test(`CACHÉ LEAD SUITE: GET ${path} sin sesión responde 401 (nada que cachear)`, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(401);
    });
  }
});
