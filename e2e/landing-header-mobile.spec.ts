import { expect, test } from "@playwright/test";

// Header público en móvil: Precios y Crear cuenta alcanzables desde el menú hamburguesa.
test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ ok: false, user: null }) }));
});

test("móvil 390x844: el menú muestra Precios y Crear cuenta, sin Blog", async ({ page }) => {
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
  await expect(menu.getByRole("menuitem", { name: "Blog" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Crear cuenta" })).toBeVisible();
  await page.screenshot({ path: "test-results/landing-header-mobile-open.png" });

  await menu.getByRole("menuitem", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test("móvil: Precios navega y queda resaltado como página actual", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Menú" }).click();
  await page.getByRole("menuitem", { name: "Precios" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await page.getByRole("button", { name: "Menú" }).click();
  await expect(page.getByRole("menuitem", { name: "Precios" })).toHaveAttribute("aria-current", "page");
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
  await expect(nav.getByRole("link", { name: "Blog" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Crear cuenta" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Menú" })).toBeHidden();
  await page.screenshot({ path: "test-results/landing-header-desktop.png" });
});

// Con sesión (mock de /api/auth/me: nada toca PocketBase) "Ir a Leadta" pasa al menú en anchos chicos y el header no desborda.
for (const width of [286, 320, 375, 390]) {
  test(`móvil ${width} con sesión: sin desborde y "Ir a Leadta" en el menú`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const user = { id: "hdr-e2e", email: "hdr@example.com", name: "Hdr", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: { ok: true, user } }));
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Navegación principal" });
    const trigger = nav.getByRole("button", { name: "Menú" });
    await expect(trigger).toBeVisible();
    await expect(nav.getByRole("link", { name: "Ingresar" })).toHaveCount(0);
    const { scroll, client } = await page.locator(".lp-header-inner").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll).toBeLessThanOrEqual(client);
    const box = await trigger.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(width);
    await trigger.click();
    const item = page.getByRole("menuitem", { name: "Ir a Leadta" });
    await expect(item).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Crear cuenta" })).toHaveCount(0);
    await expect(item).toHaveAttribute("href", /\/leadtita$/);
  });
}

// Barrido de anchos: ningún ancho entre 280 y 1300 px (de a 4 y los bordes de breakpoint) desborda el header ni deja la hamburguesa fuera.
const SWEEP = [...new Set([...Array.from({ length: 256 }, (_, i) => 280 + i * 4), 359, 360, 419, 420, 479, 480, 559, 560, 639, 640, 641, 1099, 1100, 1300])];
const sessionUser = { id: "hdr-e2e", email: "hdr@example.com", name: "Hdr", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

for (const withSession of [false, true]) {
  test(`barrido 280-1300 px ${withSession ? "con" : "sin"} sesión: el header no desborda`, async ({ page }) => {
    await page.unroute("**/api/auth/me");
    await page.route("**/api/auth/me", (route) => (withSession ? route.fulfill({ json: { ok: true, user: sessionUser } }) : route.fulfill({ status: 401, json: { ok: false, user: null } })));
    await page.setViewportSize({ width: 800, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("link", { name: withSession ? "Ir a Leadta" : "Ingresar" }).first()).toBeAttached();
    const bad: string[] = [];
    for (const width of SWEEP) {
      await page.setViewportSize({ width, height: 800 });
      const r = await page.locator(".lp-header-inner").evaluate((el) => {
        const menu = el.querySelector<HTMLElement>("[aria-haspopup=menu]")!.getBoundingClientRect();
        return { scroll: el.scrollWidth, client: el.clientWidth, out: menu.width > 0 && menu.right > el.getBoundingClientRect().right + 0.5 };
      });
      if (r.scroll > r.client || r.out) bad.push(`${width}px (scroll ${r.scroll} > client ${r.client}${r.out ? ", hamburguesa afuera" : ""})`);
    }
    expect(bad).toEqual([]);
  });
}

// "Ir a Leadta" / "Ingresar" viven en la barra o en el menú, nunca en ambos: los umbrales max/min de Tailwind son complementarios.
for (const [withSession, name, edge] of [[true, "Ir a Leadta", 480], [false, "Ingresar", 360]] as const) {
  test(`${name}: barra desde ${edge} px, menú por debajo (sin duplicar)`, async ({ page }) => {
    await page.unroute("**/api/auth/me");
    await page.route("**/api/auth/me", (route) => (withSession ? route.fulfill({ json: { ok: true, user: sessionUser } }) : route.fulfill({ status: 401, json: { ok: false, user: null } })));
    for (const width of [edge - 1, edge]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      const trigger = page.getByRole("button", { name: "Menú" });
      await expect(trigger).toBeVisible();
      await trigger.click();
      const inBar = await page.locator(".lp-header-actions > a").filter({ hasText: name }).evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== "none").length);
      const inMenu = await page.getByRole("menuitem", { name }).count().then(async (n) => (n ? (await page.getByRole("menuitem", { name }).isVisible() ? 1 : 0) : 0));
      expect(inBar + inMenu, `${name} @${width}`).toBe(1);
      expect(inBar === 1, `${name} @${width} en barra`).toBe(width >= edge);
    }
  });
}
