import { expect, test, type Page, type Route } from "@playwright/test";

// Métricas de Equipos: la API privada da 401 sin sesión (contra el servidor real, sin datos) y la pestaña carga y grafica con /api/* simulado en el navegador.

test("MÉTRICAS DEL EQUIPO: la API de métricas da 401 sin sesión", async ({ request }) => {
  expect((await request.get("/api/teams/metrics")).status()).toBe(401);
  expect((await request.get("/api/teams/metrics?days=7&member=abc123")).status()).toBe(401);
});

const user = { id: "own-1", email: "owner@example.com", name: "Dueña", credits: 900, role: "user", kind: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const members = [
  { id: "m0", userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", monthlyCap: 0, spentThisMonth: 0, active: true },
  { id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", monthlyCap: 0, spentThisMonth: 0, active: true },
  { id: "m2", userId: "u-leo", name: "Leo Gómez", email: "leo@example.com", role: "admin", monthlyCap: 0, spentThisMonth: 0, active: true },
];

const totals = (patch: Record<string, unknown>) => ({
  leads: 0, batches: 0, activity: 0, searches: 0, notes: 0, calls: 0, whatsapp: 0, emails: 0, scheduled: 0, statusChanges: 0, answered: 0, progress: 0,
  stageEntries: { contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  statuses: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  funnel: [{ stage: "assigned", count: 0, rate: null }, { stage: "contacted", count: 0, rate: null }, { stage: "replied", count: 0, rate: null }, { stage: "meeting", count: 0, rate: null }, { stage: "won", count: 0, rate: null }],
  firstContactHours: null, replyHours: null, ...patch,
});
const funnel = [{ stage: "assigned", count: 40, rate: null }, { stage: "contacted", count: 30, rate: 75 }, { stage: "replied", count: 12, rate: 40 }, { stage: "meeting", count: 5, rate: 41.7 }, { stage: "won", count: 2, rate: 40 }];
const ana = { userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", ...totals({ leads: 30, batches: 2, activity: 55, notes: 4, calls: 3, whatsapp: 20, emails: 5, statusChanges: 18, answered: 9, progress: 22, firstContactHours: 6.5, replyHours: 30, funnel }) };
const leo = { userId: "u-leo", name: "Leo Gómez", email: "leo@example.com", role: "admin", ...totals({ leads: 10, batches: 1, activity: 20, whatsapp: 6, statusChanges: 5, answered: 3, progress: 7, firstContactHours: 0.5, replyHours: 50 }) };
const metrics = {
  range: 30, from: "2026-11-04T15:00:00.000Z", to: "2026-12-04T15:00:00.000Z", generatedAt: "2026-12-04T15:00:00.000Z", truncated: false, unavailable: [],
  team: totals({ leads: 40, batches: 3, activity: 75, searches: 3, notes: 4, calls: 3, whatsapp: 26, emails: 5, statusChanges: 23, answered: 12, progress: 29, firstContactHours: 5, replyHours: 36, funnel }),
  members: [ana, leo, { userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", ...totals({}) }],
  series: [{ day: "2026-12-01", leads: 10, activity: 20, answered: 3, progress: 8, messages: 9 }, { day: "2026-12-02", leads: 0, activity: 30, answered: 5, progress: 10, messages: 12 }, { day: "2026-12-03", leads: 30, activity: 25, answered: 4, progress: 11, messages: 10 }],
  rankings: {
    leads: [{ position: 1, userId: "u-ana", name: "Ana Pérez", value: 30 }, { position: 2, userId: "u-leo", name: "Leo Gómez", value: 10 }],
    activity: [{ position: 1, userId: "u-ana", name: "Ana Pérez", value: 55 }, { position: 2, userId: "u-leo", name: "Leo Gómez", value: 20 }],
    answered: [{ position: 1, userId: "u-ana", name: "Ana Pérez", value: 9 }, { position: 2, userId: "u-leo", name: "Leo Gómez", value: 3 }],
    progress: [],
  },
};

async function mockApi(page: Page, options: { metricsStatus?: number; payload?: unknown } = {}) {
  const calls: { path: string; search: string }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    calls.push({ path: url.pathname, search: url.search });
    const { pathname } = url;
    if (pathname === "/api/auth/me") return json(route, { user, memberships: [] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: "b1" });
    if (pathname === "/api/teams") return json(route, { business: { id: "b1", name: "Loruppa" }, role: "owner", members, invites: [] });
    if (pathname === "/api/teams/metrics") return options.metricsStatus ? json(route, { error: "forbidden" }, options.metricsStatus) : json(route, options.payload ?? metrics);
    return json(route, {});
  });
  return calls;
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("MÉTRICAS DEL EQUIPO: KPIs, ranking, gráficos con selector de tipo y detalle por vendedor", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Métricas" }).click();
    const panel = page.getByTestId("team-metrics");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Leads asignados").first()).toBeVisible();
    await expect(panel.getByText("Tiempo al primer contacto")).toBeVisible();
    await expect(panel.locator("p", { hasText: /^5 h$/ })).toBeVisible();
    await expect(panel.locator("p", { hasText: /^36 h$/ })).toBeVisible();

    // Ranking: posición, nombre y valor por categoría (top 5); la categoría sin datos lo dice.
    const leadsRanking = panel.locator('[data-ranking="leads"]');
    await expect(leadsRanking.getByRole("listitem").first()).toContainText("Ana Pérez");
    await expect(leadsRanking.getByRole("listitem").first()).toContainText("30");
    await expect(leadsRanking.getByLabel("Puesto 2")).toHaveText("2");
    await expect(panel.locator('[data-ranking="progress"]').getByText("Sin datos todavía")).toBeVisible();

    // Gráficos: cada uno cambia entre barras, torta y líneas.
    const byMember = page.getByRole("region", { name: "Comparativa por vendedor" });
    await expect(byMember.locator("[data-chart-kind=bar] .recharts-bar")).toBeVisible();
    await byMember.getByRole("radio", { name: "Torta" }).click();
    await expect(byMember.locator("[data-chart-kind=pie] .recharts-pie")).toBeVisible();
    await byMember.getByRole("radio", { name: "Líneas" }).click();
    await expect(byMember.locator("[data-chart-kind=line] .recharts-line")).toBeVisible();
    const byDay = page.getByRole("region", { name: "Evolución por día" });
    await expect(byDay.locator("[data-chart-kind=line] .recharts-line").first()).toBeVisible();
    await byDay.getByRole("radio", { name: "Barras" }).click();
    await expect(byDay.locator("[data-chart-kind=bar] .recharts-bar").first()).toBeVisible();
    const byType = page.getByRole("region", { name: "Actividad por tipo" });
    await expect(byType.locator("[data-chart-kind=pie] .recharts-pie")).toBeVisible();
    await expect(page.getByRole("region", { name: "Embudo del flujo CRM" })).toContainText("Contactados 75%");

    // Selector de métrica del comparativo.
    await byMember.getByLabel("Métrica").selectOption("answered");
    await expect(byMember.getByRole("radio", { name: "Líneas" })).toBeChecked();

    // Detalle: una fila por vendedor y el total del equipo.
    const table = page.getByRole("table", { name: "Métricas por vendedor" });
    await expect(table.getByRole("row", { name: /Ana Pérez/ })).toContainText("55");
    await expect(table.getByRole("row", { name: /Leo Gómez/ })).toContainText("30 min");
    await expect(table.getByRole("row", { name: /Equipo/ })).toContainText("75");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(calls.filter((c) => c.path === "/api/teams/metrics").at(0)?.search).toBe("?days=30");
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT.replace(/teams$/, "teams-metrics")}-desktop.png`, fullPage: true });
  });

  test("MÉTRICAS DEL EQUIPO: filtros de período y vendedor viajan a la API y ocultan el ranking", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Métricas" }).click();
    await expect(page.getByTestId("team-metrics")).toBeVisible();
    await page.getByRole("radio", { name: "Últimos 7 días" }).click();
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/metrics").at(-1)?.search).toBe("?days=7");
    await page.getByLabel("Vendedor", { exact: true }).selectOption("u-ana");
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/metrics").at(-1)?.search).toBe("?days=7&member=u-ana");
    await expect(page.getByText("Quitá el filtro de vendedor para ver el ranking del equipo.")).toBeVisible();
    await page.getByRole("radio", { name: "Últimos 90 días" }).click();
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/metrics").at(-1)?.search).toBe("?days=90&member=u-ana");
  });

  test("MÉTRICAS DEL EQUIPO: sin datos muestra el estado vacío", async ({ page }) => {
    await mockApi(page, { payload: { ...metrics, team: totals({}), members: [], series: [], rankings: { leads: [], activity: [], answered: [], progress: [] } } });
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Métricas" }).click();
    await expect(page.getByText("Sin datos en este período")).toBeVisible();
    await expect(page.getByText("Sin datos para graficar").first()).toBeVisible();
  });

  test("MÉTRICAS DEL EQUIPO: error de carga muestra el aviso", async ({ page }) => {
    await mockApi(page, { metricsStatus: 500 });
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Métricas" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Reintentar" })).toBeVisible();
  });
});

test.describe("móvil", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("MÉTRICAS DEL EQUIPO: sin desborde horizontal en pantalla chica", async ({ page }) => {
    await mockApi(page);
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Métricas" }).click();
    await expect(page.getByTestId("team-metrics")).toBeVisible();
    await expect(page.getByRole("region", { name: "Comparativa por vendedor" }).locator(".recharts-bar").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT.replace(/teams$/, "teams-metrics")}-mobile.png`, fullPage: true });
  });
});
