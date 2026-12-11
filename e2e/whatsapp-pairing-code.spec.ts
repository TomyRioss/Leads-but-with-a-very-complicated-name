import { expect, test, type Page, type Route } from "@playwright/test";

// Vincular WhatsApp con código de 8 caracteres (celular sin segundo dispositivo para el QR).
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni al worker.

const user = { id: "wa-e2e", email: "wa@example.com", name: "Wa", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-30T03:00:00.000Z" };
const business = {
  id: "biz-1", name: "Platorest", domain: "", summary: "Platorest vende a restaurantes.", location: "Bogotá", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
  markets: [{ country: "Colombia", region: "" }], businessTypes: ["Restaurantes"], channels: [], onboardingStep: "done",
};
const disconnected = { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 };

async function mockApi(page: Page, pairing: (route: Route) => Promise<void>) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((id) => localStorage.setItem(`leadta:onboarding-complete:${id}`, "1"), business.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, disconnected);
    if (pathname === "/api/integrations/whatsapp/pairing-code") return pairing(route);
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: business.id });
    return json(route, { error: "not_found" }, 404);
  });
}

test("VINCULAR WHATSAPP CON CÓDIGO: sin sesión el endpoint responde 401", async ({ request }) => {
  const response = await request.post("/api/integrations/whatsapp/pairing-code", { data: { phone: "5491155550000" } });
  expect(response.status()).toBe(401);
});

test("VINCULAR WHATSAPP CON CÓDIGO: en celular es el modo por defecto y muestra el código", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let body: unknown = null;
  await mockApi(page, async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ json: { code: "ABCD1234", expiresInSeconds: 60 } });
  });
  await page.goto("/integraciones");
  const card = page.locator("section.wa-card");
  await card.getByLabel("Tu número de WhatsApp").fill("+54 9 11 5555 0000");
  await card.getByRole("button", { name: "Obtener código" }).click();
  await expect(card.getByText("ABCD-1234")).toBeVisible();
  expect(body).toEqual({ phone: "5491155550000" });
  await expect(card.getByRole("button", { name: "Copiar código" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Generar otro código" })).toBeVisible();
  await expect(card.getByText(/El código vence en \d+ s/)).toBeVisible();
  await expect(card.getByText("Toca Vincular con el número de teléfono.")).toBeVisible();
});

test("VINCULAR WHATSAPP CON CÓDIGO: número inválido muestra error y no llama al endpoint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let calls = 0;
  await mockApi(page, async (route) => { calls += 1; await route.fulfill({ json: { code: "ABCD1234" } }); });
  await page.goto("/integraciones");
  const card = page.locator("section.wa-card");
  await card.getByLabel("Tu número de WhatsApp").fill("123");
  await card.getByRole("button", { name: "Obtener código" }).click();
  await expect(card.getByText("Escribe tu número con código de país (8 a 15 dígitos).")).toBeVisible();
  expect(calls).toBe(0);
});

test("VINCULAR WHATSAPP CON CÓDIGO: en desktop el QR es el modo por defecto y hay enlace 'Vincular con código'", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockApi(page, async (route) => { await route.fulfill({ json: { code: "ABCD1234" } }); });
  await page.goto("/integraciones");
  const card = page.locator("section.wa-card");
  await expect(card.getByRole("button", { name: "Conectar WhatsApp" })).toBeVisible();
  await card.getByRole("button", { name: "Vincular con código" }).click();
  await expect(card.getByLabel("Tu número de WhatsApp")).toBeVisible();
});
