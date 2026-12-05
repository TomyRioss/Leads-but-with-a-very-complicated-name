import { expect, test } from "@playwright/test";

const user = { id: "gmail-exp-e2e", email: "gmail-exp@example.com", name: "E2E", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const SHOTS = process.env.GMAIL_EXP_SHOTS;

test("Gmail no muestra aviso experimental en el medidor ni en Canales", async ({ page }) => {
  await page.addInitScript((userId) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
  }, user.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname.startsWith("/api/leadtita/conversations")) return json(request.method() === "GET" ? { conversations: [] } : { ok: true });
    if (request.method() !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/lead-suite/chat/usage") return json({ whatsapp: { used: 0, limit: 100 }, gmail: { used: 0, limit: 40 }, ai: null });
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "disconnected", qrDataUrl: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: false, files: [], features: { drive: false, gmail: false } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  await expect(page.locator(".ls-chat__quotas")).toBeVisible();
  await expect(page.getByTestId("gmail-experimental-meter")).toHaveCount(0);
  if (SHOTS) await page.locator(".ls-chat__quotas").screenshot({ path: `${SHOTS}/gmail-meter.png` });
  await page.getByRole("button", { name: /Canales/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Gmail");
  await expect(page.getByTestId("gmail-experimental-popover")).toHaveCount(0);
  // Canales solo conecta/desconecta: sin canal preferido (ni selección, ni "Sin canal preferido").
  await expect(page.getByRole("dialog")).toContainText("Conectá tus canales de venta.");
  await expect(page.getByRole("dialog").locator("[aria-pressed]")).toHaveCount(0);
  await expect(page.getByRole("dialog").getByText("Sin canal preferido")).toHaveCount(0);
  await expect(page.getByRole("dialog").getByRole("button", { name: "Conectar" })).toHaveCount(2);
  await expect(page.getByText("Experimental, todavía en desarrollo.")).toHaveCount(0);
  if (SHOTS) await page.getByRole("dialog").screenshot({ path: `${SHOTS}/gmail-popover.png` });
});

test("Canales sigue visible si la API de uso falla", async ({ page }) => {
  await page.addInitScript((userId) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
  }, user.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname.startsWith("/api/leadtita/conversations")) return json(request.method() === "GET" ? { conversations: [] } : { ok: true });
    if (request.method() !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/lead-suite/chat/usage") return json({ error: "boom" }, 500);
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "disconnected", qrDataUrl: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: false, files: [], features: { drive: false, gmail: false } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  await expect(page.getByRole("button", { name: /Canales/ })).toBeVisible();
  await expect(page.locator(".ls-chat__quota-meter")).toHaveCount(0);
});
