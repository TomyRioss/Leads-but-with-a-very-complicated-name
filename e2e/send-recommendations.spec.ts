import { expect, test, type Page } from "@playwright/test";

// Enlace "Recomendaciones" del chat, a la derecha de "Canales": abre el modal de recomendaciones de envío.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA.
const user = { id: "meters-e2e", email: "meters@example.com", name: "Meters", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const defaultUsage = { whatsapp: { used: 0, limit: 100 }, gmail: { used: 0, limit: 40 }, ai: { used: 24, limit: 100 } };

async function openMeters(page: Page, width: number, usage = defaultUsage) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/lead-suite/chat/usage") return json(usage);
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  const quotas = page.locator(".ls-chat__quotas");
  await expect(quotas.locator(".ls-chat__quota-meter")).toHaveCount(3);
  return quotas;
}


for (const width of [1440, 390]) {
  test(`RECOMENDACIONES DE ENVIO a ${width}px: enlace, modal con WhatsApp y Gmail, cierra con Esc y X`, async ({ page }) => {
    const quotas = await openMeters(page, width);
    const link = quotas.getByRole("button", { name: "Recomendaciones" });
    await expect(link).toBeVisible();
    // A la derecha de "Canales", sin pill (sin borde ni fondo).
    const channels = await quotas.getByRole("button", { name: /Canales/ }).boundingBox();
    const linkBox = await link.boundingBox();
    expect(linkBox!.x).toBeGreaterThanOrEqual(channels!.x + channels!.width);
    expect(await link.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const dialog = page.getByRole("dialog", { name: "Recomendaciones de envío" });
    await link.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("recommendations-whatsapp")).toContainText("Máximo 45 mensajes por día por número");
    await expect(dialog.getByTestId("recommendations-whatsapp").getByRole("listitem")).toHaveCount(5);
    await expect(dialog.getByTestId("recommendations-gmail")).toContainText("Máximo unos 50 correos por día por cuenta");
    await expect(dialog.getByTestId("recommendations-gmail").getByRole("listitem")).toHaveCount(5);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await link.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cerrar" }).click();
    await expect(dialog).toBeHidden();
  });
}
