import { expect, test, type Page } from "@playwright/test";

// /lead-suite?tab=metrics con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-heat-e2e", email: "heat@example.com", name: "LS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const delta = { value: 1, previous: 1 };
const grid = () => Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => (day + hour) % 3 === 0 ? (hour % 5) + 1 : 0));
const metrics = {
  range: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" },
  timeZone: "UTC",
  totalContacts: 20,
  kpis: { contacts: delta, replyRate: { value: 0.3, previous: 0.2 }, avgReplyHours: delta, bestChannel: null, bestHour: null, overdue: 0 },
  trendUnit: "day",
  trend: [{ date: "2026-11-30", sent: 4, replies: 1 }],
  funnel: [{ stage: "contacted", count: 20, rateFromPrev: null }],
  channels: [{ channel: "whatsapp", sent: 20, leads: 20, replied: 6, replyRate: 0.3 }],
  heat: { sent: grid(), replies: grid() },
  categories: [],
  cities: [],
  overdue: [],
};
const analysis = { source: "fallback", generatedAt: "2026-12-01T12:00:00Z", observations: ["ok"] };

async function openMetrics(page: Page, heat: { sent: number[][]; replies: number[][] } = metrics.heat) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/insights**", (route) => route.fulfill({ json: { metrics: { ...metrics, heat }, analysis, refreshesLeft: 1 } }));

  await page.goto("/lead-suite?tab=metrics");
}

test("LEAD SUITE MÉTRICAS: el heatmap conserva el verde de las celdas al pasar el mouse", async ({ page }) => {
  await openMetrics(page);
  const table = page.locator("table.lsm-heat");
  await expect(table).toBeVisible();

  const filled = table.locator("tbody tr").first().locator("td:not([data-empty])");
  const target = filled.first();
  const other = filled.nth(1);
  const empty = table.locator("tbody tr").first().locator("td[data-empty]").first();
  const bg = (locator: typeof target) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);

  const emptyBg = await bg(empty);
  const before = [await bg(target), await bg(other)];
  expect(before[0]).not.toBe(emptyBg);

  await target.hover();
  const after = [await bg(target), await bg(other)];
  expect(after).toEqual(before);
  expect(after[1]).not.toBe(emptyBg);

  if (process.env.HEAT_SHOT_DIR) {
    await table.locator("xpath=ancestor::section[1]").screenshot({ path: `${process.env.HEAT_SHOT_DIR}/heat-hover-1440.png` });
  }
});

test("LEAD SUITE MÉTRICAS: el heatmap arranca en Respuestas y muestra un tooltip con día, franja, cantidad, % semanal y la otra métrica", async ({ page }) => {
  const heat = { sent: grid(), replies: grid() };
  // Lunes 18-19: 1 envío y 3 respuestas; Lunes 19-20: sin respuestas ni envíos; Martes 09-10: 2 respuestas.
  heat.sent[0][18] = 1; heat.replies[0][18] = 3; heat.sent[0][19] = 0; heat.replies[0][19] = 0; heat.replies[1][9] = 2;
  await openMetrics(page, heat);

  await expect(page.getByRole("radio", { name: "Respuestas" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Envíos" })).not.toBeChecked();

  const tip = page.getByTestId("heat-tooltip");
  const cell = (day: number, hour: number) => page.locator(`table.lsm-heat td[data-day="${day}"][data-hour="${hour}"]`);
  await expect(tip).toHaveCount(0);

  await cell(0, 18).hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("lunes · 18:00–19:00");
  await expect(tip).toContainText("3 respuestas");
  await expect(tip).toContainText("% del total de la semana");
  await expect(tip).toContainText("Misma franja: 1 envío");

  // Celda en 0: el tooltip sigue apareciendo.
  await cell(0, 19).hover();
  await expect(tip).toContainText("lunes · 19:00–20:00");
  await expect(tip).toContainText("Sin respuestas");

  // Cambio de vista: ahora cuenta envíos.
  await page.getByText("Envíos", { exact: true }).click();
  await cell(0, 18).hover();
  await expect(tip).toContainText("1 envío");
  await expect(tip).toContainText("Misma franja: 3 respuestas");

  // Foco de teclado: mismo contenido en el tooltip y en el aria-label.
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  await cell(1, 9).focus();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("martes · 09:00–10:00");
  await expect(cell(1, 9)).toHaveAttribute("aria-label", /martes · 09:00–10:00\. .*Misma franja: 2 respuestas/);
  await page.keyboard.press("ArrowRight");
  await expect(tip).toContainText("martes · 10:00–11:00");
  await page.keyboard.press("Tab");
  await expect(tip).toHaveCount(0);

  if (process.env.HEAT_SHOT_DIR) {
    await cell(0, 18).hover();
    await page.locator("table.lsm-heat").locator("xpath=ancestor::section[1]").screenshot({ path: `${process.env.HEAT_SHOT_DIR}/heat-tooltip-1440.png` });
  }
});
