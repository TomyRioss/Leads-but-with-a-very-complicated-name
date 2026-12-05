import { expect, test } from "@playwright/test";

test("PLANES PUBLICOS: /pricing sin sesión no pide /api/subscriptions ni deja error en consola", async ({ page }) => {
  const errors: string[] = [];
  const subscriptionCalls: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", (request) => { if (request.url().includes("/api/subscriptions")) subscriptionCalls.push(request.url()); });
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: null } }));
  await page.goto("/pricing");
  await expect(page.locator(".price-button-subscribe").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(subscriptionCalls).toEqual([]);
  expect(errors).toEqual([]);
});
