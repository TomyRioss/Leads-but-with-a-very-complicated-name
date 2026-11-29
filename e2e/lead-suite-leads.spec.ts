import { expect, test, type Page, type Route } from "@playwright/test";

// "Mis leads" de /lead-suite: selector Todos | Lotes, exportación CSV/Excel y redirección de /historial.
// Con sesión, todo /api/* se simula en el navegador: nada llega a PocketBase de producción. Escrituras (no GET) bloqueadas.

const BATCH_ID = "abcdefghij12345";
const BATCH_KEYWORD = "Heladerías artesanales";
const user = { id: "lsl-e2e", email: "lsl@example.com", name: "LSL", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const now = "2026-11-20T12:00:00.000Z";

const leadMatch = (id: string, name: string, contactStatus: string) => ({ id, name, category: "Pizzería", city: "CABA", phone: "+54 11 5555 0000", website: "", batchId: BATCH_ID, contactStatus, lastContactedAt: null });
const batch = { id: BATCH_ID, keywords: [BATCH_KEYWORD], country: "Argentina", province: "Buenos Aires", district: "Palermo", requested_count: 2, result_count: 2, status: "completed", created_at: now, created: now, kind: "business" };
const batchLead = (id: string, name: string) => ({
  id, batch: BATCH_ID, name, maps_url: "", address: "Av. Santa Fe 1234", review_count: "1200", average_rating: "4.6", phone: "+54 11 4444 0000",
  email: "", website: "", social_profiles: "", category: "Heladería", source_reviews: [], source_context: {}, pain_points: "", enrichment: "",
  pain_points_detail: null, enrichment_detail: null, created_at: now, created: now, kind: "business",
});
const metrics = {
  range: { from: now, to: now }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
  byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
  byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
};

/** Simula /api/*; devuelve las URLs pedidas a /api/lead-suite/leads y /api/leads. */
async function mockApi(page: Page) {
  const calls = { leadSuiteLeads: [] as URL[], batchLeads: [] as URL[] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/dashboard") return json(route, { metrics, recentContacts: [], latestReport: null });
    if (pathname === "/api/lead-suite/leads") {
      calls.leadSuiteLeads.push(url);
      return json(route, { items: [leadMatch("lm1", "Pizzería Don Ugo", "contacted"), leadMatch("lm2", "Pizzería La Esquina", "not_contacted")], page: 1, totalPages: 1 });
    }
    if (pathname === "/api/batches") return json(route, { batches: [batch], page: 1, perPage: 100, totalItems: 1, totalPages: 1 });
    if (pathname === "/api/leads") {
      calls.batchLeads.push(url);
      return json(route, { leads: [batchLead("bl1", "Heladería Polar Norte"), batchLead("bl2", "Heladería Cumbre Sur")] });
    }
    return json(route, {});
  });
  return calls;
}

const viewGroup = (page: Page) => page.getByRole("radiogroup", { name: "Vista de leads" });
const params = (page: Page) => new URL(page.url()).searchParams;
const csv = (page: Page) => page.getByRole("link", { name: "Exportar CSV" });
const xlsx = (page: Page) => page.getByRole("link", { name: "Exportar Excel" });

test.describe("sin sesión", () => {
  test("EXPORTAR LEADS CSV/XLSX: sin sesión responde 401", async ({ request }) => {
    expect((await request.get("/api/export/csv")).status()).toBe(401);
    expect((await request.get("/api/export/xlsx")).status()).toBe(401);
  });

  test("VER LEADS POR LOTE: /historial redirige a Mis leads > Lotes", async ({ request }) => {
    const withBatch = await request.get(`/historial?batch=${BATCH_ID}`, { maxRedirects: 0 });
    expect(withBatch.status()).toBeGreaterThanOrEqual(300);
    expect(withBatch.status()).toBeLessThan(400);
    expect(withBatch.headers().location).toContain(`/lead-suite?tab=leads&view=lotes&batch=${BATCH_ID}`);

    const plain = await request.get("/historial", { maxRedirects: 0 });
    expect(plain.status()).toBeGreaterThanOrEqual(300);
    expect(plain.status()).toBeLessThan(400);
    expect(plain.headers().location).toContain("/lead-suite?tab=leads&view=lotes");
  });
});

test("VER LEADS (TODOS / LOTES): Todos por defecto lista todos los leads y exporta sin filtros", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(viewGroup(page).getByRole("radio", { name: "Todos" })).toBeChecked();
  expect(params(page).has("view")).toBe(false);
  await expect(page.getByText("Pizzería Don Ugo")).toBeVisible();
  // Filtro por defecto = todos: sin parámetro status.
  expect(calls.leadSuiteLeads[0]?.searchParams.get("page")).toBe("1");
  expect(calls.leadSuiteLeads[0]?.searchParams.has("status")).toBe(false);
  await expect(csv(page)).toHaveAttribute("href", "/api/export/csv");
  await expect(xlsx(page)).toHaveAttribute("href", "/api/export/xlsx");
  // Nunca "Google Maps" ni "reseñas" en la interfaz.
  await expect(page.getByText(/google maps|reseñas/i).filter({ visible: true })).toHaveCount(0);
});

test("EXPORTAR LEADS CSV/XLSX: los links llevan el filtro de estado y la búsqueda", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await page.getByRole("radiogroup", { name: "Filtrar por estado" }).getByRole("radio", { name: "Contactado" }).check({ force: true });
  await page.getByRole("searchbox", { name: "Buscar por nombre" }).fill("pizza");
  await expect(csv(page)).toHaveAttribute("href", "/api/export/csv?status=contacted&q=pizza");
  await expect(xlsx(page)).toHaveAttribute("href", "/api/export/xlsx?status=contacted&q=pizza");
});

test("VER LEADS POR LOTE: Lotes lista los lotes, abre uno y vuelve a Todos", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await viewGroup(page).getByRole("radio", { name: "Lotes" }).check({ force: true });
  await expect.poll(() => params(page).get("view")).toBe("lotes");
  expect(params(page).get("tab")).toBe("leads");

  const batchItem = page.getByText(BATCH_KEYWORD).first();
  await batchItem.scrollIntoViewIfNeeded();
  await batchItem.click();
  await expect.poll(() => params(page).get("batch")).toBe(BATCH_ID);
  await expect(page.getByText("Heladería Polar Norte")).toBeVisible();
  expect(calls.batchLeads.some((url) => url.searchParams.get("batchId") === BATCH_ID)).toBe(true);
  await expect(csv(page)).toHaveAttribute("href", `/api/export/csv?batchId=${BATCH_ID}`);
  await expect(xlsx(page)).toHaveAttribute("href", `/api/export/xlsx?batchId=${BATCH_ID}`);
  await expect(page.getByText(/google maps|reseñas/i).filter({ visible: true })).toHaveCount(0);

  await viewGroup(page).getByRole("radio", { name: "Todos" }).check({ force: true });
  await expect.poll(() => params(page).has("view")).toBe(false);
  expect(params(page).has("batch")).toBe(false);
  expect(params(page).get("tab")).toBe("leads");
});

test("VER LEADS POR LOTE: la URL con ?batch= abre ese lote", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/lead-suite?tab=leads&view=lotes&batch=${BATCH_ID}`);
  await expect(viewGroup(page).getByRole("radio", { name: "Lotes" })).toBeChecked();
  await expect(page.getByText("Heladería Cumbre Sur")).toBeVisible();
  await expect(csv(page)).toHaveAttribute("href", `/api/export/csv?batchId=${BATCH_ID}`);
});
