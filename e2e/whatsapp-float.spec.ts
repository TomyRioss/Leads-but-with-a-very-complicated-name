import { expect, test } from "@playwright/test";

// Widget flotante de WhatsApp de la landing: en mobile solo el botón, popup abierto solo en desktop.
test.describe("widget WhatsApp mobile 390x844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("/: aparece el botón, el popup no se abre solo y no sale del viewport", async ({ page }) => {
    await page.goto("/");
    const button = page.locator(".wa-button");
    await expect(button).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".wa-card")).toHaveCount(0);
    const box = (await button.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(48);
    expect(box.x + box.width).toBeLessThanOrEqual(390 - 12 + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(844 - 12 + 0.5);
    await page.screenshot({ path: "whatsapp-float-mobile-closed.png" });
  });

  test("se oculta mientras se escribe en un campo y vuelve al salir", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".wa-button")).toBeVisible({ timeout: 20_000 });
    await page.locator("textarea, input[type=text], input:not([type])").first().focus();
    await expect(page.locator(".wa-float")).toHaveCount(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(page.locator(".wa-button")).toBeVisible();
  });
});

test.describe("widget WhatsApp desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("/: el popup se abre solo y se puede cerrar", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".wa-card")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".wa-card")).toContainText("Te respondemos por WhatsApp");
    await page.getByRole("button", { name: "Cerrar mensaje" }).click();
    await expect(page.locator(".wa-card")).toHaveCount(0);
    await expect(page.locator(".wa-button")).toBeVisible();
  });
});

for (const path of ["/login", "/register"]) {
  test(`${path}: sin widget de WhatsApp`, async ({ page }) => {
    await page.goto(path);
    await page.waitForTimeout(3000);
    await expect(page.locator(".wa-float")).toHaveCount(0);
  });
}
