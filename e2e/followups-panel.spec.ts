import { expect, test, type Page } from "@playwright/test";

// "Seguimiento automático" en Lead Suite, con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-follow-e2e", email: "follow@example.com", name: "LS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const metrics = { range: { from: daysAgo(30), to: daysAgo(0) }, totalContactedLeads: 12, contactsInRange: 18, leadsContactedInRange: 12, byChannel: { whatsapp: 10, email: 6, phone: 2, instagram: 0, linkedin: 0, in_person: 0, other: 0 }, byStatus: { not_contacted: 0, contacted: 7, replied: 3, meeting: 1, won: 1, lost: 0 }, byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0.42, pendingFollowUps: [] };

type Rule = { enabled: boolean; enabledAt: string; steps: number[]; sendHour: number; timezone: string; templateWhatsapp: string; templateGmail: string };
type FollowupState = { available: boolean; hasPlan: boolean; limits: { maxDays: number; maxSteps: number; configurable: boolean }; rule: Rule; templates: { id: string; name: string; channel: "gmail" | "whatsapp" }[] };

const baseRule: Rule = { enabled: false, enabledAt: "", steps: [1, 3, 7], sendHour: 10, timezone: "America/Argentina/Buenos_Aires", templateWhatsapp: "", templateGmail: "" };
const paid = (rule: Partial<Rule> = {}): FollowupState => ({ available: true, hasPlan: true, limits: { maxDays: 7, maxSteps: 5, configurable: true }, rule: { ...baseRule, ...rule }, templates: [{ id: "tplWa00000000001", name: "Seguimiento cálido", channel: "whatsapp" }, { id: "tplGm00000000002", name: "Seguimiento formal", channel: "gmail" }] });
const free = (rule: Partial<Rule> = {}): FollowupState => ({ ...paid({ steps: [1], ...rule }), hasPlan: false, limits: { maxDays: 7, maxSteps: 1, configurable: false } });

/** Simula la API con estado: cada PUT aplica el body parcial y devuelve el estado completo. */
async function mockFollowups(page: Page, initial: FollowupState, put?: (body: Record<string, unknown>) => { status: number; json: unknown } | null) {
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/dashboard**", (route) => route.fulfill({ json: { metrics, recentContacts: [], latestReport: null } }));
  await page.route("**/api/lead-suite/auto-update", (route) => route.fulfill({ json: { enabled: false, available: true } }));
  let state = initial;
  const saves: Record<string, unknown>[] = [];
  await page.route("**/api/lead-suite/followups", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saves.push(body);
      const forced = put?.(body);
      if (forced) return route.fulfill({ status: forced.status, json: forced.json });
      state = { ...state, rule: { ...state.rule, ...body, ...(body.enabled && !state.rule.enabledAt ? { enabledAt: new Date().toISOString() } : {}) } as Rule };
      return route.fulfill({ json: state });
    }
    return route.fulfill({ json: state });
  });
  return saves;
}

test("SEGUIMIENTO AUTOMÁTICO: con plan se activa con la zona del navegador y se eligen los días", async ({ page }, testInfo) => {
  const saves = await mockFollowups(page, paid());
  await page.goto("/lead-suite");
  const panel = page.getByTestId("followups");
  const toggle = page.getByTestId("followups-switch");
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByTestId("followups-config")).toBeHidden();

  const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  await toggle.check({ force: true });
  await expect(toggle).toBeChecked();
  expect(saves[0]).toEqual({ enabled: true, timezone: browserZone });
  await expect(page.getByTestId("followups-config")).toBeVisible();
  await expect(page.getByTestId("followups-timezone")).toContainText(browserZone.replace(/_/g, " "));
  await panel.screenshot({ path: testInfo.outputPath("followups-desktop.png") });

  // Días: 1, 3 y 7 vienen marcados; se suma el 5 y se quita el 3.
  for (const day of [1, 3, 7]) await expect(page.getByTestId(`followups-day-${day}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("followups-day-5").click();
  await expect(page.getByTestId("followups-day-5")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("followups-day-3").click();
  await expect(page.getByTestId("followups-day-3")).toHaveAttribute("aria-pressed", "false");
  expect(saves.slice(1)).toEqual([{ steps: [1, 3, 5, 7] }, { steps: [1, 5, 7] }]);
  // Selección en verde de marca con texto --ink.
  await expect(page.getByTestId("followups-day-5")).toHaveCSS("background-color", "rgb(201, 233, 79)");
  await expect(page.getByTestId("followups-day-5")).toHaveCSS("color", "rgb(32, 35, 32)");
  expect(await page.getByTestId("followups-day-5").evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(40);

  // Tope de 5 y mínimo de 1: los clicks bloqueados no guardan.
  await page.getByTestId("followups-day-2").click();
  await page.getByTestId("followups-day-4").click();
  await expect(page.getByTestId("followups-day-6")).toHaveAttribute("aria-disabled", "true");
  const before = saves.length;
  await page.getByTestId("followups-day-6").click({ force: true });
  expect(saves.length).toBe(before);

  // Hora y plantilla.
  await page.getByTestId("followups-hour").selectOption("15");
  await page.getByTestId("followups-template-whatsapp").selectOption("tplWa00000000001");
  await expect(page.getByTestId("followups-template-gmail").locator("option")).toHaveText(["Automática (la más reciente)", "Seguimiento formal"]);
  expect(saves.slice(-2)).toEqual([{ sendHour: 15 }, { templateWhatsapp: "tplWa00000000001" }]);
  await expect(page.getByTestId("followups-templates-link")).toHaveAttribute("href", "/campanas");
  await expect(panel).not.toContainText(/reseñas|reviews|Google Maps|—/i);
});

test("SEGUIMIENTO AUTOMÁTICO: sin plan los días quedan bloqueados con CTA a planes; hora y plantillas se editan", async ({ page }, testInfo) => {
  const saves = await mockFollowups(page, free({ enabled: true, enabledAt: daysAgo(1) }));
  await page.goto("/lead-suite");
  await expect(page.getByTestId("followups-switch")).toBeChecked();
  await expect(page.getByTestId("followups-free-steps")).toHaveText("1 seguimiento, 1 día después");
  await expect(page.getByTestId("followups-day-1")).toHaveCount(0);
  await expect(page.getByTestId("followups-upgrade")).toHaveText("Con un plan: hasta 5 seguimientos configurables");
  await expect(page.getByTestId("followups-upgrade")).toHaveAttribute("href", "/pricing");
  await page.getByTestId("followups-hour").selectOption("9");
  expect(saves).toEqual([{ sendHour: 9 }]);
  await page.getByTestId("followups").screenshot({ path: testInfo.outputPath("followups-free.png") });
});

test("SEGUIMIENTO AUTOMÁTICO: sin permiso (403) vuelve al estado anterior con mensaje", async ({ page }) => {
  await mockFollowups(page, paid({ enabled: true, enabledAt: daysAgo(1) }), () => ({ status: 403, json: { error: "forbidden" } }));
  await page.goto("/lead-suite");
  const toggle = page.getByTestId("followups-switch");
  await expect(toggle).toBeChecked();
  await toggle.uncheck({ force: true });
  await expect(page.getByTestId("followups").getByRole("alert")).toHaveText("Tu rol no tiene permiso para cambiar el seguimiento automático.");
  await expect(toggle).toBeChecked();
  await page.getByTestId("followups-day-7").click();
  await expect(page.getByTestId("followups-day-7")).toHaveAttribute("aria-pressed", "true");
});

test("SEGUIMIENTO AUTOMÁTICO: sin migración queda deshabilitado", async ({ page }) => {
  await mockFollowups(page, { ...paid(), available: false });
  await page.goto("/lead-suite");
  await expect(page.getByTestId("followups-switch")).toBeDisabled();
  await expect(page.getByTestId("followups").getByText("No disponible por ahora")).toBeVisible();
  await expect(page.getByTestId("followups-config")).toBeHidden();
});

test("SEGUIMIENTO AUTOMÁTICO: móvil 390px sin desborde horizontal", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockFollowups(page, paid({ enabled: true, enabledAt: daysAgo(1) }));
  await page.goto("/lead-suite");
  await expect(page.getByTestId("followups-config")).toBeVisible();
  const box = await page.getByTestId("followups").boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByTestId("followups").screenshot({ path: testInfo.outputPath("followups-mobile.png") });
});

test("SEGUIMIENTO AUTOMÁTICO: el endpoint sin sesión responde 401", async ({ request }) => {
  expect((await request.get("/api/lead-suite/followups")).status()).toBe(401);
  expect((await request.put("/api/lead-suite/followups", { data: { enabled: true } })).status()).toBe(401);
});
