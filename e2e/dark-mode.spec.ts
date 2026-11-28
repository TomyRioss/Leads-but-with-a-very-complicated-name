import { expect, test, type Page } from "@playwright/test";

// Modo oscuro: botón a la derecha del selector de idioma, persiste en localStorage y se aplica antes del primer paint.
// API simulada en el navegador: ningún request toca PocketBase (e2e corre contra producción).
const user = { id: "dm-e2e", email: "dark@example.com", name: "Dark", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

async function mockSession(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
}

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme ?? "light");
const bg = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
const color = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).color);

/** Relative luminance (0 black … 1 white) of an "rgb(r, g, b)" string. */
function luminance(rgb: string) {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("MODO OSCURO: botón a la derecha del idioma, alterna y persiste al recargar", async ({ page }) => {
  // Sin el popup de registro de la landing (aparece a los 4 s y tapa los clics).
  await page.addInitScript(() => localStorage.setItem("leadta:signup-popup-seen", "1"));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const language = page.locator("header .language-trigger:not(.theme-toggle)").first();
  const toggle = page.getByRole("button", { name: "Activar modo oscuro" });
  await expect(toggle).toBeVisible();
  const [langBox, toggleBox] = [await language.boundingBox(), await toggle.boundingBox()];
  expect(langBox && toggleBox && toggleBox.x >= langBox.x + langBox.width).toBeTruthy();
  expect(langBox && toggleBox && Math.abs(toggleBox.y + toggleBox.height / 2 - (langBox.y + langBox.height / 2)) < 4).toBeTruthy();
  expect(await theme(page)).toBe("light");
  const lightBody = await bg(page, "body");

  await toggle.click();
  expect(await theme(page)).toBe("dark");
  const darkBody = await bg(page, "body");
  expect(luminance(darkBody)).toBeLessThan(0.05);
  expect(luminance(lightBody)).toBeGreaterThan(0.7);
  await expect(page.getByRole("button", { name: "Activar modo claro" })).toBeVisible();

  await page.reload();
  expect(await theme(page)).toBe("dark");
  await page.getByRole("button", { name: "Activar modo claro" }).click();
  expect(await theme(page)).toBe("light");
  await page.reload();
  expect(await theme(page)).toBe("light");
});

test("MODO OSCURO: se aplica antes del primer paint (sin destello claro)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("leadta-theme", "dark"));
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => { (window as unknown as { __themeAtDom: string }).__themeAtDom = document.documentElement.dataset.theme ?? ""; });
  });
  await page.goto("/pricing");
  expect(await page.evaluate(() => (window as unknown as { __themeAtDom: string }).__themeAtDom)).toBe("dark");
});

test("MODO OSCURO: texto legible sobre lima y en el contenido (contraste AA)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("leadta-theme", "dark"));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/login");
  const submit = ".auth-submit";
  await expect(page.locator(submit)).toBeVisible();
  expect(contrast(await color(page, submit), await bg(page, submit))).toBeGreaterThan(4.5);
  expect(contrast(await color(page, "h1"), await bg(page, "body"))).toBeGreaterThan(4.5);
});

test("MODO OSCURO EN LA APP: botón junto al idioma en el sidebar", async ({ page }) => {
  await mockSession(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/lead-suite");
  const toggle = page.getByRole("button", { name: "Activar modo oscuro" });
  await expect(toggle).toBeVisible();
  const lang = await page.locator(".language-trigger:not(.theme-toggle)").first().boundingBox();
  const box = await toggle.boundingBox();
  expect(lang && box && box.x >= lang.x + lang.width).toBeTruthy();
  await toggle.click();
  expect(await theme(page)).toBe("dark");
  // Los créditos (fondo lima) mantienen texto oscuro.
  const credits = ".side-nav-credits:not(.side-nav-skeleton)";
  await expect(page.locator(credits)).toBeVisible();
  expect(contrast(await color(page, credits), await bg(page, credits))).toBeGreaterThan(4.5);
  // Mismo tema al navegar a otra página de la app.
  await page.goto("/negocios");
  expect(await theme(page)).toBe("dark");
});

test("MODO OSCURO: header de la landing entra en móvil chico con idioma + modo oscuro", async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.locator(".lp-header .theme-toggle")).toBeVisible();
    const { scroll, client } = await page.locator(".lp-header-inner").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll).toBeLessThanOrEqual(client);
  }
});

test("MODO OSCURO: también en páginas con selector de idioma propio (verificar)", async ({ page }) => {
  await page.goto("/verificar");
  await expect(page.getByRole("button", { name: "Activar modo oscuro" })).toBeVisible();
});

test("MODO OSCURO: sidebar colapsado, el botón queda dentro del sidebar", async ({ page }) => {
  await mockSession(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/negocios");
  await expect(page.locator(".side-nav .theme-toggle")).toBeVisible();
  await page.evaluate(() => document.querySelector(".side-nav")?.setAttribute("data-collapsed", "true"));
  const [nav, toggle] = await page.evaluate(() => [".side-nav", ".side-nav .theme-toggle"].map((s) => document.querySelector(s)!.getBoundingClientRect().right));
  expect(toggle).toBeLessThanOrEqual(nav);
});
