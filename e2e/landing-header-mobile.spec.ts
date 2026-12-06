import { expect, test } from "@playwright/test";

// Header público en móvil: Precios, Blog y Crear cuenta alcanzables desde el menú hamburguesa.
test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ ok: false, user: null }) }));
});

test("móvil 390x844: el menú muestra Precios, Blog y Crear cuenta", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link", { name: "Ingresar" })).toBeVisible();
  // Antes de abrir el menú no hay links duplicados ocultos en el árbol de accesibilidad.
  await expect(nav.getByRole("link", { name: "Precios" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Crear cuenta" })).toHaveCount(0);

  const trigger = nav.getByRole("button", { name: "Menú" });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Navegación principal" });
  await expect(menu.getByRole("menuitem", { name: "Precios" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Blog" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Crear cuenta" })).toBeVisible();
  await page.screenshot({ path: "test-results/landing-header-mobile-open.png" });

  await menu.getByRole("menuitem", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test("móvil: Precios y Blog navegan y quedan resaltados como página actual", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Menú" }).click();
  await page.getByRole("menuitem", { name: "Precios" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await page.getByRole("button", { name: "Menú" }).click();
  await expect(page.getByRole("menuitem", { name: "Precios" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("menuitem", { name: "Blog" }).click();
  await expect(page).toHaveURL(/\/blog$/);
});

test("móvil: sin desborde horizontal del header y Escape cierra el menú", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Menú" });
  const box = await trigger.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(390);
  await trigger.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("desktop 1280: links en la barra y sin botón de menú", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link", { name: "Precios" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Blog" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Crear cuenta" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Menú" })).toBeHidden();
  await page.screenshot({ path: "test-results/landing-header-desktop.png" });
});
