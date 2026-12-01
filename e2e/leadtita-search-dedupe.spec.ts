import { expect, test, type Page, type Route } from "@playwright/test";

// Leadtita: al confirmar una búsqueda, si el server omitió leads que el usuario ya tenía (summary.skippedOwned), el chat lo avisa.
// Todo /api/* se simula en el navegador: ninguna búsqueda real, ningún crédito cobrado. Escrituras no simuladas: 403.

const user = { id: "dedupe-chat-e2e", email: "dedupe-chat@example.com", name: "Dedupe", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const TOKEN = "search-token-e2e";
const actions = [
  { type: "pending_change", token: TOKEN, change: { kind: "search_businesses", leadName: "", data: {}, extra: { keywords: "cafeterías", count: 5, country: "Argentina", credits: 5 } } },
];

async function mockApi(page: Page, summary: Record<string, unknown>) {
  const confirms: Record<string, unknown>[] = [];
  await page.addInitScript((id) => {
    localStorage.setItem("leadta:leadtita-history-owner", id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-permission", "ask");
  }, user.id);
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      const body = `event: complete\ndata: ${JSON.stringify({ reply: "¿Confirmás la búsqueda?", actions })}\n\n`;
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      confirms.push(request.postDataJSON());
      return json(route, { result: { leadName: "", summary } });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(route, method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json(route, { items: [] });
    return json(route, {}, 404);
  });
  return confirms;
}

async function confirmSearch(page: Page) {
  await page.goto("/leadtita");
  await page.getByLabel("Mensaje", { exact: true }).fill("Buscame 5 cafeterías en Argentina");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  const card = page.locator('[data-onboarding="leadtita-search"]');
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /Confirmar|Buscar/ }).last().click();
  await expect(card.getByText("Confirmado")).toBeVisible();
}

const preview = [{ id: "", name: "Café Uno", phone: "", whatsapp: "", email: "", socialProfiles: "" }];

test("LEADTITA BUSCAR NEGOCIOS: avisa los leads repetidos que se omitieron y no se cobraron", async ({ page }) => {
  const confirms = await mockApi(page, { batchId: "bx", delivered: 3, charged: 3, preview, missing: 2, skippedOwned: 2 });
  await confirmSearch(page);
  const notice = page.getByText("Se omitieron 2 leads que ya tenías de búsquedas anteriores (no se cobraron).");
  await expect(notice).toBeVisible();
  expect(confirms).toHaveLength(1);
  if (process.env.DEDUPE_SHOTS) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await notice.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.DEDUPE_SHOTS}/leadtita-aviso-${width}.png` });
    }
  }
});

test("LEADTITA BUSCAR NEGOCIOS: sin repetidos no muestra el aviso", async ({ page }) => {
  await mockApi(page, { batchId: "bx", delivered: 5, charged: 5, preview });
  await confirmSearch(page);
  await expect(page.getByText(/Listo: 5 leads entregados/)).toBeVisible();
  await expect(page.getByText(/ya tenías de búsquedas anteriores/)).toHaveCount(0);
});
