import { expect, test, type Page, type Route } from "@playwright/test";

// Archivar leads en "Mis leads" de /lead-suite: individual, en lote, pestaña Archivados y deshacer.
// Con sesión, todo /api/* se simula en el navegador con estado en memoria: nada llega a PocketBase de producción.

const BATCH_ID = "abcdefghij12345";
const user = { id: "lsa-e2e", email: "lsa@example.com", name: "LSA", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const now = "2026-11-20T12:00:00.000Z";
const ids = { a: "aaaaaaaaaaaaaa1", b: "aaaaaaaaaaaaaa2", c: "aaaaaaaaaaaaaa3" };
const metrics = {
  range: { from: now, to: now }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
  byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
  byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
};
const lead = (id: string, name: string, contactStatus: string) => ({ id, name, category: "Pizzería", city: "CABA", phone: "", website: "", batchId: BATCH_ID, contactStatus, lastContactedAt: null });

/** Simula /api/*: la lista respeta ?archived=1 y el POST de archivado cambia el estado en memoria. */
async function mockApi(page: Page) {
  const all = [lead(ids.a, "Pizzería Don Ugo", "contacted"), lead(ids.b, "Pizzería La Esquina", "not_contacted"), lead(ids.c, "Pizzería Napoli", "replied")];
  const archived = new Set<string>();
  const calls = { archive: [] as { leadIds: string[]; archived: boolean }[], lists: [] as URL[] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname === "/api/lead-suite/leads/archive" && request.method() === "POST") {
      const body = request.postDataJSON() as { leadIds: string[]; archived: boolean };
      calls.archive.push(body);
      for (const id of body.leadIds) {
        if (body.archived) archived.add(id);
        else archived.delete(id);
      }
      return json(route, { archived: body.archived, ids: body.leadIds });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/dashboard") return json(route, { metrics, recentContacts: [], latestReport: null });
    if (pathname === "/api/lead-suite/leads") {
      calls.lists.push(url);
      const wantArchived = url.searchParams.get("archived") === "1";
      return json(route, { items: all.filter((item) => archived.has(item.id) === wantArchived), page: 1, totalPages: 1 });
    }
    return json(route, {});
  });
  return calls;
}

const viewGroup = (page: Page) => page.getByRole("radiogroup", { name: "Vista de leads" });

test.describe("sin sesión", () => {
  test("ARCHIVAR LEAD / EN LOTE: el endpoint responde 401 sin sesión", async ({ request }) => {
    const response = await request.post("/api/lead-suite/leads/archive", { data: { leadIds: [ids.a], archived: true } });
    expect(response.status()).toBe(401);
  });

  test("VER/DESARCHIVAR LEADS: la lista y la exportación de archivados responden 401 sin sesión", async ({ request }) => {
    expect((await request.get("/api/lead-suite/leads?archived=1")).status()).toBe(401);
    expect((await request.get("/api/export/csv?archived=1")).status()).toBe(401);
  });
});

test("ARCHIVAR LEAD: botón por fila, aviso con Deshacer y vuelve a la lista", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(page.getByText("Pizzería Don Ugo")).toBeVisible();

  await page.getByRole("button", { name: "Archivar Pizzería Don Ugo" }).click();
  await expect(page.getByText("Pizzería Don Ugo")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "1 lead archivado" })).toBeVisible();
  expect(calls.archive[0]).toEqual({ leadIds: [ids.a], archived: true });

  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(page.getByText("Pizzería Don Ugo")).toBeVisible();
  expect(calls.archive[1]).toEqual({ leadIds: [ids.a], archived: false });
});

test("ARCHIVAR LEADS EN LOTE: seleccionar todos, barra de acciones y Archivados con desarchivar", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(page.getByText("Pizzería Napoli")).toBeVisible();

  await page.getByRole("checkbox", { name: "Seleccionar todos" }).check();
  await expect(page.getByText("3 seleccionados")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("checkbox", { name: "Seleccionar todos" })).not.toBeChecked();

  await page.getByRole("checkbox", { name: "Seleccionar Pizzería La Esquina" }).check();
  await page.getByRole("checkbox", { name: "Seleccionar Pizzería Napoli" }).check();
  await expect(page.getByText("2 seleccionados")).toBeVisible();
  await page.getByRole("button", { name: "Archivar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 leads archivados" })).toBeVisible();
  expect(calls.archive[0]).toEqual({ leadIds: [ids.b, ids.c], archived: true });
  await expect(page.getByText("Pizzería Napoli")).toHaveCount(0);

  // Pestaña Archivados junto a Todos | Lotes: lista solo los archivados y exporta con ?archived=1.
  await viewGroup(page).getByRole("radio", { name: "Archivados" }).check({ force: true });
  await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe("archivados");
  await expect(page.getByText("Pizzería Napoli")).toBeVisible();
  await expect(page.getByText("Pizzería Don Ugo")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Exportar CSV" })).toHaveAttribute("href", "/api/export/csv?archived=1");
  expect(calls.lists.at(-1)?.searchParams.get("archived")).toBe("1");

  await page.getByRole("button", { name: "Desarchivar Pizzería Napoli" }).click();
  await expect(page.getByText("Pizzería Napoli")).toHaveCount(0);
  expect(calls.archive[1]).toEqual({ leadIds: [ids.c], archived: false });

  await viewGroup(page).getByRole("radio", { name: "Todos" }).check({ force: true });
  await expect(page.getByText("Pizzería Napoli")).toBeVisible();
});
