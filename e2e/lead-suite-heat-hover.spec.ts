import { expect, test } from "@playwright/test";

// /lead-suite?tab=metrics con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-heat-e2e", email: "heat@example.com", name: "LS", credits: 0, role: "user", access: "ok", trialEndsAt: "" };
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

test("LEAD SUITE MÉTRICAS: el heatmap conserva el verde de las celdas al pasar el mouse", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/insights**", (route) => route.fulfill({ json: { metrics, analysis, refreshesLeft: 1 } }));

  await page.goto("/lead-suite?tab=metrics");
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
