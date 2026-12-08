import { devices, expect, test, type Page } from "@playwright/test";

// Fondo de hilos de la landing (hero y cierre): WebGL (WebThreads) solo en escritorio con mouse y sin reduced motion;
// en mobile/táctil/reduce no hay hilos de ninguna forma (ni canvas, ni imagen fija) y el chunk del shader ni se descarga.
// La landing omite WebGL si navigator.webdriver: se simula un navegador real para ver qué se monta.
const asRealBrowser = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));

async function loadLanding(page: Page) {
  let shaderChunk = false;
  const threadImages: string[] = [];
  page.on("request", (request) => {
    if (/\/threads-[^/]*\.webp/.test(request.url())) threadImages.push(request.url());
  });
  page.on("response", async (response) => {
    if (response.request().resourceType() !== "script") return;
    const body = await response.text().catch(() => "");
    if (body.includes("uSurges")) shaderChunk = true;
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  return { shaderLoaded: () => shaderChunk, threadImages };
}

async function expectNoThreads(page: Page, loaded: Awaited<ReturnType<typeof loadLanding>>) {
  await page.locator("#lp-closing-title").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1000);
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.locator("[data-threads-static]")).toHaveCount(0);
  expect(loaded.shaderLoaded()).toBe(false);
  expect(loaded.threadImages).toEqual([]);
}

test.describe("mobile", () => {
  // iPhone 13 (390x844, táctil) sobre Chromium: defaultBrowserType no se puede cambiar dentro de un describe.
  const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices["iPhone 13"];
  test.use({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, reducedMotion: "no-preference" });

  test("landing mobile: sin hilos (ni canvas, ni imagen fija) y sin chunk del shader", async ({ page }) => {
    await asRealBrowser(page);
    await expectNoThreads(page, await loadLanding(page));
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });

  test("landing desktop: monta el canvas WebGL", async ({ page }) => {
    await asRealBrowser(page);
    const loaded = await loadLanding(page);
    await expect(page.locator("canvas").first()).toBeAttached();
    expect(loaded.shaderLoaded()).toBe(true);
    await expect(page.locator("[data-threads-static]")).toHaveCount(0);
  });

  test("landing desktop con reduced motion: sin hilos", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await asRealBrowser(page);
    await expectNoThreads(page, await loadLanding(page));
  });
});
