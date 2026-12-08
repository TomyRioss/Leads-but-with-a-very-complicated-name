import { devices, expect, test, type Page } from "@playwright/test";

// Fondo de hilos de la landing (hero y cierre): WebGL (WebThreads) solo en escritorio con mouse y sin reduced motion;
// en mobile/táctil/reduce, imagen fija por CSS y el chunk del shader ni se descarga.
// La landing omite WebGL si navigator.webdriver: se simula un navegador real para ver qué se monta.
const asRealBrowser = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));

async function loadLanding(page: Page) {
  let shaderChunk = false;
  page.on("response", async (response) => {
    if (response.request().resourceType() !== "script") return;
    const body = await response.text().catch(() => "");
    if (body.includes("uSurges")) shaderChunk = true;
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  return () => shaderChunk;
}

const staticBackgrounds = (page: Page) =>
  page.locator("[data-threads-static]").evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundImage));

test.describe("mobile", () => {
  // iPhone 13 (390x844, táctil) sobre Chromium: defaultBrowserType no se puede cambiar dentro de un describe.
  const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices["iPhone 13"];
  test.use({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, reducedMotion: "no-preference" });

  test("landing mobile: sin canvas WebGL ni chunk del shader; hilos como imagen fija", async ({ page }) => {
    await asRealBrowser(page);
    const shaderLoaded = await loadLanding(page);
    await page.waitForTimeout(1000);
    await expect(page.locator("canvas")).toHaveCount(0);
    expect(shaderLoaded()).toBe(false);
    const backgrounds = await staticBackgrounds(page);
    expect(backgrounds).toHaveLength(2);
    expect(backgrounds[0]).toContain("/landing/threads-hero.webp");
    expect(backgrounds[1]).toContain("/landing/threads-closing.webp");
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });

  test("landing desktop: monta el canvas WebGL y no usa la imagen fija", async ({ page }) => {
    await asRealBrowser(page);
    const shaderLoaded = await loadLanding(page);
    await expect(page.locator("canvas").first()).toBeAttached();
    expect(shaderLoaded()).toBe(true);
    expect(await staticBackgrounds(page)).toEqual(["none", "none"]);
  });

  test("landing desktop con reduced motion: sin WebGL, imagen fija", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await asRealBrowser(page);
    await loadLanding(page);
    await expect(page.locator("canvas")).toHaveCount(0);
    expect((await staticBackgrounds(page))[0]).toContain("/landing/threads-hero.webp");
  });
});
