import { expect, test, type Page } from "@playwright/test";

// Estado vacío de /leadtita: saludo + atajos (chips) + compositor centrados; al enviar el primer mensaje el compositor baja.
// Sesión y API simuladas en el navegador: ningún request toca PocketBase (e2e corre contra producción) y el chat queda colgado.
const baseUser = { id: "empty-e2e", email: "empty@example.com", name: "Lucía Pérez", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const history = [
  { id: 1, role: "user", content: "Hola Leadtita", at: 1 },
  { id: 2, role: "assistant", content: "Hola, ¿en qué te ayudo?", at: 2 },
];

async function open(page: Page, options: { name?: string; withHistory?: boolean; path?: string } = {}) {
  const user = { ...baseUser, name: options.name ?? baseUser.name };
  const chatRequests: string[] = [];
  await page.addInitScript(({ user, history, withHistory }) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    if (withHistory) localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Hola", updatedAt: Date.now(), messages: history }] }));
  }, { user, history, withHistory: Boolean(options.withHistory) });
  await page.route(/\/api\//, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/lead-suite/chat") { chatRequests.push(request.postData() ?? ""); return; } // sin respuesta: Leadtita sigue pensando
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && request.method() === "GET") return json({ conversations: [] });
    if (path.startsWith("/api/leadtita/conversations")) return json({ ok: true });
    return json({}, 404);
  });
  await page.goto(options.path ?? "/leadtita");
  return { chatRequests };
}

const chips = (page: Page) => page.locator(".ls-chat__shortcut");
const form = (page: Page) => page.locator(".ls-chat__form");

test.describe("ESTADO VACÍO DE LEADTITA", () => {
  test("saludo con el nombre, 4 chips y compositor centrados; sin la lista de tarjetas", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    await expect(page.locator(".ls-chat__greeting")).toHaveText("Hola Lucía, ¿cómo te ayudo?");
    await expect(chips(page)).toHaveText(["Contactar por correo", "Contactar por WhatsApp", "Buscar leads", "¿Qué puedo hacer hoy?"]);
    const logo = page.locator(".ls-chat__hero-logo");
    await expect(logo).toBeVisible();
    await expect(logo).toHaveText("Leadta.");
    const logoBox = (await logo.boundingBox())!;
    expect(logoBox.height).toBeGreaterThanOrEqual(56);
    expect((await page.locator(".ls-chat__greeting").boundingBox())!.y).toBeGreaterThan(logoBox.y + logoBox.height - 1);
    await expect(page.getByText("Prueba con", { exact: false })).toBeHidden();
    await expect(page.locator(".ls-chat__examples")).toHaveCount(0);
    // Grupo saludo + chips + compositor centrado en el área del chat (entre la barra de cuotas y el borde inferior).
    const greeting = (await page.locator(".ls-chat__greeting").boundingBox())!;
    const composer = (await form(page).boundingBox())!;
    const chat = (await page.locator(".ls-chat").boundingBox())!;
    expect(greeting.y).toBeLessThan(composer.y);
    const groupCenter = (greeting.y + composer.y + composer.height) / 2;
    expect(Math.abs(groupCenter - (chat.y + chat.height / 2))).toBeLessThan(chat.height * 0.15);
    const greetingCenterX = greeting.x + greeting.width / 2;
    expect(Math.abs(greetingCenterX - (composer.x + composer.width / 2))).toBeLessThan(40);
    expect(composer.y + composer.height).toBeLessThan(chat.y + chat.height - 100);
  });

  test("sin nombre el saludo es genérico; en inglés se traduce", async ({ page }) => {
    await open(page, { name: "" });
    await expect(page.locator(".ls-chat__greeting")).toHaveText("Hola, ¿cómo te ayudo?");
    const english = await page.context().newPage();
    await open(english, { path: "/en/leadtita" });
    await expect(english.locator(".ls-chat__greeting")).toHaveText("Hi Lucía, how can I help?");
    await expect(chips(english)).toHaveCount(4);
  });

  test("móvil 390px: los chips envuelven sin scroll horizontal y el compositor queda visible", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await open(page);
    await expect(chips(page)).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    const boxes = await chips(page).evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
    expect(new Set(boxes.map((top) => Math.round(top))).size).toBeGreaterThan(1); // más de una fila
    const composer = (await form(page).boundingBox())!;
    expect(composer.y + composer.height).toBeLessThanOrEqual(780);
    await expect(page.getByRole("textbox", { name: "Mensaje" })).toBeVisible();
  });

  for (const width of [420, 600, 720, 820, 1000, 1060, 1100]) {
    test(`ancho ${width}px: los chips no se cortan ni desbordan`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      await expect(chips(page)).toHaveCount(4);
      await expect(page.locator(".ls-chat__hero-logo")).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      const area = (await page.locator(".ls-chat").boundingBox())!;
      for (const box of await chips(page).evaluateAll((nodes) => nodes.map((node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right }; }))) {
        expect(box.left).toBeGreaterThanOrEqual(area.x);
        expect(box.right).toBeLessThanOrEqual(area.x + area.width);
        expect(box.right).toBeLessThanOrEqual(width - 54); // la pestaña Lead Suite sobresale 54px del borde derecho
      }
    });
  }

  test("clic en un chip envía el mismo prompt que la tarjeta", async ({ page }) => {
    const { chatRequests } = await open(page);
    await page.getByRole("button", { name: "Buscar leads" }).click();
    await expect.poll(() => chatRequests.length).toBe(1);
    expect(chatRequests[0]).toContain("Búscame leads nuevos para lo que vendo.");
    await expect(chips(page)).toHaveCount(0);
    await expect(page.locator(".ls-chat__bubble")).toContainText("Búscame leads nuevos para lo que vendo.");
  });

  test("conversación con mensajes al cargar: compositor abajo, sin saludo ni animación", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, { withHistory: true });
    await expect(page.locator(".ls-chat__bubble")).toBeVisible();
    await expect(page.locator(".ls-chat__greeting")).toHaveCount(0);
    const composer = (await form(page).boundingBox())!;
    expect(composer.y + composer.height).toBeGreaterThan(700);
    expect(await form(page).evaluate((node) => node.getAnimations().length)).toBe(0);
  });
});

test.describe("COMPOSITOR BAJA AL ENVIAR EL PRIMER MENSAJE", () => {
  test.use({ reducedMotion: "no-preference" });

  test("anima con transform ~450 ms y el saludo se desvanece", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    const before = (await form(page).boundingBox())!;
    const input = page.getByRole("textbox", { name: "Mensaje" });
    await input.fill("Buscame cafeterías en Palermo");
    await input.press("Enter");
    await expect(page.locator(".ls-chat__bubble")).toBeVisible();
    // Animación FLIP de transform (compositor) con la curva pedida.
    const animation = await form(page).evaluate((node) => node.getAnimations().map((item) => {
      const timing = item.effect!.getTiming();
      return { duration: timing.duration, easing: timing.easing, props: (item.effect as KeyframeEffect).getKeyframes().map((frame) => Object.keys(frame).filter((key) => !["offset", "easing", "composite", "computedOffset"].includes(key))).flat() };
    }));
    expect(animation).toHaveLength(1);
    expect(animation[0].duration).toBe(450);
    expect(animation[0].easing).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
    expect(new Set(animation[0].props)).toEqual(new Set(["transform"]));
    // El saludo y los chips desaparecen (la copia que se desvanece se retira al terminar).
    await expect(page.locator(".ls-chat__greeting")).toHaveCount(0);
    await expect(page.locator(".ls-chat__hero-logo")).toHaveCount(0);
    await expect(chips(page)).toHaveCount(0);
    await expect.poll(() => form(page).evaluate((node) => node.getAnimations().length)).toBe(0);
    const after = (await form(page).boundingBox())!;
    expect(after.y).toBeGreaterThan(before.y + 100);
    expect(after.y + after.height).toBeGreaterThan(700);
  });
});

test.describe("COMPOSITOR BAJA SIN ANIMACIÓN CON REDUCED MOTION", () => {
  test.use({ reducedMotion: "reduce" });

  test("pasa abajo de golpe", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    const input = page.getByRole("textbox", { name: "Mensaje" });
    await input.fill("Buscame cafeterías en Palermo");
    await input.press("Enter");
    await expect(page.locator(".ls-chat__bubble")).toBeVisible();
    expect(await form(page).evaluate((node) => node.getAnimations().length)).toBe(0);
    const after = (await form(page).boundingBox())!;
    expect(after.y + after.height).toBeGreaterThan(700);
  });
});
