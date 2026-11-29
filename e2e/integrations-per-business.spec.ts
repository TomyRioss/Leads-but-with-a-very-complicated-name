import { expect, test, type Page, type Route } from "@playwright/test";

// WhatsApp y Gmail por negocio: /integraciones y el paso 5 del onboarding hablan del negocio activo.
// Sin sesión se prueba el bloqueo; con sesión, todo /api/* se simula en el navegador (nada llega a PocketBase de producción).

const user = { id: "int-e2e", email: "int@example.com", name: "Int", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-03T03:00:00.000Z" };

function makeBusiness(id: string, name: string, step = "done") {
  return {
    id, name, domain: "", summary: `${name} vende a restaurantes.`, location: "Bogotá", country: "Colombia",
    headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
    markets: [{ country: "Colombia", region: "" }], businessTypes: ["Restaurantes"], channels: [], onboardingStep: step,
  };
}

/** Mock de /api/*: dos negocios; cuenta los GET de estado de Google y WhatsApp para ver que se recargan al cambiar de negocio. */
async function mockApi(page: Page, step = "done") {
  const businesses = [makeBusiness("biz-1", "Platorest", step), makeBusiness("biz-2", "Cafetal", step)];
  let activeId = "biz-1";
  const calls = { google: 0, whatsapp: 0 };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") {
      calls.google += 1;
      return json(route, { configured: true, connected: false, email: "", files: [], fullAccess: false, features: { drive: false, gmail: false, calendar: false } });
    }
    if (pathname === "/api/integrations/whatsapp/status") {
      calls.whatsapp += 1;
      return json(route, { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    }
    if (pathname === "/api/businesses" && method === "GET") return json(route, { businesses, activeId });
    if (pathname === "/api/businesses/active" && method === "PATCH") {
      activeId = (request.postDataJSON() as { businessId: string }).businessId;
      return json(route, { activeId });
    }
    if (pathname === "/api/onboarding/pending") return json(route, { businessId: "" });
    const match = pathname.match(/^\/api\/onboarding\/([^/]+)$/);
    if (match && method === "GET") return json(route, { business: businesses.find((b) => b.id === decodeURIComponent(match[1])) });
    return json(route, { error: "not_found" }, 404);
  });
  return calls;
}

test.describe("sin sesión", () => {
  test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): /integraciones sin sesión sale de la página", async ({ page }) => {
    await page.goto("/integraciones");
    await expect(page).not.toHaveURL(/\/integraciones/);
  });

  test("COMPLETAR ONBOARDING DE UN NEGOCIO: /onboarding sin sesión va a login", async ({ page }) => {
    await page.goto("/onboarding?business=biz-1");
    await expect(page).toHaveURL(/\/login/);
  });
});

test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): muestra los canales del negocio activo y recarga al cambiarlo", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/integraciones");
  const heading = page.getByTestId("integrations-business");
  await expect(heading).toHaveText("Canales de Platorest");
  await expect(page.getByText("Cada negocio conecta su propio WhatsApp y Gmail.", { exact: false })).toBeVisible();
  await expect.poll(() => calls.whatsapp).toBeGreaterThan(0);
  const before = { ...calls };

  await page.getByRole("button", { name: /Negocio activo: Platorest/ }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: "Cafetal", exact: true }).click();
  await expect(heading).toHaveText("Canales de Cafetal");
  // Las tarjetas se vuelven a montar: estado de Google y WhatsApp pedido de nuevo para el negocio nuevo.
  await expect.poll(() => calls.google).toBeGreaterThan(before.google);
  await expect.poll(() => calls.whatsapp).toBeGreaterThan(before.whatsapp);
});

test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): en inglés", async ({ page }) => {
  await mockApi(page);
  await page.goto("/en/integraciones");
  await expect(page.getByTestId("integrations-business")).toHaveText("Platorest channels");
  await expect(page.getByText("Each business connects its own WhatsApp and Gmail.", { exact: false })).toBeVisible();
});

test("COMPLETAR ONBOARDING DE UN NEGOCIO: el paso 5 conecta canales para este negocio", async ({ page }) => {
  await mockApi(page, "channels");
  await page.goto("/onboarding?business=biz-1");
  await expect(page.getByRole("heading", { name: "¿Por dónde contactamos a tus clientes?" })).toBeVisible();
  await expect(page.getByText("WhatsApp y Gmail se conectan para este negocio", { exact: false })).toBeVisible();
  await expect(page.getByText("con este negocio activo", { exact: false })).toBeVisible();
});

test("COMPLETAR ONBOARDING DE UN NEGOCIO: paso 5 en inglés", async ({ page }) => {
  await mockApi(page, "channels");
  await page.goto("/en/onboarding?business=biz-1");
  await expect(page.getByText("WhatsApp and Gmail are connected for this business", { exact: false })).toBeVisible();
});
