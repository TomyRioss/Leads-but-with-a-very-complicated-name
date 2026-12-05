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
    await expect(byType.locator("[data-chart-kind=bar] .recharts-bar-rectangle").first()).toBeVisible();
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

const LONG_EMAIL = "vendedora.con.un.email.extremadamente.largo.para.probar.truncado@dominio-de-prueba-muy-largo.example.com";
const longRanking = (value: number) => [{ position: 1, userId: "u-long", name: LONG_EMAIL, value }, { position: 2, userId: "u-ana", name: "Ana Pérez", value: 1234567 }];

for (const width of [1440, 1000, 390]) {
  test.describe(`ranking y filtros a ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`MÉTRICAS DEL EQUIPO: email largo se trunca sin desborde y los filtros quedan alineados (${width}px)`, async ({ page }) => {
      await mockApi(page, { payload: { ...metrics, rankings: { leads: longRanking(30), activity: longRanking(55), answered: longRanking(9), progress: [] } } });
      await page.goto("/teams");
      await page.getByRole("tab", { name: "Métricas" }).click();
      const panel = page.getByTestId("team-metrics");
      await expect(panel).toBeVisible();
      const ranking = page.getByRole("region", { name: /Ranking de vendedores/ });
      await expect(ranking.getByRole("listitem").first()).toContainText("vendedora.con.un.email");
      // Cada fila queda dentro de su columna y el nombre se trunca con el email completo en title.
      const overflow = await ranking.evaluate((section) => {
        const bad: string[] = [];
        for (const block of section.querySelectorAll<HTMLElement>("[data-ranking]")) {
          const box = block.getBoundingClientRect();
          for (const item of block.querySelectorAll<HTMLElement>("li")) {
            const rect = item.getBoundingClientRect();
            if (rect.right > box.right + 0.5 || rect.left < box.left - 0.5) bad.push("fila fuera de columna");
            for (const child of Array.from(item.children) as HTMLElement[]) if (child.getBoundingClientRect().right > rect.right + 0.5) bad.push(`hijo desbordado: ${child.textContent}`);
          }
        }
        const blocks = Array.from(section.querySelectorAll<HTMLElement>("[data-ranking]")).map((el) => el.getBoundingClientRect());
        for (let i = 0; i < blocks.length; i += 1) for (let j = i + 1; j < blocks.length; j += 1) {
          const a = blocks[i], b = blocks[j];
          if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) bad.push("columnas solapadas");
        }
        return bad;
      });
      expect(overflow).toEqual([]);
      await expect(ranking.getByRole("listitem").first().locator("span[title]")).toHaveAttribute("title", LONG_EMAIL);
      const columns = await ranking.evaluate((section) => new Set(Array.from(section.querySelectorAll<HTMLElement>("[data-ranking]")).map((el) => Math.round(el.getBoundingClientRect().left))).size);
      expect(columns).toBe(width === 1440 ? 4 : width === 1000 ? 2 : 1);
      await expect(ranking.locator('[data-ranking="progress"]').getByText("Sin datos todavía")).toBeVisible();

      // Filtros: controles de igual alto, alineados en la base y con el segmento activo en lima.
      const group = page.getByRole("radiogroup", { name: "Período" });
      const select = page.getByLabel("Vendedor", { exact: true });
      const g = (await group.boundingBox())!, s = (await select.boundingBox())!;
      expect(Math.abs(g.height - s.height)).toBeLessThanOrEqual(1);
      if (width >= 640) expect(Math.abs(g.y + g.height - (s.y + s.height))).toBeLessThanOrEqual(1);
      else { expect(s.y).toBeGreaterThan(g.y + g.height); expect(Math.abs(g.width - s.width)).toBeLessThanOrEqual(1); }
      await expect(group.getByRole("radio", { name: "Últimos 30 días" })).toHaveCSS("background-color", "rgb(201, 233, 79)");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT.replace(/teams$/, "teams-ranking")}-${width}.png`, fullPage: true });
    });
  });
}

// Actividad por tipo: una serie por miembro (barras agrupadas, apiladas y líneas), respeta el filtro de vendedor.
async function openTypeChart(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/teams");
  await page.getByRole("tab", { name: "Métricas" }).click();
  await expect(page.getByTestId("team-metrics")).toBeVisible();
  return page.getByRole("region", { name: "Actividad por tipo" });
}
const legendNames = (chart: ReturnType<Page["locator"]>) => chart.locator(".recharts-legend-item-text").allTextContents();

for (const width of [1440, 1000]) {
  test(`MÉTRICAS DEL EQUIPO: actividad por tipo compara miembros en barras, apiladas y líneas (${width}px)`, async ({ page }) => {
    await mockApi(page);
    const chart = await openTypeChart(page, width);
    await expect(chart.getByRole("radio")).toHaveText(["Barras", "Apiladas", "Líneas"]);

    // Barras agrupadas: 3 series (una por miembro) con leyenda y color propio.
    await expect(chart.locator("[data-chart-kind=bar] .recharts-bar")).toHaveCount(3);
    expect((await legendNames(chart)).sort()).toEqual(["Ana Pérez", "Dueña", "Leo Gómez"]);
    const swatches = await chart.locator(".recharts-legend-item svg").evaluateAll((nodes) => nodes.map((n) => (n.querySelector("path, rect") as SVGElement).getAttribute("fill")));
    expect(new Set(swatches).size).toBe(3);
    // Tooltip: miembro, tipo y cantidad (WhatsApp de Ana = 20, la barra más alta).
    const rects = chart.locator(".recharts-bar-rectangle path");
    const heights = await rects.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
    await rects.nth(heights.indexOf(Math.max(...heights))).hover({ force: true });
    await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("Ana Pérez");
    await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("WhatsApp");
    await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("20");

    // Etiquetas del eje X rotadas y sin solaparse.
    const boxes = await chart.locator(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value").evaluateAll((nodes) => nodes.map((n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, text: n.textContent }; }));
    expect(boxes.map((b) => b.text)).toEqual(["Búsquedas", "Notas", "Llamadas", "WhatsApp", "Emails", "Programados", "Cambios de etapa"]);
    // Rotadas -35 grados con ancla al final: la separación perpendicular entre rótulos contiguos supera el alto de la fuente (11px).
    for (let i = 1; i < boxes.length; i += 1) expect((boxes[i].r - boxes[i - 1].r) * Math.sin((35 * Math.PI) / 180), `solapan ${boxes[i - 1].text} y ${boxes[i].text}`).toBeGreaterThan(12);

    // Apiladas: mismas 3 series en una pila; el toggle activo va en lima.
    await chart.getByRole("radio", { name: "Apiladas" }).click();
    await expect(chart.locator("[data-chart-kind=stack] .recharts-bar")).toHaveCount(3);
    await expect(chart.getByRole("radio", { name: "Apiladas" })).toHaveCSS("background-color", "rgb(201, 233, 79)");
    await expect(chart.getByRole("radio", { name: "Apiladas" })).toHaveCSS("color", "rgb(32, 35, 32)");

    // Líneas: una serie por miembro.
    await chart.getByRole("radio", { name: "Líneas" }).click();
    await expect(chart.locator("[data-chart-kind=line] .recharts-line")).toHaveCount(3);
    expect((await legendNames(chart)).sort()).toEqual(["Ana Pérez", "Dueña", "Leo Gómez"]);

    // Nada cortado a la derecha: la leyenda y el gráfico quedan dentro de la tarjeta.
    const inside = await chart.evaluate((section) => {
      const box = section.getBoundingClientRect();
      return Array.from(section.querySelectorAll<HTMLElement>(".recharts-legend-wrapper, .recharts-surface")).every((el) => { const r = el.getBoundingClientRect(); return r.right <= box.right + 0.5 && r.left >= box.left - 0.5; });
    });
    expect(inside).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.TEAMS_SHOT) {
      for (const [radio, name] of [["Barras", "bar"], ["Apiladas", "stack"], ["Líneas", "line"]] as const) {
        await chart.getByRole("radio", { name: radio }).click();
        await chart.screenshot({ path: `${process.env.TEAMS_SHOT.replace(/teams$/, "teams-type")}-${name}-${width}.png` });
      }
    }
  });
}

test("MÉTRICAS DEL EQUIPO: actividad por tipo con filtro de vendedor muestra solo a ese miembro con su color", async ({ page }) => {
  const mock = await mockApi(page);
  void mock;
  await page.route((url) => url.pathname === "/api/teams/metrics" && url.searchParams.get("member") === "u-leo", (route) => route.fulfill({ json: { ...metrics, team: leo, members: [leo] } }));
  const chart = await openTypeChart(page, 1440);
  const full = await chart.locator(".recharts-legend-item", { hasText: "Leo Gómez" }).locator("svg").first().evaluate((el) => (el.querySelector("path, rect") as SVGElement).getAttribute("fill"));
  await page.getByLabel("Vendedor", { exact: true }).selectOption("u-leo");
  await expect(chart.locator(".recharts-bar")).toHaveCount(1);
  await expect(chart.locator(".recharts-legend-item")).toHaveCount(0); // una sola serie: sin leyenda, el título la nombra
  expect(await chart.locator(".recharts-bar-rectangle path").first().getAttribute("fill")).toBe(full);
});
