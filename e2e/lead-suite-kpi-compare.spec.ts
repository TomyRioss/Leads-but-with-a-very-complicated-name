import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// /lead-suite?tab=metrics con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-kpi-e2e", email: "kpi@example.com", name: "LS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const delta = { value: 1, previous: 1 };
const zeros = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));
const week = (extra: object) => ({ contacts: 0, replyRate: null, avgReplyHours: null, overdue: null, bestChannel: null, bestHour: null, ...extra });
const metricsWith = (weekly: object | null) => ({
  range: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" },
  timeZone: "UTC",
  totalContacts: 20,
  kpis: { contacts: delta, replyRate: delta, avgReplyHours: delta, bestChannel: null, bestHour: null, overdue: 6 },
  trendUnit: "day",
  trend: [{ date: "2026-11-30", sent: 4, replies: 1 }],
  funnel: [{ stage: "contacted", count: 20, rateFromPrev: null }],
  channels: [{ channel: "whatsapp", sent: 20, leads: 20, replied: 6, replyRate: 0.3 }],
  heat: { sent: zeros(), replies: zeros() },
  categories: [],
  cities: [],
  overdue: [],
  weekly,
});
const analysis = { source: "fallback", generatedAt: "2026-12-01T12:00:00Z", observations: ["ok"] };

async function openMetrics(page: Page, weekly: object | null, width = 1440) {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 });
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/insights**", (route) => route.fulfill({ json: { metrics: metricsWith(weekly), analysis, refreshesLeft: 1 } }));
  await page.goto("/lead-suite?tab=metrics");
  await expect(page.locator(".lsm-kpis")).toBeVisible();
}

const card = (page: Page, label: string) => page.locator(".lsm-kpi").filter({ hasText: label });

test("LEAD SUITE MÉTRICAS: cada tarjeta compara la semana actual con la anterior y con el promedio de 4 semanas", async ({ page }) => {
  await openMetrics(page, {
    current: week({ contacts: 12, replyRate: 0.4, avgReplyHours: 4, overdue: 6, bestChannel: "email", bestHour: 15 }),
    previous: week({ contacts: 10, replyRate: 0.3, avgReplyHours: 6, overdue: 4, bestChannel: "whatsapp", bestHour: 15 }),
    average: { contacts: 8, replyRate: 0.35, avgReplyHours: 8, overdue: 8 },
    previousWeeksWithData: 4,
  });

  // Tasa de respuesta: sube (bueno), en puntos.
  const rate = card(page, "Tasa de respuesta");
  await expect(rate).toContainText(/Esta semana: 40\s?%/);
  await expect(rate.locator(".lsm-delta.is-good").first()).toContainText("vs sem. anterior: +10 pts");
  await expect(rate.locator(".lsm-delta.is-good").nth(1)).toContainText("vs prom. 4 sem: +5 pts");

  // Tiempo medio: bajar es bueno, el color se invierte (flecha abajo y verde).
  const time = card(page, "Tiempo medio a respuesta");
  await expect(time.locator(".lsm-delta.is-good").first()).toContainText(/vs sem\. anterior: [-−]2 h/);
  await expect(time.locator(".lsm-delta.is-good").nth(1)).toContainText(/vs prom\. 4 sem: [-−]50\s?%/);

  const contacts = card(page, "Contactos registrados");
  await expect(contacts.locator(".lsm-delta.is-good").first()).toContainText("vs sem. anterior: +2");
  await expect(contacts.locator(".lsm-delta.is-good").nth(1)).toContainText(/vs prom\. 4 sem: \+50\s?%/);

  // Mejor canal: cambió respecto a la semana anterior. Mejor horario: igual.
  const channel = card(page, "Mejor canal");
  await expect(channel).toContainText("Esta semana: Email");
  await expect(channel).toContainText("Antes: WhatsApp");
  const hour = card(page, "Mejor horario");
  await expect(hour).toContainText("Esta semana: 15 h");
  await expect(hour).toContainText("Igual que la semana anterior");

  // Sin seguimiento: subir es malo (ceniza oscura) y bajar contra el promedio es bueno.
  const overdue = card(page, "Sin seguimiento hace +3 días");
  await expect(overdue.locator(".lsm-delta.is-bad")).toContainText("vs sem. anterior: +2");
  await expect(overdue.locator(".lsm-delta.is-good")).toContainText(/vs prom\. 4 sem: [-−]25\s?%/);

  if (process.env.KPI_SHOT_DIR) await page.locator(".lsm-kpis").screenshot({ path: `${process.env.KPI_SHOT_DIR}/kpi-compare-1440.png` });
});

test("LEAD SUITE MÉTRICAS: sin semanas previas las tarjetas muestran un estado vacío claro", async ({ page }) => {
  await openMetrics(page, {
    current: week({ contacts: 5, replyRate: 0.4, avgReplyHours: 3, overdue: 2, bestChannel: "email", bestHour: 9 }),
    previous: week({}),
    average: { contacts: null, replyRate: null, avgReplyHours: null, overdue: null },
    previousWeeksWithData: 0,
  });

  const rate = card(page, "Tasa de respuesta");
  // Sin semana anterior ni promedio: un solo badge en vez de dos iguales.
  await expect(rate).toContainText("Sin historial para comparar");
  await expect(rate.locator(".lsm-delta")).toHaveCount(1);
  await expect(card(page, "Mejor canal")).toContainText("Sin dato la semana anterior");
  await expect(card(page, "Mejor horario")).toContainText("Sin dato la semana anterior");
  await expect(card(page, "Sin seguimiento hace +3 días")).toContainText("Sin historial para comparar");

  if (process.env.KPI_SHOT_DIR) await page.locator(".lsm-kpis").screenshot({ path: `${process.env.KPI_SHOT_DIR}/kpi-compare-empty-1440.png` });
});

const fullWeekly = {
  current: week({ contacts: 12, replyRate: 0.4, avgReplyHours: 4, overdue: 6, bestChannel: "email", bestHour: 15 }),
  previous: week({ contacts: 10, replyRate: 0.3, avgReplyHours: 6, overdue: 4, bestChannel: "whatsapp", bestHour: 15 }),
  average: { contacts: 8, replyRate: 0.35, avgReplyHours: 8, overdue: 8 },
  previousWeeksWithData: 4,
};
const emptyWeekly = {
  current: week({ contacts: 5, replyRate: 0.4, avgReplyHours: 3, overdue: 2, bestChannel: "email", bestHour: 9 }),
  previous: week({}),
  average: { contacts: null, replyRate: null, avgReplyHours: null, overdue: null },
  previousWeeksWithData: 0,
};

for (const [name, weekly] of [["completo", fullWeekly], ["vacío", emptyWeekly]] as const) {
  test(`LEAD SUITE MÉTRICAS: en móvil (390 px) los badges ${name} usan texto corto en una sola línea`, async ({ page }) => {
    await openMetrics(page, weekly, 390);
    if (process.env.KPI_SHOT_DIR) await page.locator(".lsm-kpis").screenshot({ path: `${process.env.KPI_SHOT_DIR}/kpi-compare-390-${name === "vacío" ? "empty" : "full"}.png` });
    const pills = page.locator(".lsm-kpis .lsm-delta");
    const count = await pills.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const box = await pills.nth(i).boundingBox();
      expect(box!.height, `badge ${i}: ${await pills.nth(i).innerText()}`).toBeLessThan(26);
    }
    // Texto largo oculto en móvil; los textos completos no aparecen.
    expect(await page.locator(".lsm-kpis").innerText()).not.toMatch(/Sin historial para comparar|Sin promedio de 4 semanas|vs sem\. anterior/);
  });
}
