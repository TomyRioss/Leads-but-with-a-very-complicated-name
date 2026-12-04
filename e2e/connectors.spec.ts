import { expect, test } from "@playwright/test";

// /conectores: privada. Sin sesión redirige; con sesión simulada muestra Personales y De negocio. Nada toca PocketBase.
const user = { id: "cn-e2e", email: "cn@example.com", name: "CN", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "biz-cn", name: "Demo", domain: "", summary: "Demo", location: "BA", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z", markets: [], businessTypes: [], channels: [], onboardingStep: "done" };

test.use({ viewport: { width: 1440, height: 900 } });

test("CONECTORES: sin sesión redirige fuera de /conectores", async ({ page }) => {
  await page.goto("/conectores");
  await expect(page).not.toHaveURL(/\/conectores/);
});

test("CONECTORES: menú de cuenta lleva a /conectores con Personales y De negocio", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id } }));
  await page.route("**/api/integrations/custom-mcp", (route) => route.fulfill({ json: { hasActivePlan: true, connections: [], business: { id: business.id, name: business.name, canManage: true, hasActivePlan: true } } }));
  await page.route("**/api/oauth/grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.goto("/negocios");
  await page.getByRole("button", { name: user.email }).click();
  await page.getByRole("menu", { name: user.email }).getByRole("menuitem", { name: "Conectores" }).click();
  await expect(page).toHaveURL(/\/conectores$/);
  await expect(page.getByRole("heading", { name: "Conectores" })).toBeVisible();
  await expect(page.getByTestId("connectors-personal").getByRole("heading", { name: "Personales" })).toBeVisible();
  await expect(page.getByTestId("connectors-business").getByRole("heading", { name: "De negocio" })).toBeVisible();
  await expect(page.getByTestId("connectors-business").getByRole("heading", { name: "Agregar servidor" })).toBeVisible();
  if (process.env.CONN_SHOT) await page.screenshot({ path: process.env.CONN_SHOT, fullPage: true });
});
