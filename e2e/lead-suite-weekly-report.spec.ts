import { expect, test, type Page } from "@playwright/test";

// Tab "Reporte semanal" de /lead-suite con la API simulada (page.route): nada llega al servidor real (datos de producción).
// El endpoint real se prueba solo por su bloqueo sin sesión.
const user = { id: "ls-weekly-e2e", email: "weekly@example.com", name: "LS", credits: 0, role: "user", access: "ok", trialEndsAt: "" };
const HOUR_MS = 3_600_000;
const RANKS = ["Terribles", "Malos", "Regulares", "Buenos", "Muy buenos", "Increíbles", "Magistrales"];

const report = (rank: number | null) => ({
  weekStart: "2026-11-23",
  summary: "Esta semana registraste 62 contactos a 40 leads.",
  suggestions: ["Haz seguimiento a 5 leads.", "WhatsApp fue tu mejor canal.", "Contacta entre las 10 y las 12."],
  sentAt: "2026-11-30T12:01:00.000Z",
  stats: { contacts: 62, leads: 40, replies: 9, meetings: 1, replyRate: 0.27, pendingFollowUps: 5 },
  rank,
});

type Payload = { report: ReturnType<typeof report> | null; distribution: { counts: number[]; total: number; sameRank: number | null } | null; prediction: { weekStart: string; rank: number | null; current: object; projected: object }; nextReportAt: string };
const payload = (over: Partial<Payload> = {}): Payload => ({
  report: report(4),
  distribution: { counts: [3, 8, 21, 40, 24, 9, 2], total: 107, sameRank: 23 },
  prediction: { weekStart: "2026-11-30", rank: 3, current: { contacts: 20, replies: 3, meetings: 0 }, projected: { contacts: 45, replies: 7, meetings: 0 } },
  nextReportAt: new Date(Date.now() + (3 * 24 + 5) * HOUR_MS + 30 * 60_000).toISOString(),
  ...over,
});

async function mock(page: Page, body: Payload, counter?: { calls: number }) {
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  // Catch-all primero: las rutas registradas después tienen prioridad.
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/report**", (route) => { if (counter) counter.calls += 1; return route.fulfill({ json: body }); });
}

test("REPORTE SEMANAL API: sin sesión responde 401", async ({ request }) => {
  expect((await request.get("/api/lead-suite/report")).status()).toBe(401);
});

test("REPORTE SEMANAL: último reporte con rango, distribución y mismo rango", async ({ page }) => {
  await mock(page, payload());
  await page.goto("/lead-suite?tab=report");
  const last = page.getByTestId("ls-weekly-last-report");
  await expect(last).toBeVisible();
  await expect(last.getByTestId("ls-weekly-rank")).toHaveText("Muy buenos");
  await expect(last).toContainText("Esta semana registraste 62 contactos a 40 leads.");
  await expect(last).toContainText("Haz seguimiento a 5 leads.");
  await expect(last).toContainText("62");

  const community = page.getByTestId("ls-weekly-community");
  await expect(page.getByTestId("ls-weekly-same-rank")).toHaveText("Tú y 23 personas más obtuvieron Muy buenos.");
  const rows = community.getByRole("listitem");
  await expect(rows).toHaveCount(7);
  for (const [index, name] of RANKS.entries()) await expect(rows.nth(index)).toContainText(name);
  await expect(rows.nth(4)).toHaveAttribute("data-mine", "true");
  await expect(rows.nth(4)).toContainText("24");
  await expect(rows.nth(2)).toContainText("21");
});

test("REPORTE SEMANAL: cuenta regresiva local sin volver a pedir datos", async ({ page }) => {
  const counter = { calls: 0 };
  await page.clock.install({ time: new Date() });
  await mock(page, payload(), counter);
  await page.goto("/lead-suite?tab=report");
  const countdown = page.getByTestId("ls-weekly-countdown");
  await expect(countdown).toContainText("Próximo reporte en 3 d 5 h");
  await page.clock.fastForward(2 * HOUR_MS);
  await expect(countdown).toContainText("Próximo reporte en 3 d 3 h");
  expect(counter.calls).toBe(1);
});

test("REPORTE SEMANAL: resultados posibles con la escala completa y el rango predicho resaltado", async ({ page }) => {
  await mock(page, payload());
  await page.goto("/lead-suite?tab=report");
  const prediction = page.getByTestId("ls-weekly-prediction");
  const scale = prediction.getByRole("list", { name: "Escala de rangos, de peor a mejor" });
  const items = scale.getByRole("listitem");
  await expect(items).toHaveCount(7);
  for (const [index, name] of RANKS.entries()) await expect(items.nth(index)).toContainText(name);
  await expect(items.nth(3)).toHaveAttribute("aria-current", "true");
  await expect(scale.locator("[aria-current='true']")).toHaveCount(1);
  await expect(prediction).toContainText("A este ritmo, tu semana sería Buenos.");
  await expect(prediction).toContainText("Proyección a 7 días: 45 contactos y 7 respuestas.");
});

test("REPORTE SEMANAL: usuaria única en su rango y sin datos de la comunidad", async ({ page }) => {
  await mock(page, payload({ distribution: { counts: [0, 0, 0, 0, 1, 0, 0], total: 1, sameRank: 0 } }));
  await page.goto("/lead-suite?tab=report");
  await expect(page.getByTestId("ls-weekly-same-rank")).toHaveText("Eres la única persona que obtuvo Muy buenos esa semana.");
});

test("REPORTE SEMANAL: reporte sin distribución guardada muestra el aviso", async ({ page }) => {
  await mock(page, payload({ distribution: null }));
  await page.goto("/lead-suite?tab=report");
  await expect(page.getByTestId("ls-weekly-community")).toContainText("Todavía no hay datos de la comunidad para esa semana.");
  await expect(page.getByTestId("ls-weekly-same-rank")).toHaveCount(0);
});

test("REPORTE SEMANAL: semana sin actividad no se rankea", async ({ page }) => {
  await mock(page, payload({ report: report(null), distribution: { counts: [1, 2, 3, 4, 5, 6, 7], total: 28, sameRank: null } }));
  await page.goto("/lead-suite?tab=report");
  await expect(page.getByTestId("ls-weekly-last-report")).toContainText("Semana sin actividad: no entra en el ranking.");
  await expect(page.getByTestId("ls-weekly-rank")).toHaveCount(0);
  await expect(page.getByTestId("ls-weekly-same-rank")).toHaveCount(0);
});

test("REPORTE SEMANAL: sin reporte previo mantiene el estado vacío con cuenta regresiva y predicción", async ({ page }) => {
  await mock(page, payload({ report: null, distribution: null, prediction: { weekStart: "2026-11-30", rank: null, current: { contacts: 0, replies: 0, meetings: 0 }, projected: { contacts: 0, replies: 0, meetings: 0 } } }));
  await page.goto("/lead-suite?tab=report");
  const empty = page.getByTestId("ls-weekly-empty");
  await expect(empty).toContainText("Tu primer reporte llega el lunes");
  await expect(page.getByTestId("ls-weekly-countdown")).toContainText("Próximo reporte en 3 d 5 h");
  const prediction = page.getByTestId("ls-weekly-prediction");
  await expect(prediction).toContainText("Todavía no registraste actividad esta semana");
  await expect(prediction.locator("[aria-current='true']")).toHaveCount(0);
  await expect(prediction.getByRole("listitem")).toHaveCount(7);
  await expect(page.getByTestId("ls-weekly-community")).toHaveCount(0);
});

test("REPORTE SEMANAL: error del servidor ofrece reintentar", async ({ page }) => {
  await mock(page, payload());
  await page.route("**/api/lead-suite/report**", (route) => route.fulfill({ status: 502, json: { error: "No se pudo cargar." } }));
  await page.goto("/lead-suite?tab=report");
  await expect(page.locator("#ls-panel-report .ls-state-error")).toContainText("No se pudo cargar.");
  await expect(page.locator("#ls-panel-report").getByRole("button", { name: "Reintentar" })).toBeVisible();
});
