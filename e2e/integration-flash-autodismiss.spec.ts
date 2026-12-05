import { expect, test, type Route } from "@playwright/test";

// Aviso del resultado del OAuth de Google: se muestra una vez y desaparece solo (~4 s). /api/* simulado.

const user = { id: "flash-e2e", email: "flash@example.com", name: "Flash", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-30T03:00:00.000Z" };
const business = {
  id: "biz-1", name: "Platorest", domain: "", summary: "Platorest vende a restaurantes.", location: "Bogotá", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
  markets: [{ country: "Colombia", region: "" }], businessTypes: ["Restaurantes"], channels: [], onboardingStep: "done",
};

const flashCookie = (status: string) =>
  Buffer.from(JSON.stringify({ provider: "google", status, feature: "gmail" })).toString("base64url");

async function mockApi(page: import("@playwright/test").Page) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "a@b.co", files: [], features: { drive: false, gmail: true } });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: business.id });
    return json(route, { error: "not_found" }, 404);
  });
}

for (const [status, text] of [["connected", "Listo: Google quedó conectado."], ["denied", null]] as const) {
  test(`CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): el aviso "${status}" desaparece solo y no reaparece al recargar`, async ({ page, context, baseURL }) => {
    await mockApi(page);
    await context.addCookies([{ name: "leadta_integration_flash", value: flashCookie(status), url: baseURL! }]);
    await page.goto("/integraciones");
    const notice = page.locator(".integrations-notice");
    await expect(notice).toBeVisible();
    if (text) await expect(notice).toHaveText(text);
    const shownAt = Date.now();
    await expect(notice).toBeHidden({ timeout: 8000 });
    const visibleMs = Date.now() - shownAt;
    expect(visibleMs).toBeGreaterThan(2500);
    expect(visibleMs).toBeLessThan(6500);
    await page.reload();
    await expect(page.getByTestId("integrations-business")).toBeVisible();
    await expect(page.locator(".integrations-notice")).toHaveCount(0);
  });
}
