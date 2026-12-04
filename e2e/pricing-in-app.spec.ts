import { expect, test } from "@playwright/test";

const SHOTS = "C:/Users/Pc/AppData/Local/Temp/claude/s/127242135246/scratchpad";

test("PLANES EN EL PANEL: /planes muestra planes dentro del shell de la app", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: { id: "u1", email: "qa@example.com", credits: 12, access: "paid" } } }));
  await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [], activeId: null } }));
  await page.goto("/planes");
  await expect(page.locator(".side-nav-credits")).toBeVisible();
  await expect(page.locator(".lp-header")).toHaveCount(0);
  await expect(page.locator(".price-button-subscribe").first()).toBeVisible();
  await page.screenshot({ path: SHOTS + "/pricing-app.png", fullPage: false });
});

for (const [name, width, height] of [["1528", 1528, 836], ["1280", 1280, 800], ["390", 390, 844]] as const) {
  test(`PLANES EN EL PANEL: sin scroll horizontal a ${name}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: { id: "u1", email: "qa@example.com", credits: 12, access: "paid" } } }));
    await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [], activeId: null } }));
    await page.goto("/planes");
    await expect(page.locator(".price-button-subscribe").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/planes-${name}.png` });
  });
}

test("PLANES PUBLICOS: /pricing sigue con el header de landing", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.locator(".lp-header")).toBeVisible();
  await expect(page.locator(".side-nav-credits")).toHaveCount(0);
  await page.screenshot({ path: SHOTS + "/pricing-public.png", fullPage: false });
});
