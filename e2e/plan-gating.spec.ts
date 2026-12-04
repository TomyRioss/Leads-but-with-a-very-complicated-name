import { expect, test, type Page } from "@playwright/test";

// Gating por plan: Conectores y "Nuevo negocio" piden Starter sin plan pago. Sesión y API simuladas: nada toca PocketBase.
const user = { id: "gate-e2e", email: "gate@example.com", name: "Gate", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const SHOT = "C:/Users/Pc/AppData/Local/Temp/claude/s/127242135246/scratchpad";
test.use({ viewport: { width: 1440, height: 800 } });

const business = { id: "gatebiz000000001", name: "Uno", domain: "uno.com", summary: "", location: "Argentina", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

async function mock(page: Page, paid: boolean) {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id, businessLimit: paid ? 3 : 1, canCreateBusiness: paid, hasPaidPlan: paid } }));
}

test("sin plan: Conectores deshabilitado con pastilla Starter", async ({ page }) => {
  await mock(page, false);
  await page.goto("/negocios");
  await page.getByRole("button", { name: user.email }).click();
  const item = page.getByRole("menu", { name: user.email }).getByRole("menuitem", { name: /Conectores/ });
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item).not.toHaveAttribute("href", /.+/);
  await expect(item.getByText("Starter")).toBeVisible();
  await expect(item).not.toHaveCSS("cursor", "pointer");
  await item.hover();
  await expect(item).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.screenshot({ path: `${SHOT}/gate-conectores.png` });
});

test("con plan: Conectores enlaza a /conectores sin pastilla", async ({ page }) => {
  await mock(page, true);
  await page.goto("/negocios");
  await page.getByRole("button", { name: user.email }).click();
  const item = page.getByRole("menu", { name: user.email }).getByRole("menuitem", { name: "Conectores" });
  await expect(item).toHaveAttribute("href", "/conectores");
});

test("sin plan en el tope: Nuevo negocio deshabilitado con Starter (página y sidebar)", async ({ page }) => {
  await mock(page, false);
  await page.goto("/negocios");
  const button = page.getByRole("button", { name: /Nuevo negocio/ });
  await expect(button).toBeDisabled();
  await expect(button.getByText("Starter")).toBeVisible();
  await page.getByRole("button", { name: /Espacio de Trabajo:/ }).click();
  const item = page.getByRole("menuitem", { name: /Nuevo negocio/ });
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item.getByText("Starter")).toBeVisible();
  await page.screenshot({ path: `${SHOT}/gate-negocio.png` });
});

test("con plan pago en el tope: sin pastilla Starter", async ({ page }) => {
  await mock(page, true);
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id, businessLimit: 1, canCreateBusiness: false, hasPaidPlan: true } }));
  await page.goto("/negocios");
  await expect(page.getByRole("button", { name: /Nuevo negocio/ })).toBeDisabled();
  await expect(page.locator("[data-starter-pill]")).toHaveCount(0);
});
