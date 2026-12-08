import { expect, test, type Page } from "@playwright/test";

async function mockApp(page: Page, userId: string | null) {
  await page.route("**/api/auth/me", (route) => userId
    ? route.fulfill({ json: { user: { id: userId, email: "qa@example.com", credits: 12, access: "paid" } } })
    : route.fulfill({ status: 401, json: { user: null } }));
  await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [], activeId: null } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
}

test("PLAN PRIVADO: usuario asignado ve la tarjeta Prueba con $20 ARS y Suscribirme", async ({ page }) => {
  test.skip(true, "Plan Prueba desactivado: TEST_PLAN_USER_ID vacío. Reactivar junto con el ID.");
  await mockApp(page, "68nf1u1buxe7bwo");
  await page.goto("/planes");
  const card = page.locator("[data-private-plan=test]");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Prueba" })).toBeVisible();
  await expect(card.locator(".price-plan-amount strong")).toHaveText("$20 ARS");
  await expect(card.locator(".price-button-subscribe")).toBeVisible();
});

test("PLAN PRIVADO: otro usuario no ve la tarjeta Prueba", async ({ page }) => {
  await mockApp(page, "otro_usuario_123");
  await page.goto("/planes");
  await expect(page.locator(".price-button-subscribe").first()).toBeVisible();
  await expect(page.getByText("Prueba")).toHaveCount(0);
  await expect(page.locator("[data-private-plan]")).toHaveCount(0);
});

test("PLAN PRIVADO: sin sesion no se ve Prueba en /planes ni en /pricing", async ({ page }) => {
  await mockApp(page, null);
  await page.goto("/planes");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Prueba")).toHaveCount(0);
  await page.goto("/pricing");
  await expect(page.locator(".price-plan").first()).toBeVisible();
  await expect(page.getByText("Prueba")).toHaveCount(0);
});
