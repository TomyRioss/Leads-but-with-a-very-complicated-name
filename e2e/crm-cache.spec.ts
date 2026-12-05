import { expect, test, type Page } from "@playwright/test";

// Caché del CRM (/crm): stale-while-revalidate sobre lib/client/use-swr.ts (memoria + sessionStorage, aislada por usuario y negocio activo).
// Con sesión, todo /api/* se simula en el navegador (nada llega a PocketBase de producción); los tests de bloqueo sin sesión solo leen el 401.
const STAGES = ["not_contacted", "contacted", "replied", "meeting", "won", "lost"];
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const userOf = (id: string) => ({ id, email: `${id}@example.com`, name: id, credits: 50, role: "user", access: "ok", trialEndsAt: "" });
const contact = (id: string, name: string, stage = "not_contacted") => ({ id, name, phone: `+57 300 ${id.slice(-4)}`, category: "Cafetería", stage, listId: "", lastActivityAt: null, lastChannel: "", lastStatus: "", activityCount: 0, sellerId: "", sellerName: "" });

type State = { user: ReturnType<typeof userOf>; contacts: ReturnType<typeof contact>[]; delay: number; detailDelay: number; calls: string[]; detailCalls: string[]; patches: unknown[] };

async function mock(page: Page, init: Partial<State> = {}) {
  const state: State = { user: userOf("u1"), contacts: [contact("lead00000000001", "Café Uno"), contact("lead00000000002", "Café Dos", "contacted")], delay: 0, detailDelay: 0, calls: [], detailCalls: [], patches: [], ...init };
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, state.user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: state.user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: "b1" } }));
  await page.route(/\/api\/crm(\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/crm" && request.method() === "GET") {
      state.calls.push(url.search);
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
      const base = { businessId: "b1", mode: "mine", canUnify: false, lists: [] };
      const mine = state.contacts;
      if (url.searchParams.get("board") === "1") {
        const column = (name: string) => { const items = mine.filter((item) => item.stage === name); return { items, page: 1, totalPages: 1, totalItems: items.length }; };
        return route.fulfill({ json: { ...base, columns: Object.fromEntries(STAGES.map((name) => [name, column(name)])) } });
      }
      return route.fulfill({ json: { ...base, items: mine, page: 1, totalPages: 1, totalItems: mine.length } });
    }
    const detail = url.pathname.match(/^\/api\/crm\/([a-z0-9]+)$/i);
    if (detail && request.method() === "GET") {
      state.detailCalls.push(detail[1]);
      if (state.detailDelay) await new Promise((resolve) => setTimeout(resolve, state.detailDelay));
      const found = state.contacts.find((item) => item.id === detail[1]);
      if (!found) return route.fulfill({ status: 404, json: { error: "not_found" } });
      return route.fulfill({ json: { contact: { ...found, email: "", website: "", address: "", fields: [], created: "2026-11-20T10:00:00.000Z", updated: "2026-11-21T10:00:00.000Z" }, notes: [], activity: [], counters: { activity: 0, messages: 0, calls: 0, notes: 0 } } });
    }
    if (detail && request.method() === "PATCH") {
      const body = request.postDataJSON() as { stage?: string };
      state.patches.push({ id: detail[1], body });
      const found = state.contacts.find((item) => item.id === detail[1]);
      if (found && body.stage) found.stage = body.stage;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return state;
}

test.describe("CRM caché sin sesión", () => {
  test("el tablero kanban (?board=1) y la lista responden 401", async ({ request }) => {
    expect((await request.get("/api/crm?mode=mine&board=1")).status()).toBe(401);
    expect((await request.get("/api/crm?mode=unified&board=1&list=general")).status()).toBe(401);
    expect((await request.get("/api/crm?mode=mine&page=1")).status()).toBe(401);
  });
});

test.describe("CRM caché con sesión simulada", () => {
  test("recargar muestra la lista al instante desde la caché mientras revalida en segundo plano", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr")).toHaveCount(2);
    expect(state.calls).toHaveLength(1); // un solo pedido: sin /api/crm?meta=1 aparte
    // Ahora el servidor tarda 4 s: lo que se ve antes de eso salió de la caché, no de la red.
    state.delay = 4000;
    state.calls.length = 0;
    const started = Date.now();
    await page.reload();
    await expect(page.locator("tbody tr")).toHaveCount(2, { timeout: 3000 });
    expect(Date.now() - started).toBeLessThan(3500);
    await expect.poll(() => state.calls.length).toBe(1); // revalidó en fondo
  });

  test("kanban: todas las columnas llegan en UN pedido y volver a la lista o al kanban no repite pedidos", async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 900 });
    const state = await mock(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr")).toHaveCount(2);
    state.calls.length = 0;
    await page.getByRole("button", { name: "Kanban" }).click();
    await expect(page.locator('[data-stage-column="contacted"] [data-contact-id]')).toHaveCount(1);
    await expect(page.locator('[data-stage-column="not_contacted"] [data-contact-id]')).toHaveCount(1);
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toContain("board=1");
    // Ida y vuelta entre vistas dentro de la ventana de frescura: se ve al instante y no se vuelve a pedir.
    state.calls.length = 0;
    state.delay = 4000;
    await page.getByRole("button", { name: "Lista", exact: true }).click();
    await expect(page.locator("tbody tr")).toHaveCount(2, { timeout: 1500 });
    await page.getByRole("button", { name: "Kanban" }).click();
    await expect(page.locator('[data-stage-column="contacted"] [data-contact-id]')).toHaveCount(1, { timeout: 1500 });
    expect(state.calls).toHaveLength(0);
  });

  test("arrastrar una tarjeta es optimista, hace PATCH e invalida: el tablero se vuelve a pedir", async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 900 });
    const state = await mock(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Kanban" }).click();
    const card = page.locator('[data-stage-column="not_contacted"] [data-contact-id]');
    await expect(card).toHaveCount(1);
    state.calls.length = 0;
    await card.dragTo(page.locator('[data-stage-column="won"]'));
    await expect(page.locator('[data-stage-column="won"] [data-contact-id="lead00000000001"]')).toBeVisible();
    await expect.poll(() => state.patches.length).toBe(1);
    await expect.poll(() => state.calls.length).toBeGreaterThanOrEqual(1); // revalidó tras la mutación
    await expect(page.locator('[data-stage-column="won"] [data-contact-id="lead00000000001"]')).toBeVisible();
    await expect(page.locator('[data-stage-column="not_contacted"] [data-contact-id]')).toHaveCount(0);
  });

  test("la ficha de un contacto ya visto se abre desde la caché sin esperar al servidor", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/crm");
    await page.locator("tbody tr", { hasText: "Café Dos" }).click();
    const panel = page.locator("[data-crm-panel]");
    await expect(panel.getByRole("heading", { name: "Café Dos" })).toBeVisible();
    await panel.getByRole("button", { name: "Cerrar ficha" }).click();
    state.detailCalls.length = 0;
    await page.waitForTimeout(2300); // pasa la ventana de "recién montado" (2 s): al reabrir se revalida en segundo plano
    state.detailDelay = 4000; // lo que se vea antes de 4 s salió de la caché
    await page.locator("tbody tr", { hasText: "Café Dos" }).click();
    await expect(panel.getByRole("heading", { name: "Café Dos" })).toBeVisible({ timeout: 2000 });
    await expect.poll(() => state.detailCalls.length).toBe(1);
  });

  test("otra cuenta en la misma pestaña nunca ve contactos cacheados de la anterior", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr", { hasText: "Café Uno" })).toHaveCount(1);
    // Cambia la sesión (otro usuario) con respuestas lentas: nada del usuario anterior puede aparecer mientras llega lo nuevo.
    state.user = userOf("u2");
    state.contacts = [contact("lead00000000009", "Panadería Nueve")];
    state.delay = 1500;
    await page.reload();
    const forbidden = page.locator("tbody tr", { hasText: "Café" });
    const incoming = page.locator("tbody tr", { hasText: "Panadería Nueve" });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !(await incoming.isVisible())) {
      expect(await forbidden.count()).toBe(0);
      await page.waitForTimeout(40);
    }
    await expect(incoming).toHaveCount(1);
    await expect(forbidden).toHaveCount(0);
    // La caché persistida también quedó del nuevo usuario.
    const stored = await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("leadta:swr:")).map((key) => sessionStorage.getItem(key) ?? "").join(""));
    expect(stored).not.toContain("Café Uno");
  });
});
