import { expect, test, type Page, type Route } from "@playwright/test";

// Tarjeta de WhatsApp: mientras carga el estado no debe verse "No pudimos revisar tu WhatsApp."
// (en dev, StrictMode monta dos veces y la 1ª request abortada se mostraba como error de carga).
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción.

const user = { id: "wa-e2e", email: "wa@example.com", name: "Wa", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-30T03:00:00.000Z" };
const business = {
  id: "biz-1", name: "Platorest", domain: "", summary: "Platorest vende a restaurantes.", location: "Bogotá", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
  markets: [{ country: "Colombia", region: "" }], businessTypes: ["Restaurantes"], channels: [], onboardingStep: "done",
};

const STATUS_DELAY_MS = 2500;

async function mockApi(page: Page, whatsappStatus: (route: Route) => Promise<void>) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/integrations/whatsapp/status") return whatsappStatus(route);
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: business.id });
    return json(route, { error: "not_found" }, 404);
  });
}

const disconnected = { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 };

test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): la tarjeta de WhatsApp no muestra error mientras carga el estado", async ({ page }) => {
  // Un observer registra si el error llegó a pintarse alguna vez (el flash dura solo hasta que responde la 2ª request).
  await page.addInitScript(() => {
    const w = window as unknown as { __waErrorSeen: boolean };
    w.__waErrorSeen = false;
    new MutationObserver(() => {
      if (document.querySelector(".wa-card .gdrive-error")) w.__waErrorSeen = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await mockApi(page, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, STATUS_DELAY_MS));
    await route.fulfill({ json: disconnected }).catch(() => undefined);
  });
  await page.goto("/integraciones");
  const card = page.locator("section.wa-card");
  await expect(card.getByRole("button", { name: "Conectar WhatsApp" })).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { __waErrorSeen: boolean }).__waErrorSeen)).toBe(false);
});

test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): si el estado falla de verdad, la tarjeta ofrece Reintentar", async ({ page }) => {
  let calls = 0;
  // Primeros pasos del sidebar ya completos: no pide el status y no se come las respuestas con error de la tarjeta.
  await page.addInitScript((id) => localStorage.setItem(`leadta:onboarding-complete:${id}`, "1"), business.id);
  await mockApi(page, async (route) => {
    calls += 1;
    if (calls <= 2) return route.fulfill({ status: 500, json: { error: "boom" } });
    return route.fulfill({ json: disconnected });
  });
  await page.goto("/integraciones");
  const card = page.locator("section.wa-card");
  await expect(card.getByText("No pudimos revisar tu WhatsApp.")).toBeVisible();
  await card.getByRole("button", { name: "Reintentar" }).click();
  await expect(card.getByRole("button", { name: "Conectar WhatsApp" })).toBeVisible();
});
