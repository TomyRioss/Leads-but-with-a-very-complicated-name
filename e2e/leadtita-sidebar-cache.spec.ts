import { expect, test, type Page, type Route } from "@playwright/test";

// SIDEBAR LEADS (Leadtita > panel Lead Suite): caché stale-while-revalidate (lib/client/use-swr.ts, aislada por usuario y negocio).
// Con sesión, todo /api/* se simula en el navegador (nada llega a PocketBase de producción); sin sesión solo se lee el 401.

const A = "bizAAAAAAAAAAAA";
const business = { id: A, name: "Alfa", domain: "alfa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const userOf = (id: string) => ({ id, email: `${id}@example.com`, name: id, credits: 50, role: "user", access: "ok", trialEndsAt: "" });

type State = { userId: string; delay: number; calls: string[]; saved: Set<string> };

async function mock(page: Page, init: Partial<State> = {}) {
  const state: State = { userId: "sbc1", delay: 0, calls: [], saved: new Set(), ...init };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => {
    try {
      localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1");
      localStorage.setItem("leadta:leadtita-leads-open", "1");
    } catch { /* sin storage */ }
  }, userOf(state.userId).email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname === "/api/lead-suite/leads/saved" && request.method() === "POST") {
      const body = request.postDataJSON() as { leadId: string; saved: boolean };
      state.calls.push(`POST saved ${body.leadId} ${body.saved}`);
      if (body.saved) state.saved.add(body.leadId); else state.saved.delete(body.leadId);
      return json(route, { saved: body.saved });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user: userOf(state.userId) });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: A });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/leadtita/conversations") return json(route, { conversations: [] });
    if (pathname === "/api/lead-suite/chat/message-models") { state.calls.push("GET models"); return json(route, { items: [] }); }
    if (pathname === "/api/lead-suite/leads") {
      const owner = state.userId;
      const view = url.searchParams.get("view");
      const q = url.searchParams.get("q");
      state.calls.push(view ? `GET view ${view}` : `GET search ${q}`);
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
      const tag = view ?? `q-${q}`;
      const lead = (n: string) => ({ id: `${owner}-${tag}-${n}`.padEnd(15, "x"), name: `Lead ${owner} ${tag} ${n}`, category: "Bar", city: "Cali", contactStatus: "not_contacted", saved: state.saved.has(`${owner}-${tag}-${n}`.padEnd(15, "x")) });
      return json(route, { businessId: A, items: [lead("Uno"), lead("Dos")] }).catch(() => undefined);
    }
    return json(route, {}, 404);
  });
  return state;
}

const count = (state: State, prefix: string) => state.calls.filter((call) => call.startsWith(prefix)).length;

test.describe("SIDEBAR LEADS caché sin sesión", () => {
  test("las listas del panel y los mensajes responden 401", async ({ request }) => {
    for (const view of ["saved", "recent", "contacted"]) expect((await request.get(`/api/lead-suite/leads?view=${view}`)).status()).toBe(401);
    expect((await request.get("/api/lead-suite/leads?mention=1&limit=20&q=pizza")).status()).toBe(401);
    expect((await request.get("/api/lead-suite/chat/message-models")).status()).toBe(401);
  });
});

test.describe("SIDEBAR LEADS caché con sesión simulada", () => {
  test("volver a una sub-tab o a una búsqueda ya vista es instantáneo y no repite el pedido; las otras sub-tabs se precargan", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/leadtita");
    const sidebar = page.locator("#leads-sidebar");
    await expect(sidebar).toContainText("Lead sbc1 saved Uno");
    // Precarga de las otras dos sub-tabs y de Mensajes (sin tocar nada).
    await expect.poll(() => count(state, "GET view")).toBe(3);
    state.delay = 2500; // cualquier pedido nuevo tardaría 2.5 s: lo que aparezca antes sale del caché
    state.calls.length = 0;
    for (const [name, text] of [["Recientes", "Lead sbc1 recent Uno"], ["Contactados", "Lead sbc1 contacted Uno"], ["Guardados", "Lead sbc1 saved Uno"]] as const) {
      await sidebar.getByRole("tab", { name }).click();
      await expect(sidebar).toContainText(text, { timeout: 800 });
    }
    expect(state.calls).toEqual([]); // frescas: ni una petición por cambiar de sub-tab

    // Búsqueda: la primera va a la red; repetirla (tras vaciar y volver a escribir) sale del caché sin pedir otra vez.
    state.delay = 0;
    const search = sidebar.getByRole("searchbox");
    await search.fill("pizza");
    await expect(sidebar).toContainText("Lead sbc1 q-pizza Uno");
    expect(count(state, "GET search")).toBe(1);
    await search.fill("");
    await expect(sidebar).toContainText("Lead sbc1 saved Uno");
    state.delay = 2500;
    await search.fill("pizza");
    await expect(sidebar).toContainText("Lead sbc1 q-pizza Uno", { timeout: 1200 });
    expect(count(state, "GET search")).toBe(1);
  });

  test("al recargar la lista sale del caché al instante y se revalida en segundo plano", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/leadtita");
    const sidebar = page.locator("#leads-sidebar");
    await expect(sidebar).toContainText("Lead sbc1 saved Uno");
    await expect.poll(() => count(state, "GET view")).toBe(3);
    state.delay = 4000;
    state.calls.length = 0;
    const started = Date.now();
    await page.reload();
    await expect(sidebar).toContainText("Lead sbc1 saved Uno", { timeout: 3000 });
    expect(Date.now() - started).toBeLessThan(3500);
    await expect.poll(() => count(state, "GET view saved")).toBe(1); // revalidó en fondo
  });

  test("otra cuenta en la misma pestaña no ve los leads de la anterior", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/leadtita");
    const sidebar = page.locator("#leads-sidebar");
    await expect(sidebar).toContainText("Lead sbc1 saved Uno");
    await expect.poll(() => count(state, "GET view")).toBe(3);
    // La sesión pasa a otra cuenta y el servidor tarda: durante la espera no puede aparecer nada de la cuenta anterior.
    state.userId = "sbc2";
    state.delay = 3000;
    await page.reload();
    await page.waitForTimeout(1500);
    await expect(sidebar).not.toContainText("sbc1");
    await expect(sidebar.locator(".leads-sidebar__list")).toHaveAttribute("aria-busy", "true");
    await expect(sidebar).toContainText("Lead sbc2 saved Uno", { timeout: 6000 });
    await expect(sidebar).not.toContainText("sbc1");
    for (const name of ["Recientes", "Contactados"]) {
      await sidebar.getByRole("tab", { name }).click();
      await expect(sidebar).not.toContainText("sbc1");
    }
    expect(await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage)).includes("sbc1"))).toBe(false);
  });

  test("guardar con la estrella actualiza al instante y deja revalidar las otras sub-tabs", async ({ page }) => {
    const state = await mock(page);
    await page.goto("/leadtita");
    const sidebar = page.locator("#leads-sidebar");
    await expect(sidebar).toContainText("Lead sbc1 saved Uno");
    await expect.poll(() => count(state, "GET view")).toBe(3);
    await sidebar.getByRole("tab", { name: "Recientes" }).click();
    await expect(sidebar).toContainText("Lead sbc1 recent Uno");
    state.calls.length = 0;
    const star = sidebar.getByRole("button", { name: /^Guardar Lead sbc1 recent Uno/ });
    await star.click();
    await expect(sidebar.getByRole("button", { name: /^Quitar .*Lead sbc1 recent Uno/ })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => count(state, "POST saved")).toBe(1);
    expect(count(state, "GET view recent")).toBe(0); // la lista actual no se vuelve a pedir
    // Las otras sub-tabs quedaron viejas: al mostrarlas se revalidan.
    await sidebar.getByRole("tab", { name: "Guardados" }).click();
    await expect.poll(() => count(state, "GET view saved")).toBe(1);
  });
});
