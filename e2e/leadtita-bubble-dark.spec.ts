import { expect, test } from "@playwright/test";

// Burbuja del usuario en Leadtita: texto legible en claro y oscuro (AA >= 4.5). API simulada, sin escrituras a prod.
const user = { id: "bubble-e2e", email: "bubble@example.com", name: "Bubble", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const SHOTS = process.env.BUBBLE_SHOTS_DIR;

const lum = (rgb: string) => {
  // color-mix() resuelve a "color(srgb r g b)" con canales 0..1; rgb() usa 0..255.
  const scale = rgb.startsWith("color(") ? 1 : 255;
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
    const c = Number(v) / scale;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

for (const theme of ["light", "dark"] as const) {
  test(`BURBUJA USUARIO LEADTITA: contraste AA en ${theme}`, async ({ page }) => {
    await page.addInitScript(([user, theme]) => {
      localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
      localStorage.setItem("leadta:leadtita-history-owner", user.id);
      localStorage.setItem("leadta:leadtita-leads-open", "0");
      localStorage.setItem("leadta-theme", theme);
    }, [user, theme] as const);
    await page.route(/\/api\//, (route) => {
      const path = new URL(route.request().url()).pathname;
      const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
      if (path === "/api/lead-suite/chat") return;
      if (path === "/api/auth/me") return json({ user });
      if (path === "/api/subscriptions") return json({ subscription: null });
      if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
      if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
      if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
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
    const bubble = page.locator(".ls-chat__bubble").first();
    await expect(bubble).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "light")).toBe(theme);
    const [fg, bg] = await bubble.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5);
    if (SHOTS) await bubble.locator("xpath=ancestor::*[contains(@class,'ls-chat__msg')][1]").screenshot({ path: `${SHOTS}/bubble-${theme}.png` });
  });
}
