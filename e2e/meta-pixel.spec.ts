import { expect, test } from "@playwright/test";

// META PIXEL: app/meta-pixel.tsx (layout raíz) carga fbevents.js e inicia el pixel; app/meta-pixel-pageview.tsx envía PageView en cada navegación cliente.
// connect.facebook.net se intercepta con un stub que registra las llamadas a fbq; no hay red real y no se escribe nada en PocketBase.
const PIXEL_ID = "2888043774911379";

const FBEVENTS_STUB = `(function(){
  var calls = (window.__fbCalls = []);
  function record(args){ calls.push(Array.prototype.slice.call(args)); }
  var queue = (window.fbq && window.fbq.queue) || [];
  for (var i = 0; i < queue.length; i++) record(queue[i]);
  window.fbq = function(){ record(arguments); };
  window._fbq = window.fbq;
})();`;

test("META PIXEL: carga fbevents.js, init y PageView; otro PageView tras navegar en el cliente", async ({ page }) => {
  const fbeventsRequests: string[] = [];
  await page.route("**://connect.facebook.net/**", (route) => {
    fbeventsRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "application/javascript", body: FBEVENTS_STUB });
  });
  await page.route("**://www.facebook.com/tr**", (route) => route.fulfill({ status: 204, body: "" }));

  const calls = () => page.evaluate(() => (window as unknown as { __fbCalls?: unknown[][] }).__fbCalls ?? []);

  await page.goto("/pricing");
  await expect.poll(async () => (await calls()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  expect(fbeventsRequests).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]);
  const first = await calls();
  expect(first[0]).toEqual(["init", PIXEL_ID]);
  expect(first.filter((call) => call[0] === "track" && call[1] === "PageView")).toHaveLength(1);
  await expect(page.locator("script#meta-pixel")).toHaveCount(1);
  expect(await page.content()).toContain(`https://www.facebook.com/tr?id=${PIXEL_ID}&amp;ev=PageView&amp;noscript=1`);
  await page.screenshot({ path: "test-results/meta-pixel-load.png" });

  // Navegación del App Router (sin recarga): un enlace interno del encabezado.
  await page.evaluate(() => { (window as unknown as { __marker?: boolean }).__marker = true; });
  await page.locator('a[href="/"]:visible, a[href="/blog"]:visible').first().click();
  await expect.poll(async () => (await calls()).filter((call) => call[0] === "track" && call[1] === "PageView").length).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true); // no hubo recarga
  expect(fbeventsRequests).toHaveLength(1); // el script no se vuelve a cargar
  await page.screenshot({ path: "test-results/meta-pixel-navigation.png" });
});

test("META PIXEL: la política de privacidad menciona Meta Pixel", async ({ page }) => {
  await page.goto("/privacidad");
  await expect(page.getByText("Meta Pixel").first()).toBeVisible();
  await page.goto("/en/privacy");
  await expect(page.getByText("Meta Pixel").first()).toBeVisible();
});
