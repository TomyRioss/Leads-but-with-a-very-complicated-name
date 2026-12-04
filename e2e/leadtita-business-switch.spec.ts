import { expect, test, type Page, type Route } from "@playwright/test";

// Leadtita por negocio: al cambiar de negocio activo (selector del sidebar) abre un chat nuevo y vacío del negocio elegido,
// descarta los lotes del negocio anterior (no vuelve a pedir /api/leads?batchId=) y el siguiente mensaje sale como conversación nueva.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA. Escrituras bloqueadas salvo el PATCH del selector y el chat.

const user = { id: "ltb-e2e", email: "ltb@example.com", name: "LTB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const A = "bizAAAAAAAAAAAA";
const B = "bizBBBBBBBBBBBB";
const BATCH_A = "batchAAAAAAAAAA1";
const business = (id: string, name: string) => ({ id, name, domain: `${name.toLowerCase()}.com`, summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" });
const businesses = [business(A, "Alfa"), business(B, "Beta")];

type ChatBody = { conversationId: string; messages: { role: string; content: string }[] };
type Mock = { active: string; chats: ChatBody[]; batchRequests: { batchId: string; business: string }[] };

async function mockApi(page: Page): Promise<Mock> {
  const state: Mock = { active: A, chats: [], batchRequests: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname === "/api/businesses/active" && request.method() === "PATCH") {
      state.active = (request.postDataJSON() as { businessId: string }).businessId;
      return json(route, { activeId: state.active });
    }
    if (pathname === "/api/lead-suite/chat" && request.method() === "POST") {
      const body = request.postDataJSON() as ChatBody;
      state.chats.push(body);
      const first = state.chats.length === 1;
      const result = {
        reply: first ? "Respuesta de Alfa" : "Respuesta de Beta",
        actions: first ? [{ type: "batch_result", kind: "search_businesses", batchId: BATCH_A, count: 1, charged: 1, tags: [], preview: [{ id: "lead1aaaaaaaaaa1", name: "Pizzería de Alfa", phone: "", whatsapp: "", email: "", socialProfiles: "" }] }] : [],
      };
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify(result)}\n\n` });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses, activeId: state.active });
    if (pathname === "/api/leads") {
      const batchId = url.searchParams.get("batchId") ?? "";
      state.batchRequests.push({ batchId, business: state.active });
      // El lote es de Alfa: con otro negocio activo el servidor responde 404 (como en producción).
      return state.active === A ? json(route, { leads: [{ id: "lead1aaaaaaaaaa1", name: "Pizzería de Alfa", batchId }] }) : json(route, { error: "not_found" }, 404);
    }
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/lead-suite/leads") return json(route, { items: [] });
    if (pathname === "/api/lead-suite/chat/message-models") return json(route, { items: [] });
    if (pathname === "/api/leadtita/conversations") return json(route, { conversations: [] });
    return json(route, {}, 404);
  });
  return state;
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });

test("CAMBIAR DE NEGOCIO EN LEADTITA: abre un chat nuevo y vacío del negocio elegido", async ({ page }) => {
  const state = await mockApi(page);
  await page.goto("/leadtita");
  const input = page.getByRole("textbox", { name: "Mensaje" });
  await input.fill("Buscame pizzerías");
  await input.press("Enter");
  await expect(page.getByText("Respuesta de Alfa")).toBeVisible();
  await expect.poll(() => state.batchRequests.length).toBeGreaterThan(0);
  const firstConversation = state.chats[0].conversationId;

  await nav(page).getByRole("button", { name: "Espacio de Trabajo: Alfa", exact: true }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: "Beta" }).click();

  // Chat vacío: ni el mensaje ni la respuesta ni la tarjeta del lote del negocio anterior.
  await expect(page.getByText("Respuesta de Alfa")).toHaveCount(0);
  await expect(page.getByText("Buscame pizzerías")).toHaveCount(0);
  await expect(page.getByText("Pizzería de Alfa")).toHaveCount(0);
  const requestsAfterSwitch = state.batchRequests.length;

  await input.fill("Hola Beta");
  await input.press("Enter");
  await expect(page.getByText("Respuesta de Beta")).toBeVisible();
  // El mensaje sale como conversación nueva, solo con lo escrito en el negocio nuevo, y no se vuelve a pedir el lote viejo.
  expect(state.chats).toHaveLength(2);
  expect(state.chats[1].conversationId).not.toBe(firstConversation);
  expect(state.chats[1].messages.map((message) => message.content)).toEqual(["Hola Beta"]);
  expect(state.batchRequests.length).toBe(requestsAfterSwitch);
});
