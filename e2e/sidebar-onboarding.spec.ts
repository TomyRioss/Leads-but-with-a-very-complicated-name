import { expect, test, type Page } from "@playwright/test";

// Primeros pasos del sidebar: una fila con el paso que sigue; al tocarla abre un popover con los 3 pasos y el botón del actual.
// Con los 3 hechos no se muestra. Sesión y API simuladas: nada toca PocketBase.
const user = { id: "ob-e2e", email: "onboarding@example.com", name: "OB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
// Negocio creado por /explorar: el servidor siempre lo mapea con onboardingStep "company" (el wizard ya no existe).
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z", onboardingStep: "company" };

test.use({ viewport: { width: 1440, height: 900 } });

type Setup = { businesses?: unknown[]; whatsapp?: string; whatsappDelayMs?: number; whatsappFails?: boolean; gmail?: boolean; contacted?: unknown[]; memberships?: unknown[]; role?: string };

async function mockApi(page: Page, { businesses = [business], whatsapp = "disconnected", whatsappDelayMs = 0, whatsappFails = false, gmail = false, contacted = [], memberships = [], role = user.role }: Setup = {}) {
  const hits = { whatsapp: 0, google: 0, leads: 0 };
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: { ...user, role }, memberships } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses, activeId: businesses.length ? "b1" : "", hasPaidPlan: true } }));
  await page.route("**/api/integrations/whatsapp/status", async (route) => {
    hits.whatsapp += 1;
    if (whatsappDelayMs) await new Promise((resolve) => setTimeout(resolve, whatsappDelayMs));
    if (whatsappFails) return route.fulfill({ status: 503, json: { error: "status_failed" } }).catch(() => {});
    return route.fulfill({ json: { configured: true, status: whatsapp } }).catch(() => {});
  });
  await page.route("**/api/integrations/google/status", (route) => { hits.google += 1; return route.fulfill({ json: { configured: true, connected: gmail, features: { gmail } } }); });
  await page.route(/\/api\/lead-suite\/leads\?view=contacted/, (route) => { hits.leads += 1; return route.fulfill({ json: { items: contacted } }); });
  return hits;
}

const section = (page: Page) => page.locator("[data-sidebar-onboarding]");
const trigger = (page: Page) => section(page).getByRole("button", { name: /Primeros pasos/ });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Primeros pasos" });

test("PRIMEROS PASOS: cuenta sin negocio muestra una fila con el Paso 1 y el popover lista los 3 pasos con el botón del actual", async ({ page }) => {
  const hits = await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  await expect(trigger(page)).toContainText("Creá tu negocio");
  await expect(section(page).locator("[data-onboarding-count]")).toHaveText("0 de 3");
  // Cerrado: solo la fila, ningún paso en el flujo del sidebar.
  await expect(section(page).locator("a[data-onboarding-step]")).toHaveCount(0);
  await trigger(page).click();
  await expect(trigger(page)).toHaveAttribute("aria-expanded", "true");
  const box = dialog(page);
  await expect(box.getByText("Contanos qué vendés y a quién.")).toBeVisible();
  const cta = box.getByRole("link", { name: "Crear negocio" });
  await expect(cta).toHaveAttribute("href", "/negocios?nuevo=1");
  await expect(cta).toHaveAttribute("aria-current", "step");
  await expect(cta).toHaveCSS("background-color", "rgb(201, 233, 79)");
  // El foco va al botón de la acción.
  await expect(cta).toBeFocused();
  const steps = box.locator("a[data-onboarding-step]");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(1)).toContainText("Conectá un canal");
  await expect(steps.nth(1)).toHaveAttribute("href", "/integraciones");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "todo");
  await expect(steps.nth(2)).toContainText("Contactá tus leads");
  await expect(steps.nth(2)).toHaveAttribute("href", "/leadtita");
  // Sin negocio no hay nada que revisar: ni canal ni leads se piden.
  expect(hits.leads + hits.whatsapp + hits.google).toBe(0);
});

test("PRIMEROS PASOS: negocio existente (onboardingStep company) + WhatsApp conectado → Paso 1 y 2 hechos, sigue Contactá tus leads", async ({ page }) => {
  await mockApi(page, { whatsapp: "connected" });
  await page.goto("/lead-suite");
  await expect(section(page).locator("[data-onboarding-count]")).toHaveText("2 de 3");
  await expect(trigger(page)).toContainText("Contactá tus leads");
  await expect(section(page)).not.toContainText("Terminar negocio");
  await trigger(page).click();
  const steps = dialog(page).locator("a[data-onboarding-step]");
  await expect(steps.nth(0)).toHaveAttribute("data-state", "done");
  await expect(steps.nth(0)).toHaveAttribute("href", "/negocios");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "done");
  await expect(steps.nth(2)).toHaveAttribute("data-state", "current");
  await expect(steps.nth(2)).toHaveText("Ir a Leadtita");
  // El círculo de un paso completo es verde (--lime #c9e94f).
  await expect(steps.nth(0).locator("span").first()).toHaveCSS("background-color", "rgb(201, 233, 79)");
});

test("PRIMEROS PASOS: Gmail conectado alcanza para el Paso 2 aunque el status de WhatsApp tarde", async ({ page }) => {
  await mockApi(page, { gmail: true, whatsapp: "disconnected", whatsappDelayMs: 8000 });
  await page.goto("/lead-suite");
  // No espera a WhatsApp: con Gmail ya está el canal.
  await expect(section(page).locator("[data-onboarding-count]")).toHaveText("2 de 3", { timeout: 6000 });
  await expect(trigger(page)).toContainText("Contactá tus leads");
});

test("PRIMEROS PASOS: con los 3 pasos hechos no se muestra y no se vuelve a pedir nada", async ({ page }) => {
  const hits = await mockApi(page, { whatsapp: "connected", gmail: true, contacted: [{ id: "l1" }] });
  await page.goto("/lead-suite");
  await expect(page.getByRole("link", { name: "Leadtita", exact: true }).first()).toBeVisible();
  await expect.poll(() => hits.leads).toBeGreaterThan(0);
  await expect(section(page)).toHaveCount(0);
  const before = { ...hits };
  await page.reload();
  await expect(page.getByRole("link", { name: "Leadtita", exact: true }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(section(page)).toHaveCount(0);
  expect(hits.whatsapp).toBe(before.whatsapp);
  expect(hits.leads).toBe(before.leads);
});

test("PRIMEROS PASOS: si el status del canal falla no muestra pasos falsos como pendientes", async ({ page }) => {
  const hits = await mockApi(page, { whatsappFails: true, gmail: false, contacted: [{ id: "l1" }] });
  await page.goto("/lead-suite");
  await expect.poll(() => hits.whatsapp).toBeGreaterThan(0);
  await expect(page.getByRole("link", { name: "Leadtita", exact: true }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(section(page)).toHaveCount(0);
  // Sin canal confirmado no se piden los contactados.
  expect(hits.leads).toBe(0);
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

test("PRIMEROS PASOS: se opera con teclado; Escape cierra y devuelve el foco a la fila", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/lead-suite");
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("link", { name: "Crear negocio" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
});

for (const [width, height] of [[1440, 800], [1440, 700], [390, 800], [390, 700]] as const) {
  test(`PRIMEROS PASOS: una fila compacta que no genera scroll en el sidebar a ${width}x${height} (dueño con Panel owner)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mockApi(page, { role: "owner" });
    await page.goto("/lead-suite");
    if (width < 901) await page.getByRole("button", { name: "Abrir menú" }).click();
    await expect(trigger(page)).toContainText("Conectá un canal");
    const row = await section(page).boundingBox();
    expect(Math.round(row!.height)).toBeLessThanOrEqual(44);
    const overflow = () => page.locator(".side-nav-panel").evaluate((panel) => panel.scrollHeight - panel.clientHeight);
    expect(await overflow()).toBe(0);
    // El popover flota (capa superior): abrirlo no agrega alto al sidebar y entra en la pantalla.
    await trigger(page).click();
    const popover = await dialog(page).boundingBox();
    expect(popover!.y + popover!.height).toBeLessThanOrEqual(height);
    expect(await overflow()).toBe(0);
  });
}
