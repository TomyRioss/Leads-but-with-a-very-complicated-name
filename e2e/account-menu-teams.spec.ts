import { expect, test, type Page } from "@playwright/test";

// Menú de la cuenta del sidebar: sin "Integraciones", con "Equipos" > "/teams". Sesión simulada: nada toca PocketBase.
const user = { id: "am-e2e", email: "menu@example.com", name: "AM", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

test.use({ viewport: { width: 1440, height: 800 } });

async function mockSession(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [] } }));
  await page.route(/\/api\/(sales-campaigns|proposals)(\?|$)/, (route) => route.fulfill({ json: { campaigns: [], proposals: [], items: [] } }));
}

test("IR A EQUIPOS: menú de la cuenta sin Integraciones y con Equipos hacia /teams", async ({ page }) => {
  await mockSession(page);
  await page.goto("/negocios");
  await page.getByRole("button", { name: user.email }).click();
  const menu = page.getByRole("menu", { name: user.email });
  await expect(menu.getByRole("menuitem")).toHaveText(["Equipos", "Conectores", "Soporte de ventas", "Cerrar sesión"]);
  await expect(menu.getByRole("menuitem", { name: "Integraciones" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Equipos" })).toHaveAttribute("href", "/teams");
  if (process.env.MENU_SHOT) await page.screenshot({ path: process.env.MENU_SHOT });
});

test("IR A EQUIPOS: en inglés apunta a /en/teams", async ({ page }) => {
  await mockSession(page);
  await page.goto("/en/negocios");
  await page.getByRole("button", { name: user.email }).click();
  const menu = page.getByRole("menu", { name: user.email });
  await expect(menu.getByRole("menuitem", { name: "Teams" })).toHaveAttribute("href", "/en/teams");
  await expect(menu.getByRole("menuitem", { name: "Integrations" })).toHaveCount(0);
});
