import { expect, test, type Page } from "@playwright/test";

const user = { id: "so-e2e", email: "so@example.com", name: "SO", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

async function mockApi(page: Page, logout: { status: number; json?: unknown } | "abort") {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: "b1", hasPaidPlan: true } }));
  await page.route("**/api/auth/logout", (route) => (logout === "abort" ? route.abort() : route.fulfill({ status: logout.status, json: logout.json ?? {} })));
}

async function signOut(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/lead-suite");
  await page.locator(".side-nav-account-trigger").click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
}

for (const [name, logout] of [["error 500", { status: 500 }], ["red caída", "abort"]] as const) {
  test(`CERRAR SESIÓN: ${name} en Lead Suite muestra error y no navega`, async ({ page }) => {
    await mockApi(page, logout);
    await signOut(page);
    await expect(page.getByRole("alert").filter({ hasText: "No se pudo conectar con tu cuenta." })).toBeVisible();
    await expect(page).toHaveURL(/\/lead-suite$/);
    await expect(page.locator(".side-nav-account-trigger")).toContainText("so@example.com");
  });
}

test("CERRAR SESIÓN: éxito en Lead Suite sale a la landing", async ({ page }) => {
  await mockApi(page, { status: 200, json: { ok: true } });
  await signOut(page);
  await expect(page).toHaveURL(/localhost:3100\/$/, { timeout: 45_000 }); // la landing compila en frío en dev
});
