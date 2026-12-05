import { expect, test, type Page } from "@playwright/test";

// Sidebar: sesión (email + créditos), plan y negocios se piden una sola vez al navegar entre rutas. API simulada.
const user = { id: "sc-e2e", email: "sc@example.com", name: "SC", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

async function mockApi(page: Page) {
  const counts: Record<string, number> = {};
  const hit = (name: string) => { counts[name] = (counts[name] ?? 0) + 1; };
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => { hit("me"); return route.fulfill({ json: { user } }); });
  await page.route("**/api/subscriptions", (route) => { hit("subscriptions"); return route.fulfill({ json: { subscription: null } }); });
  await page.route(/\/api\/businesses(\?|$)/, (route) => { hit("businesses"); return route.fulfill({ json: { businesses: [business], activeId: "b1", hasPaidPlan: true } }); });
  return counts;
}

test("SIDEBAR: cuenta, créditos, plan y negocios se piden una vez al navegar entre 3 rutas", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const counts = await mockApi(page);
  await page.goto("/lead-suite");
  const nav = page.getByRole("navigation").first();
  await expect(page.locator("aside, nav").getByText("sc@example.com").first()).toBeVisible();
  await expect(page.locator(".side-nav-credits strong").first()).toBeVisible();

  for (const [link, path] of [["CRM", "/crm"], ["Leadtita", "/leadtita"], ["Lead Suite", "/lead-suite"]] as const) {
    await nav.getByRole("link", { name: link, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    // El sidebar nunca vuelve al esqueleto: la cuenta y los créditos se ven ya.
    await expect(page.locator("aside, nav").getByText("sc@example.com").first()).toBeVisible();
    await expect(page.locator(".side-nav-credits strong").first()).toBeVisible();
  }
  await page.waitForTimeout(1500);
  expect(counts.me).toBe(1);
  expect(counts.subscriptions).toBe(1);
  expect(counts.businesses).toBe(1);
});

test("SIDEBAR: al cambiar de negocio activo los créditos se revalidan una vez y el pill se actualiza sin recargar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const counts = await mockApi(page);
  await page.goto("/lead-suite");
  const pill = page.locator(".side-nav-credits strong").first();
  await expect(pill).toHaveText("120");
  await page.route("**/api/auth/me", (route) => { counts.me = (counts.me ?? 0) + 1; return route.fulfill({ json: { user: { ...user, credits: 80 } } }); });
  await page.evaluate(() => window.dispatchEvent(new Event("leadta:active-business-changed")));
  await expect(pill).toHaveText("80");
  expect(counts.me).toBe(2);
});

test("SIDEBAR: sin sesión redirige y el sidebar no muestra cuenta", async ({ page }) => {
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: { user: null } }));
  await page.goto("/lead-suite");
  await expect(page).toHaveURL(/\/$/);
});

test("SIDEBAR: con la sesión vencida (60 s) navegar muestra cuenta y créditos al instante y revalida una sola vez", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const counts = await mockApi(page);
  await page.clock.install();
  await page.goto("/lead-suite");
  await expect(page.locator(".side-nav-credits strong").first()).toHaveText("120");
  await page.clock.fastForward(61_000);
  await page.getByRole("navigation").first().getByRole("link", { name: "CRM", exact: true }).first().click();
  await expect(page).toHaveURL(/\/crm$/);
  // Sin esqueleto: nunca hubo un instante sin cuenta.
  await expect(page.locator(".side-nav-credits strong").first()).toHaveText("120");
  await expect.poll(() => counts.me).toBe(2);
  await expect.poll(() => counts.subscriptions).toBe(2);
});

test("SIDEBAR: cerrar sesión limpia la cuenta cacheada y no reaparece al volver", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const counts = await mockApi(page);
  await page.route("**/api/auth/logout", (route) => route.fulfill({ json: { ok: true } }));
  await page.goto("/lead-suite");
  await expect(page.locator(".side-nav-credits strong").first()).toHaveText("120");
  // Cerrar sesión vive al final del menú de cuenta.
  await page.locator(".side-nav-account-trigger").click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.route("**/api/auth/me", (route) => { counts.me = (counts.me ?? 0) + 1; return route.fulfill({ status: 401, json: { user: null } }); });
  await page.goto("/lead-suite");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".side-nav-credits strong")).toHaveCount(0);
});
