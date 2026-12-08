import { expect, test, type Page, type Route } from "@playwright/test";

// Leadtita > Canales como VENDEDOR: cuenta activa por canal (Mi cuenta / Cuenta del negocio) y medidores de enviados hoy por número/cuenta y topes del vendedor.
// Todo /api/* se simula: nada llega al PocketBase de producción ni se envía nada.

const BIZ = "b12345678901234";
const user = { id: "seller-e2e", email: "vende@example.com", name: "Ana", credits: 0, role: "user", kind: "member", access: "ok", trialEndsAt: "" };
const SHOTS = process.env.SELLER_ACCOUNTS_SHOTS;

type Channel = { businessEnabled: boolean; businessConnected: boolean; ownConnected: boolean; selection: "own" | "business" | null; effective: "own" | "business" | null };
type Setup = { email: Channel; whatsapp: Channel };

async function mockApi(page: Page, setup: Setup) {
  const selections: unknown[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((userId) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
  }, user.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname.startsWith("/api/leadtita/conversations")) return json(route, request.method() === "GET" ? { conversations: [] } : { ok: true });
    if (pathname === "/api/integrations/accounts" && request.method() === "PATCH") {
      const body = JSON.parse(request.postData() ?? "{}") as { channel: "email" | "whatsapp"; account: "own" | "business" };
      selections.push(body);
      const channel = setup[body.channel];
      channel.selection = body.account;
      channel.effective = body.account;
      return json(route, { selection: body.account });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user, memberships: [{ businessId: BIZ, businessName: "Mi negocio", role: "seller" }] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/lead-suite/chat/usage") return json(route, { whatsapp: { used: 0, limit: 100 }, gmail: { used: 0, limit: 750, period: "month" }, ai: null, send: { email: { business: { today: 3, cap: 0 }, own: { today: 3 }, seller: null }, whatsapp: { business: { today: 30, cap: 50 }, own: null, seller: { today: 4, month: 40, dailyCap: 10, monthlyCap: 100 } } } });
    if (pathname === "/api/businesses") return json(route, { businesses: [{ id: BIZ, name: "Mi negocio", domain: "example.com" }], activeId: BIZ });
    if (pathname === "/api/integrations/accounts") return json(route, { businessId: BIZ, role: "seller", channels: setup });
    // Sin ?account=own: el status del negocio activo (número / Gmail del dueño); con ?account=own: el del vendedor.
    if (pathname === "/api/integrations/whatsapp/status") {
      const own = searchParams.get("account") === "own";
      const connected = own ? setup.whatsapp.ownConnected : setup.whatsapp.businessConnected;
      return json(route, { configured: true, status: connected ? "connected" : "disconnected", qrDataUrl: null, phone: connected && !own ? "5491122334567" : null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    }
    if (pathname === "/api/integrations/google/status") {
      const own = searchParams.get("account") === "own";
      const connected = own ? setup.email.ownConnected : setup.email.businessConnected;
      return json(route, { configured: true, connected, email: connected ? (own ? "ana.vende@gmail.com" : "ventas@negocio.com") : "", files: [], features: { drive: false, gmail: connected } });
    }
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json(route, { items: [] });
    return json(route, {}, 404);
  });
  return selections;
}

const channel = (patch: Partial<Channel> = {}): Channel => ({ businessEnabled: false, businessConnected: true, ownConnected: false, selection: null, effective: null, ...patch });
const openChannels = async (page: Page) => {
  await page.goto("/leadtita");
  await page.getByRole("button", { name: /Canales/ }).click();
  await expect(page.getByTestId("seller-accounts")).toBeVisible();
};

test.use({ viewport: { width: 1280, height: 900 } });

test("VENDEDOR: con el toggle del dueño apagado solo ve Mi cuenta y puede conectar la suya", async ({ page }) => {
  await mockApi(page, { email: channel(), whatsapp: channel() });
  await openChannels(page);
  const gmail = page.getByRole("region", { name: "Gmail" });
  await expect(gmail.getByRole("radio", { name: "Mi cuenta" })).toBeVisible();
  await expect(gmail.getByRole("radio", { name: "Cuenta del negocio" })).toHaveCount(0);
  await expect(gmail).toContainText("El dueño del negocio no habilitó su cuenta para vendedores");
  await expect(gmail.getByTestId("seller-business-gmail")).toHaveCount(0);
  await expect(gmail.getByRole("link", { name: "Conectar" })).toHaveAttribute("href", /\/api\/integrations\/google\/connect\?.*account=own/);
  if (SHOTS) await page.getByRole("dialog").screenshot({ path: `${SHOTS}/seller-popover-off.png` });
});

test("VENDEDOR: con el toggle encendido y el negocio conectado elige Cuenta del negocio y se guarda", async ({ page }) => {
  const selections = await mockApi(page, {
    email: channel({ businessEnabled: true, ownConnected: true, selection: "own", effective: "own" }),
    whatsapp: channel({ businessEnabled: true, businessConnected: true, effective: "business" }),
  });
  await openChannels(page);
  const gmail = page.getByRole("region", { name: "Gmail" });
  await expect(gmail.getByRole("radio", { name: "Mi cuenta" })).toHaveAttribute("aria-checked", "true");
  await expect(gmail.getByRole("radio", { name: "Cuenta del negocio" })).toHaveAttribute("aria-checked", "false");
  await expect(gmail).toContainText("Mi cuenta conectada · ana.vende@gmail.com");
  await gmail.getByRole("radio", { name: "Cuenta del negocio" }).click();
  await expect(gmail.getByRole("radio", { name: "Cuenta del negocio" })).toHaveAttribute("aria-checked", "true");
  expect(selections).toEqual([{ channel: "email", account: "business" }]);
  // WhatsApp: automático sin cuenta propia = la del negocio habilitada.
  const wa = page.getByRole("region", { name: "WhatsApp" });
  await expect(wa.getByRole("radio", { name: "Cuenta del negocio" })).toHaveAttribute("aria-checked", "true");
  if (SHOTS) await page.getByRole("dialog").screenshot({ path: `${SHOTS}/seller-popover-on.png` });
});

test("VENDEDOR: con Cuenta del negocio elegida ve que la del negocio está conectada (número enmascarado y Gmail del negocio)", async ({ page }) => {
  await mockApi(page, {
    email: channel({ businessEnabled: true, businessConnected: true, selection: "business", effective: "business" }),
    whatsapp: channel({ businessEnabled: true, businessConnected: true, selection: "business", effective: "business" }),
  });
  await openChannels(page);
  const wa = page.getByRole("region", { name: "WhatsApp" });
  await expect(wa.getByRole("radio", { name: "Cuenta del negocio" })).toHaveAttribute("aria-checked", "true");
  await expect(wa.getByTestId("seller-business-whatsapp")).toHaveText("Cuenta del negocio conectada · •••• 4567");
  await expect(wa).not.toContainText("Sin cuenta");
  const gmail = page.getByRole("region", { name: "Gmail" });
  await expect(gmail.getByRole("radio", { name: "Cuenta del negocio" })).toHaveAttribute("aria-checked", "true");
  await expect(gmail.getByTestId("seller-business-gmail")).toHaveText("Cuenta del negocio conectada · ventas@negocio.com");
  // La cuenta propia sigue visible (sin conectar) para poder vincularla.
  await expect(gmail).toContainText("Mi cuenta sin conectar");
  if (SHOTS) await page.getByRole("dialog").screenshot({ path: `${SHOTS}/seller-popover-business.png` });
});

test("VENDEDOR: el medidor muestra enviados hoy por número/cuenta del negocio y sus topes junto al mensual sin reemplazarlo", async ({ page }) => {
  await mockApi(page, { email: channel({ ownConnected: true, effective: "own" }), whatsapp: channel() });
  await page.goto("/leadtita");
  const quotas = page.locator(".ls-chat__quotas");
  await expect(quotas).toContainText("0/750 este mes");
  // Todo el equipo en el número del negocio (con su máximo diario) y los topes propios del vendedor con su uso.
  await expect(quotas).toContainText("Número del negocio: 30 de 50 hoy");
  await expect(quotas).toContainText("Tu tope diario: 4 de 10");
  await expect(quotas).toContainText("Tu tope mensual: 40 de 100");
  await expect(quotas).toContainText("Cuenta del negocio: 3 hoy");
  await expect(quotas).toContainText("Tu cuenta: 3 hoy");
  if (SHOTS) await quotas.screenshot({ path: `${SHOTS}/seller-quota-today.png` });
});
