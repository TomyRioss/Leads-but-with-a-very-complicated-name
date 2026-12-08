import { expect, test, type Page, type Route } from "@playwright/test";

// Privacidad: el chat de Leadtita de una cuenta nunca se muestra en otra.
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni a la IA.

const userA = { id: "acctAAAAAAAAAAA", email: "a@example.com", name: "Ana", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const userB = { id: "acctBBBBBBBBBBB", email: "b@example.com", name: "Beto", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const SECRET_A = "Mensaje privado de la cuenta A: Mandar todos";
const CONVERSATION_A = { id: "convA1", title: "Chat de A", updatedAt: Date.now(), messages: [{ id: 1, role: "user", content: "hola desde A" }, { id: 2, role: "assistant", content: SECRET_A }], extra: { cards: {}, results: {}, leadPains: {} } };

async function mockApi(page: Page, session: { current: typeof userA | typeof userB | null }) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    if (pathname === "/api/auth/me") return json(route, { user: session.current });
    if (pathname === "/api/leadtita/conversations") return json(route, method === "GET" ? { conversations: session.current === userA ? [{ id: CONVERSATION_A.id, title: CONVERSATION_A.title, updatedAt: CONVERSATION_A.updatedAt }] : [] } : { ok: true });
    if (pathname.startsWith("/api/leadtita/conversations/")) return session.current === userA ? json(route, { conversation: CONVERSATION_A }) : json(route, { error: "not_found" }, 404);
    if (method !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "x@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/lead-suite/chat/message-models") return json(route, { items: [] });
    if (pathname === "/api/lead-suite/leads") return json(route, { items: [] });
    if (pathname === "/api/scheduled") return json(route, { items: [] });
    return json(route, {}, 404);
  });
}

async function seedA(page: Page) {
  await page.addInitScript(({ id, conversation }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("leadta:leadtita-history-owner", id);
    localStorage.setItem(`leadta:leadtita-history:${id}`, JSON.stringify({ activeId: conversation.id, conversations: [conversation] }));
    localStorage.setItem("leadta:channel-setup-hidden", "1");
  }, { id: userA.id, conversation: CONVERSATION_A });
}

test("LEADTITA PRIVACIDAD: la cuenta A ve su chat guardado (control)", async ({ page }) => {
  await mockApi(page, { current: userA });
  await seedA(page);
  await page.goto("/leadtita");
  await expect(page.getByText(SECRET_A)).toBeVisible();
});

test("LEADTITA PRIVACIDAD: al cargar con la cuenta B, no aparece el chat de A", async ({ page }) => {
  await mockApi(page, { current: userB });
  await seedA(page);
  await page.goto("/leadtita");
  await expect(page.getByLabel("Mensaje", { exact: true })).toBeVisible();
  await expect(page.getByText(SECRET_A)).toHaveCount(0);
});

test("LEADTITA PRIVACIDAD: cambiar de cuenta con la pestaña abierta vacía el chat de A", async ({ page }) => {
  const session = { current: userA as typeof userA | typeof userB | null };
  await mockApi(page, session);
  await seedA(page);
  await page.goto("/leadtita");
  await expect(page.getByText(SECRET_A)).toBeVisible();
  // Otra pestaña cerró sesión y entró con B: esta pestaña se entera al revalidar la sesión.
  session.current = userB;
  await page.evaluate(() => window.dispatchEvent(new Event("leadta:active-business-changed")));
  await expect(page.getByText(userB.email)).toBeVisible();
  await expect(page.getByText(SECRET_A)).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("leadta:leadtita-history:acctAAAAAAAAAAA")))).toEqual([]);
});

test("LEADTITA PRIVACIDAD: cerrar sesión con la pestaña abierta vacía el chat de A", async ({ page }) => {
  const session = { current: userA as typeof userA | typeof userB | null };
  await mockApi(page, session);
  await seedA(page);
  await page.goto("/leadtita");
  await expect(page.getByText(SECRET_A)).toBeVisible();
  session.current = null;
  await page.evaluate(() => window.dispatchEvent(new Event("leadta:active-business-changed")));
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(SECRET_A)).toHaveCount(0);
});
