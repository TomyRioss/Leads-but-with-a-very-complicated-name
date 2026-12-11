import { expect, test, type Page } from "@playwright/test";

const SHOTS = "C:/Users/Pc/AppData/Local/Temp/claude/s/652666182637/scratchpad";

async function mockApp(page: Page, credits: number, planId: string | null = null) {
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: { id: "u1", email: "qa@example.com", credits, access: "paid" }, memberships: [] } }));
  await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [], activeId: null } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: planId ? { planId, planName: planId, status: "authorized" } : null } }));
}

test("MODAL SIN CREDITOS: saldo < 10 abre el modal de planes una vez por sesión", async ({ page }) => {
  await mockApp(page, 4, "starter");
  await page.goto("/crm");
  const dialog = page.getByRole("dialog", { name: /sin créditos/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-plan]")).toHaveCount(2);
  await expect(dialog.locator('[data-plan="starter"]').getByText("Tu plan actual")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Pagar Growth" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/credits-gate-desktop.png` });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.locator(".side-nav-credits")).toBeVisible();
  await expect(page.getByRole("dialog", { name: /sin créditos/i })).toHaveCount(0);
});

test("MODAL SIN CREDITOS: el boton Pagar crea la suscripcion (mock) sin pago real", async ({ page }) => {
  await mockApp(page, 0);
  let posted = "";
  await page.route("**/api/subscriptions", (route) => {
    if (route.request().method() === "POST") { posted = route.request().postData() ?? ""; return route.fulfill({ status: 400, json: { error: "payments_unavailable" } }); }
    return route.fulfill({ json: { subscription: null } });
  });
  await page.goto("/crm");
  const dialog = page.getByRole("dialog", { name: /sin créditos/i });
  await dialog.getByRole("button", { name: "Pagar Growth" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(posted).toContain("growth");
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog).toBeHidden();
});

test("MODAL SIN CREDITOS: con saldo suficiente no aparece; y un 402 de creditos lo abre", async ({ page }) => {
  await mockApp(page, 50);
  await page.goto("/crm");
  await expect(page.locator(".side-nav-credits")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("leadta:insufficient-credits")));
  await expect(page.getByRole("dialog", { name: /sin créditos/i })).toBeVisible();
});

test("MODAL SIN CREDITOS: movil sin scroll horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApp(page, 3);
  await page.goto("/crm");
  const dialog = page.getByRole("dialog", { name: /sin créditos/i });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${SHOTS}/credits-gate-mobile.png` });
});
