import { expect, test, type Page, type Route } from "@playwright/test";

// Leadtita (chat) y panel Lead Suite comparten caché SWR (lib/client/use-swr.ts):
// - confirmar un envío / contacto en el chat invalida el panel, que se revalida al instante;
// - los modelos de mensaje se piden una sola vez por carga (chat y panel usan messageModelsQuery).
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni a la IA.

const user = { id: "inv-e2e", email: "inv@example.com", name: "Inv", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const TOKEN = "invalidate-token-e2e";
const action = { type: "pending_change", token: TOKEN, change: { kind: "send_email", leadName: "Café Central", data: {}, extra: { to: "contacto@cafecentral.com", subject: "Propuesta", body: "Hola, les propongo una mejora.", proposalId: "prop-inv-1" } } };

async function mockApi(page: Page) {
  const calls = { chat: 0, confirm: 0, models: 0, leads: [] as string[] };
  await page.addInitScript((id) => {
    localStorage.setItem("leadta:leadtita-history-owner", id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-permission", "ask");
    localStorage.setItem("leadta:leadtita-leads-open", "1");
  }, user.id);
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    const method = request.method();
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      calls.chat += 1;
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify({ reply: "Confirmá el envío.", actions: [action] })}\n\n` });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      calls.confirm += 1;
      return json(route, { result: { leadName: "Café Central", summary: { delivered: 1, charged: 0 } } });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(route, method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "inv@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/lead-suite/chat/message-models") { calls.models += 1; return json(route, { items: [] }); }
    if (pathname === "/api/lead-suite/leads") {
      calls.leads.push(url.search);
      return json(route, { items: [{ id: "invleadAAAAAAAA", name: "Café Central", category: "Bar", city: "Cali", contactStatus: "not_contacted" }] });
    }
    if (pathname === "/api/scheduled") return json(route, { items: [] });
    return json(route, {}, 404);
  });
  return calls;
}

test("LEADTITA CHAT: confirmar un envío revalida el panel Lead Suite al instante", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/leadtita");
  const sidebar = page.locator("#leads-sidebar");
  await expect(sidebar).toContainText("Café Central");
  await page.waitForTimeout(500);
  const before = calls.leads.filter((search) => search.includes("view=saved")).length;
  expect(before).toBeGreaterThan(0);

  const composer = page.getByLabel("Mensaje", { exact: true });
  await composer.fill("Mandale un correo a Café Central");
  await composer.press("Enter");
  const card = page.getByRole("article", { name: "Enviar correo a Café Central" });
  await card.getByRole("button", { name: "Confirmar" }).click();
  await expect(card.getByText("Confirmado")).toBeVisible();
  expect(calls.confirm).toBe(1);
  // La vista abierta del panel se vuelve a pedir tras la confirmación.
  await expect.poll(() => calls.leads.filter((search) => search.includes("view=saved")).length).toBeGreaterThan(before);
});

test("LEADTITA CHAT: los modelos de mensaje se piden una sola vez por carga (compartidos con el panel)", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/leadtita");
  await expect(page.locator("#leads-sidebar")).toContainText("Café Central");
  await page.waitForTimeout(1500);
  expect(calls.models).toBe(1);
});
