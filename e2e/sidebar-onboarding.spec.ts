import { expect, test, type Page } from "@playwright/test";

// Primeros pasos del sidebar (Paso 1, 2, 3 y Después; el paso actual desplegado con botón). Sesión y API simuladas: nada toca PocketBase.
const user = { id: "ob-e2e", email: "onboarding@example.com", name: "OB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

test.use({ viewport: { width: 1440, height: 900 } });

type Setup = { businesses?: unknown[]; whatsapp?: string; contacted?: unknown[]; memberships?: unknown[] };

async function mockApi(page: Page, { businesses = [business], whatsapp = "disconnected", contacted = [], memberships = [] }: Setup = {}) {
  const hits = { whatsapp: 0, leads: 0 };
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user, memberships } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses, activeId: businesses.length ? "b1" : "", hasPaidPlan: true } }));
  await page.route("**/api/integrations/whatsapp/status", (route) => { hits.whatsapp += 1; return route.fulfill({ json: { configured: true, status: whatsapp } }); });
  await page.route("**/api/integrations/google/status", (route) => route.fulfill({ json: { configured: true, features: { gmail: false } } }));
  await page.route(/\/api\/lead-suite\/leads\?view=contacted/, (route) => { hits.leads += 1; return route.fulfill({ json: { items: contacted } }); });
  return hits;
}

const section = (page: Page) => page.locator("[data-sidebar-onboarding]");

test("PRIMEROS PASOS: cuenta sin negocio muestra el Paso 1 desplegado con su botón, Paso 2 y 3 pendientes y Después, con sus links", async ({ page }) => {
  const hits = await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  const box = section(page);
  await expect(box.getByText("Primeros pasos", { exact: true })).toBeVisible();
  await expect(box.locator("[data-onboarding-count]")).toHaveText("0 de 3");
  const steps = box.locator("a[data-onboarding-step]");
  await expect(steps).toHaveCount(4);
  // Paso actual: título con verbo, ayuda corta y botón directo a la acción (verde lime).
  await expect(box.getByText("Creá tu negocio")).toBeVisible();
  await expect(box.getByText("Contanos qué vendés y a quién.")).toBeVisible();
  const cta = box.getByRole("link", { name: "Crear negocio" });
  await expect(cta).toHaveAttribute("href", "/negocios?nuevo=1");
  await expect(cta).toHaveAttribute("data-state", "current");
  await expect(cta).toHaveAttribute("aria-current", "step");
  await expect(cta).toHaveCSS("background-color", "rgb(201, 233, 79)");
  await expect(steps.nth(1)).toContainText("Conectá un canal");
  await expect(steps.nth(1)).toHaveAttribute("href", "/integraciones");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "todo");
  await expect(steps.nth(2)).toContainText("Contactá tus leads");
  await expect(steps.nth(2)).toHaveAttribute("href", "/leadtita");
  await expect(steps.nth(3)).toContainText("Después");
  await expect(steps.nth(3)).toHaveAttribute("href", "/lead-suite");
  // Un solo paso actual; los demás son filas de una línea.
  await expect(box.locator("[aria-current=step]")).toHaveCount(1);
  // Sin negocio no hay nada que revisar: ni canal ni leads se piden.
  expect(hits.leads).toBe(0);
});

test("PRIMEROS PASOS: con negocio sin terminar el botón del Paso 1 dice Terminar negocio y va a /negocios", async ({ page }) => {
  await mockApi(page, { businesses: [{ ...business, onboardingStep: "campaigns" }] });
  await page.goto("/lead-suite");
  const cta = section(page).getByRole("link", { name: "Terminar negocio" });
  await expect(cta).toHaveAttribute("href", "/negocios");
  await expect(cta).toHaveAttribute("aria-current", "step");
});

test("PRIMEROS PASOS: con negocio y WhatsApp conectado tilda Paso 1 y 2 y el Paso 3 queda actual con botón a Leadtita", async ({ page }) => {
  const hits = await mockApi(page, { whatsapp: "connected", contacted: [] });
  await page.goto("/lead-suite");
  const box = section(page);
  await expect(box.locator("[data-onboarding-count]")).toHaveText("2 de 3");
  const steps = box.locator("a[data-onboarding-step]");
  await expect(steps.nth(0)).toHaveAttribute("data-state", "done");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "done");
  await expect(steps.nth(2)).toHaveAttribute("data-state", "current");
  await expect(steps.nth(2)).toHaveText("Ir a Leadtita");
  await expect(steps.nth(2)).toHaveAttribute("href", "/leadtita");
  // El círculo de un paso completo es verde (--lime #c9e94f).
  await expect(steps.nth(0).locator("span").first()).toHaveCSS("background-color", "rgb(201, 233, 79)");
  expect(hits.leads).toBeGreaterThan(0);
});

test("PRIMEROS PASOS: con leads contactados completa los 3 pasos, arranca plegado y el botón lo despliega y recuerda la elección", async ({ page }) => {
  await mockApi(page, { whatsapp: "connected", contacted: [{ id: "l1" }] });
  await page.goto("/lead-suite");
  const box = section(page);
  await expect(box.locator("[data-onboarding-count]")).toHaveText("3 de 3");
  const toggle = box.getByRole("button", { name: /Primeros pasos/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(box.locator("a[data-onboarding-step]")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(box.locator("a[data-onboarding-step][data-state=done]")).toHaveCount(3);
  await page.reload();
  await expect(box.getByRole("button", { name: /Primeros pasos/ })).toHaveAttribute("aria-expanded", "true");
});

test("PRIMEROS PASOS: un vendedor de un negocio ajeno no ve los pasos", async ({ page }) => {
  await mockApi(page, { memberships: [{ businessId: "b1", businessName: "Loruppa", role: "seller" }] });
  await page.goto("/lead-suite");
  await expect(page.getByRole("link", { name: "Leadtita", exact: true }).first()).toBeVisible();
  await expect(section(page)).toHaveCount(0);
});

test("PRIMEROS PASOS: sidebar colapsado a riel no los muestra", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  await expect(section(page)).toBeVisible();
  await page.getByRole("button", { name: "Colapsar menú lateral" }).click();
  await expect(section(page)).toBeHidden();
});

test("PRIMEROS PASOS: pasos no actuales en una línea (máx. 30 px), botón del paso actual de 32 px y la sección entra en el sidebar", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  const rows = section(page).locator("a[data-onboarding-step]:not([data-state=current])");
  await expect(rows).toHaveCount(3);
  for (const height of await rows.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().height)))) {
    expect(height).toBeLessThanOrEqual(30);
  }
  const cta = await section(page).locator("a[data-state=current]").boundingBox();
  expect(Math.round(cta!.height)).toBe(32);
  const box = await section(page).boundingBox();
  expect(box!.height).toBeLessThanOrEqual(270);
});

test("PRIMEROS PASOS: el botón se opera con teclado y pliega la lista", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  const toggle = section(page).getByRole("button", { name: /Primeros pasos/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(section(page).locator("a[data-onboarding-step]")).toHaveCount(0);
  await expect(section(page).locator("[data-onboarding-count]")).toHaveText("0 de 3");
});
