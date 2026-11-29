import { expect, test, type Page } from "@playwright/test";

// Indicador "Pensando" de Leadtita: logo "Lt" con pulse a la izquierda del texto.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA; la respuesta del chat queda colgada.
const user = { id: "thinking-e2e", email: "thinking@example.com", name: "Thinking", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

async function openThinking(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/lead-suite/chat") return; // sin respuesta: Leadtita sigue pensando
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], fullAccess: false, features: { drive: true, gmail: true, calendar: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    if (path.startsWith("/api/leadtita/conversations")) return json({ ok: true });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  const input = page.getByRole("textbox", { name: "Mensaje" });
  await input.fill("Buscame cafeterías en Palermo");
  await input.press("Enter");
  const typing = page.locator(".ls-chat__typing");
  await expect(typing).toBeVisible();
  return typing;
}

test.describe("INDICADOR PENSANDO DE LEADTITA", () => {
  test.use({ reducedMotion: "no-preference" });

  test("logo Lt con pulse y texto Pensando, sin el cuadrado animado", async ({ page }) => {
    const typing = await openThinking(page);
    const mark = typing.locator(".ls-chat__typing-mark");
    await expect(mark).toBeVisible();
    await expect(mark).toHaveText("Lt");
    await expect(mark).toHaveAttribute("aria-hidden", "true");
    await expect(mark).toHaveClass(/animate-pulse/);
    await expect.poll(() => mark.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
    await expect(typing.getByRole("status")).toHaveText("Pensando");
    // El logo queda a la izquierda del texto.
    const [markBox, statusBox] = await Promise.all([mark.boundingBox(), typing.getByRole("status").boundingBox()]);
    expect(markBox!.x).toBeLessThan(statusBox!.x + statusBox!.width / 2);
    await expect(typing.locator(".ll-root")).toHaveCount(0);
  });
});

test.describe("INDICADOR PENSANDO SIN ANIMACIÓN", () => {
  test.use({ reducedMotion: "reduce" });

  test("con reduced motion el logo queda quieto", async ({ page }) => {
    const typing = await openThinking(page);
    const mark = typing.locator(".ls-chat__typing-mark");
    await expect(mark).toBeVisible();
    await expect(typing.getByRole("status")).toHaveText("Pensando");
    expect(await mark.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });
});
