import { expect, test, type Page, type Route } from "@playwright/test";

// Lead Suite por negocio: al cambiar de negocio activo desde el selector del sidebar, Mis leads recarga con los leads del negocio elegido,
// descarta respuestas rezagadas del anterior y muestra "Ya registrado en: <Negocio>" en los leads que ya estaban en otro negocio.
// Con sesión, todo /api/* se simula en el navegador: nada llega a PocketBase de producción. Escrituras (salvo el PATCH del selector) bloqueadas.

const user = { id: "lsb-e2e", email: "lsb@example.com", name: "LSB", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const A = "bizAAAAAAAAAAAA";
const B = "bizBBBBBBBBBBBB";
const business = (id: string, name: string) => ({
  id, name, domain: `${name.toLowerCase()}.com`, summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z",
});
const businesses = [business(A, "Alfa"), business(B, "Beta")];

const lead = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, category: "Pizzería", city: "CABA", phone: "+54 11 5555 0000", website: "", batchId: "abcdefghij12345", contactStatus: "not_contacted", lastContactedAt: null, ...extra,
});
const leadsByBusiness: Record<string, ReturnType<typeof lead>[]> = {
  [A]: [lead("la1", "Pizzería de Alfa"), lead("la2", "Heladería de Alfa")],
  [B]: [lead("lb1", "Pizzería de Beta"), lead("lb2", "Gimnasio compartido", { registeredIn: "Alfa" })],
};

type Mock = { active: string; leadsRequests: { business: string }[]; releaseAlfa: () => void };

/** Servidor simulado: el negocio activo lo cambia PATCH /api/businesses/active y las listas salen siempre del activo. */
async function mockApi(page: Page, opts: { holdAlfaLeads?: boolean } = {}): Promise<Mock> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const state: Mock = { active: A, leadsRequests: [], releaseAlfa: () => release() };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/businesses/active" && request.method() === "PATCH") {
      state.active = (request.postDataJSON() as { businessId: string }).businessId;
      return json(route, { activeId: state.active });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses, activeId: state.active });
    if (pathname === "/api/lead-suite/leads") {
      const requestedFor = state.active;
      state.leadsRequests.push({ business: requestedFor });
      if (opts.holdAlfaLeads && requestedFor === A) await gate;
      return json(route, { businessId: requestedFor, items: leadsByBusiness[requestedFor], page: 1, totalPages: 1 });
    }
    if (pathname === "/api/lead-suite/dashboard") {
      return json(route, {
        businessId: state.active, recentContacts: [],
        metrics: {
          range: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
          byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
          byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
          byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
        },
      });
    }
    if (pathname === "/api/batches") return json(route, { businessId: state.active, batches: [], page: 1, perPage: 100, totalItems: 0, totalPages: 1 });
    return json(route, {});
  });
  return state;
}

/** Evidencia visual opcional: SHOTS_DIR=<carpeta> guarda capturas de cada paso. */
const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }); };

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });
async function switchTo(page: Page, from: string, to: string) {
  await nav(page).getByRole("button", { name: `Espacio de Trabajo: ${from}`, exact: true }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: to }).click();
}

test("CAMBIAR DE NEGOCIO ACTIVO: Mis leads recarga con los leads del negocio elegido", async ({ page }) => {
  const state = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(page.getByText("Pizzería de Alfa")).toBeVisible();
  await expect(page.getByText("Pizzería de Beta")).toHaveCount(0);
  await shot(page, "1-lead-suite-alfa");

  await switchTo(page, "Alfa", "Beta");
  await expect(page.getByText("Pizzería de Beta")).toBeVisible();
  await expect(page.getByText("Pizzería de Alfa")).toHaveCount(0);
  await expect(page.getByText("Heladería de Alfa")).toHaveCount(0);
  expect(state.leadsRequests.map((item) => item.business)).toContain(B);
  await shot(page, "2-lead-suite-beta-con-badge");

  // Volver al primero recarga otra vez: nada queda cacheado entre negocios.
  await switchTo(page, "Beta", "Alfa");
  await expect(page.getByText("Heladería de Alfa")).toBeVisible();
  await expect(page.getByText("Pizzería de Beta")).toHaveCount(0);
});

test("CAMBIAR DE NEGOCIO ACTIVO: una respuesta rezagada del negocio anterior no pisa la lista nueva", async ({ page }) => {
  const state = await mockApi(page, { holdAlfaLeads: true });
  await page.goto("/lead-suite?tab=leads");
  await expect.poll(() => state.leadsRequests.length).toBeGreaterThan(0);
  await switchTo(page, "Alfa", "Beta");
  await expect(page.getByText("Pizzería de Beta")).toBeVisible();
  // Ahora llega la respuesta lenta de Alfa: se descarta.
  state.releaseAlfa();
  await page.waitForTimeout(500);
  await expect(page.getByText("Pizzería de Beta")).toBeVisible();
  await expect(page.getByText("Pizzería de Alfa")).toHaveCount(0);
});

test("LEAD YA REGISTRADO EN OTRO NEGOCIO: la fila muestra 'Ya registrado en: <Negocio>'", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await switchTo(page, "Alfa", "Beta");
  const row = page.getByRole("listitem").filter({ hasText: "Gimnasio compartido" });
  await expect(row.getByTestId("ls-registered-in")).toHaveText("Ya registrado en: Alfa");
  await expect(page.getByRole("listitem").filter({ hasText: "Pizzería de Beta" }).getByTestId("ls-registered-in")).toHaveCount(0);
});

test.describe("sin sesión", () => {
  for (const path of ["/api/lead-suite/leads", "/api/lead-suite/dashboard", "/api/lead-suite/report", "/api/lead-suite/insights", "/api/batches", "/api/sales-campaigns", "/api/proposals"]) {
    test(`CAMBIAR DE NEGOCIO ACTIVO: GET ${path} sin sesión responde 401`, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(401);
    });
  }
});
