import { expect, test, type Page } from "@playwright/test";

// Ícono de ayuda junto a "Programados" en el chat de Leadtita. Sesión y API simuladas: nada toca PocketBase.
const user = { id: "sched-info-e2e", email: "schedinfo@example.com", name: "Sched", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const TEXT = "Mensajes de WhatsApp y correo que Leadtita dejó programados para enviarse más tarde. Desde aquí los ves, editas o cancelas.";

async function open(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/scheduled") return json({ items: [], freeLeft: null, businessId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  return page.getByTestId("scheduled-info");
}

test.describe("INFO DE PROGRAMADOS", () => {
  test("hover muestra el texto y al salir se oculta", async ({ page }) => {
    const info = await open(page);
    await info.hover();
    await expect(page.getByText(TEXT)).toBeVisible();
    await page.mouse.move(5, 5);
    await expect(page.getByText(TEXT)).toBeHidden();
  });

  test("click fija el texto, Esc lo cierra y no abre el diálogo", async ({ page }) => {
    const info = await open(page);
    await info.hover();
    await info.click();
    await page.mouse.move(5, 5);
    await expect(page.getByText(TEXT)).toBeVisible();
    await expect(page.locator(".ls-scheduled-dialog[open]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByText(TEXT)).toBeHidden();
  });
});
