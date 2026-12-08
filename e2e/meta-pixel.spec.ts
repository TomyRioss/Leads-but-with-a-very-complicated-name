import { expect, test, type Page } from "@playwright/test";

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

test("META PIXEL: Subscribe y Purchase una sola vez al volver de Mercado Pago autorizado, con value/currency y eventID; limpia los params", async ({ page }) => {
  await page.route("**://connect.facebook.net/**", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: FBEVENTS_STUB }));
  await page.route("**://www.facebook.com/tr**", (route) => route.fulfill({ status: 204, body: "" }));
  const calls = () => page.evaluate(() => (window as unknown as { __fbCalls?: unknown[][] }).__fbCalls ?? []);
  const subscribes = async () => (await calls()).filter((call) => call[0] === "track" && call[1] === "Subscribe");
  const purchases = async () => (await calls()).filter((call) => call[0] === "track" && call[1] === "Purchase");
  const pageViews = async () => (await calls()).filter((call) => call[0] === "track" && call[1] === "PageView");

  await page.goto("/pricing?mp_subscribed=growth&mp_ref=e2e-preapproval-1");
  await expect.poll(async () => (await subscribes()).length, { timeout: 20_000 }).toBe(1);
  expect((await subscribes())[0]).toEqual(["track", "Subscribe", { content_ids: ["growth"], value: 75_000, currency: "ARS" }, { eventID: "e2e-preapproval-1" }]);
  // Purchase del primer cobro: mismo evento que el servidor envía por Conversions API con event_id "sub_<preapproval id>" (dedupe).
  await expect.poll(async () => (await purchases()).length).toBe(1);
  expect((await purchases())[0]).toEqual(["track", "Purchase", { value: 75_000, currency: "ARS", content_name: "Growth", content_ids: ["growth"], content_type: "product", num_items: 1 }, { eventID: "sub_e2e-preapproval-1" }]);
  await expect(page).toHaveURL(/\/pricing$/);
  await page.waitForTimeout(800);
  expect(await pageViews()).toHaveLength(1); // limpiar la URL no suma otro PageView
  expect(await subscribes()).toHaveLength(1);
  await page.screenshot({ path: "test-results/meta-pixel-subscribe.png" });

  // Mismo preapproval otra vez (recarga con los params): no se envía un segundo Subscribe.
  await page.goto("/pricing?mp_subscribed=growth&mp_ref=e2e-preapproval-1");
  await expect(page).toHaveURL(/\/pricing$/);
  await expect.poll(async () => (await calls()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(1_000);
  expect(await subscribes()).toHaveLength(0);
  expect(await purchases()).toHaveLength(0);

  // Sin params (o con ref inválido) tampoco hay Subscribe.
  await page.goto("/pricing?mp_subscribed=growth&mp_ref=bad%20ref");
  await page.waitForTimeout(1_000);
  expect(await subscribes()).toHaveLength(0);
});

test("META PIXEL: la política de privacidad menciona Meta Pixel", async ({ page }) => {
  await page.goto("/privacidad");
  await expect(page.getByText("Meta Pixel").first()).toBeVisible();
  await page.goto("/en/privacy");
  await expect(page.getByText("Meta Pixel").first()).toBeVisible();
});

// EVENTOS DE EMBUDO. Todo con stub de fbq, sin red real y sin escribir en PocketBase: no se crean cuentas ni negocios.
type Call = unknown[];
async function stubPixel(page: Page) {
  await page.route("**://connect.facebook.net/**", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: FBEVENTS_STUB }));
  await page.route("**://www.facebook.com/tr**", (route) => route.fulfill({ status: 204, body: "" }));
  return async (event: string, command = "track") => (await page.evaluate(() => (window as unknown as { __fbCalls?: Call[] }).__fbCalls ?? [])).filter((call) => call[0] === command && call[1] === event);
}

test("META PIXEL: ViewContent al cargar /pricing, una sola vez", async ({ page }) => {
  const calls = await stubPixel(page);
  await page.goto("/pricing");
  await expect.poll(async () => (await calls("ViewContent")).length, { timeout: 20_000 }).toBe(1);
  expect((await calls("ViewContent"))[0]).toEqual(["track", "ViewContent", { content_name: "Planes" }]);
  await page.waitForTimeout(800);
  expect(await calls("ViewContent")).toHaveLength(1);
});

test.describe("META PIXEL: clics en /pricing (mercado AR)", () => {
  test.use({ extraHTTPHeaders: { "x-vercel-ip-country": "AR" } });

  test("InitiateCheckout al hacer clic en Suscribirme, con plan, value y currency; el checkout nunca se alcanza", async ({ page }) => {
    const calls = await stubPixel(page);
    const checkoutRequests: string[] = [];
    // Intercepta el POST que crea el checkout: responde un error sin llegar al servidor ni a Mercado Pago.
    await page.route("**/api/subscriptions", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      checkoutRequests.push(route.request().postData() ?? "");
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "payments_unavailable" }) });
    });
    await page.goto("/pricing");
    const subscribe = page.getByRole("button", { name: "Suscribirme" }).first();
    await expect(subscribe).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __fbCalls?: Call[] }).__fbCalls ?? [])).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    await subscribe.click();
    await expect.poll(async () => (await calls("InitiateCheckout")).length).toBe(1);
    expect((await calls("InitiateCheckout"))[0]).toEqual(["track", "InitiateCheckout", { content_ids: ["starter"], value: 25_000, currency: "ARS" }]);
    expect(checkoutRequests).toEqual([JSON.stringify({ planId: "starter" })]);
    await expect(page.getByRole("alert").first()).toBeVisible(); // el error del checkout se muestra: la compra no avanzó
    expect(await calls("Subscribe")).toHaveLength(0);
    await page.screenshot({ path: "test-results/meta-pixel-initiate-checkout.png" });
  });

  test("Contact al hacer clic en el botón de WhatsApp del plan Custom; el destino nunca se alcanza", async ({ page, context }) => {
    const calls = await stubPixel(page);
    await context.route("**://wa.me/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>wa</title>" }));
    await page.goto("/pricing");
    const custom = page.getByRole("link", { name: "Hablar por WhatsApp" }).first();
    await expect(custom).toBeVisible({ timeout: 20_000 });
    await expect(custom).toHaveAttribute("href", /^https:\/\/wa\.me\//);
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __fbCalls?: Call[] }).__fbCalls ?? [])).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    expect(await calls("Contact")).toHaveLength(0); // sin clic no hay evento
    const popup = context.waitForEvent("page");
    await custom.click();
    await expect.poll(async () => (await calls("Contact")).length).toBe(1);
    expect((await calls("Contact"))[0]).toEqual(["track", "Contact"]);
    await (await popup).close();
  });
});

test("META PIXEL: ninguna página sin acción envía eventos de embudo (CompleteRegistration, CreateBusiness, ConnectChannel, Search, FirstOutreach)", async ({ page }) => {
  await stubPixel(page);
  const all = async () => (await page.evaluate(() => (window as unknown as { __fbCalls?: Call[] }).__fbCalls ?? []));
  for (const route of ["/", "/register", "/login"]) {
    await page.goto(route);
    await expect.poll(async () => (await all()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  }
  await page.waitForTimeout(800);
  const names = (await all()).filter((call) => call[0] === "track" || call[0] === "trackCustom").map((call) => call[1]);
  for (const name of ["CompleteRegistration", "CreateBusiness", "ConnectChannel", "Search", "FirstOutreach", "InitiateCheckout", "Contact", "Subscribe"]) expect(names).not.toContain(name);
});

// Lógica del helper y de los flags "una sola vez": módulo importado directo, con window/fbq/localStorage simulados (sin navegador).
test.describe("META PIXEL: helper y flags de una sola vez", () => {
  type Sim = { fbqCalls: Call[]; store: Map<string, string>; storageBroken: boolean };
  const sim: Sim = { fbqCalls: [], store: new Map(), storageBroken: false };
  const g = globalThis as unknown as { window?: unknown };

  test.beforeEach(() => {
    sim.fbqCalls = [];
    sim.store = new Map();
    sim.storageBroken = false;
    g.window = {
      fbq: (...args: unknown[]) => { sim.fbqCalls.push(args); },
      localStorage: {
        getItem: (key: string) => { if (sim.storageBroken) throw new Error("blocked"); return sim.store.get(key) ?? null; },
        setItem: (key: string, value: string) => { if (sim.storageBroken) throw new Error("blocked"); sim.store.set(key, value); },
      },
    };
  });
  test.afterAll(() => { delete g.window; });

  test("clave del flag: leadta_px_<evento>_<userId>, con el canal al final en ConnectChannel", async () => {
    const { metaOnceKey } = await import("../lib/client/meta-pixel");
    expect(metaOnceKey("CreateBusiness", "u1")).toBe("leadta_px_CreateBusiness_u1");
    expect(metaOnceKey("ConnectChannel", "u1", "whatsapp")).toBe("leadta_px_ConnectChannel_u1_whatsapp");
  });

  test("trackMetaCustomOnce: un evento trackCustom por usuario y queda el flag en localStorage", async () => {
    const { trackMetaCustomOnce } = await import("../lib/client/meta-pixel");
    expect(trackMetaCustomOnce("once-a", "CreateBusiness")).toBe(true);
    expect(trackMetaCustomOnce("once-a", "CreateBusiness")).toBe(false);
    expect(sim.fbqCalls).toEqual([["trackCustom", "CreateBusiness"]]);
    expect(sim.store.has("leadta_px_CreateBusiness_once-a")).toBe(true);
    // Otro usuario del mismo navegador sí envía el suyo.
    expect(trackMetaCustomOnce("once-b", "CreateBusiness")).toBe(true);
    expect(sim.fbqCalls).toHaveLength(2);
  });

  test("ConnectChannel: una vez por canal y por usuario", async () => {
    const { trackMetaCustomOnce } = await import("../lib/client/meta-pixel");
    expect(trackMetaCustomOnce("chan-a", "ConnectChannel", { channel: "whatsapp" }, { suffix: "whatsapp" })).toBe(true);
    expect(trackMetaCustomOnce("chan-a", "ConnectChannel", { channel: "whatsapp" }, { suffix: "whatsapp" })).toBe(false);
    expect(trackMetaCustomOnce("chan-a", "ConnectChannel", { channel: "gmail" }, { suffix: "gmail" })).toBe(true);
    expect(sim.fbqCalls).toEqual([["trackCustom", "ConnectChannel", { channel: "whatsapp" }], ["trackCustom", "ConnectChannel", { channel: "gmail" }]]);
    expect([...sim.store.keys()].sort()).toEqual(["leadta_px_ConnectChannel_chan-a_gmail", "leadta_px_ConnectChannel_chan-a_whatsapp"]);
  });

  test("CompleteRegistration: params, eventID reg_<userId> y una sola vez por usuario", async () => {
    const { trackMetaOnce } = await import("../lib/client/meta-pixel");
    const params = { content_name: "LEADTA signup", status: true };
    expect(trackMetaOnce("reg-a", "CompleteRegistration", params, { eventId: "reg_reg-a" })).toBe(true);
    expect(trackMetaOnce("reg-a", "CompleteRegistration", params, { eventId: "reg_reg-a" })).toBe(false);
    expect(sim.fbqCalls).toEqual([["track", "CompleteRegistration", params, { eventID: "reg_reg-a" }]]);
  });

  test("sin userId no se envía nada", async () => {
    const { trackMetaOnce, trackMetaCustomOnce } = await import("../lib/client/meta-pixel");
    expect(trackMetaOnce("", "Search", { search_string: "x" })).toBe(false);
    expect(trackMetaCustomOnce("", "FirstOutreach")).toBe(false);
    expect(sim.fbqCalls).toEqual([]);
  });

  test("pixel todavía no cargado: no envía ni marca el flag, y reintenta cuando carga", async () => {
    const { trackMetaCustomOnce } = await import("../lib/client/meta-pixel");
    const win = g.window as { fbq?: unknown };
    const loaded = win.fbq;
    delete win.fbq;
    expect(trackMetaCustomOnce("late-a", "FirstOutreach")).toBe(false);
    expect(sim.store.size).toBe(0);
    win.fbq = loaded;
    expect(trackMetaCustomOnce("late-a", "FirstOutreach")).toBe(true);
    expect(sim.fbqCalls).toEqual([["trackCustom", "FirstOutreach"]]);
  });

  test("localStorage bloqueado: el flag en memoria evita repetir en la misma carga", async () => {
    const { trackMetaCustomOnce } = await import("../lib/client/meta-pixel");
    sim.storageBroken = true;
    expect(trackMetaCustomOnce("blocked-a", "FirstOutreach")).toBe(true);
    expect(trackMetaCustomOnce("blocked-a", "FirstOutreach")).toBe(false);
    expect(sim.fbqCalls).toHaveLength(1);
  });

  test("trackMetaEvent informa si envió; un error de fbq no rompe la app", async () => {
    const { trackMetaEvent } = await import("../lib/client/meta-pixel");
    expect(trackMetaEvent("Search", { search_string: "cafeterias Palermo" })).toBe(true);
    expect(sim.fbqCalls).toEqual([["track", "Search", { search_string: "cafeterias Palermo" }]]);
    (g.window as { fbq: unknown }).fbq = () => { throw new Error("boom"); };
    expect(trackMetaEvent("Contact")).toBe(false);
  });
});
