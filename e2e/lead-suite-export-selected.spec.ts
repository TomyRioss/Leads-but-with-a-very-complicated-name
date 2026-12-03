import { expect, test, type Page, type Route } from "@playwright/test";

// EXPORTAR SELECCIONADOS en "Mis leads" de /lead-suite: la barra de selección exporta solo las filas marcadas.
// Con sesión, todo /api/* se simula en el navegador: nada llega a PocketBase de producción.

const BATCH_ID = "abcdefghij12345";
const user = { id: "lse-e2e", email: "lse@example.com", name: "LSE", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const now = "2026-11-20T12:00:00.000Z";
const ids = { a: "aaaaaaaaaaaaaa1", b: "aaaaaaaaaaaaaa2", c: "aaaaaaaaaaaaaa3" };
const metrics = {
  range: { from: now, to: now }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
  byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
  byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
};
const lead = (id: string, name: string, contactStatus: string) => ({ id, name, category: "Pizzería", city: "CABA", phone: "", website: "", batchId: BATCH_ID, contactStatus, lastContactedAt: null });

async function mockApi(page: Page) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname.startsWith("/api/export/")) {
      exports.push(url);
      return route.fulfill({ status: 200, contentType: "text/csv", body: "name\r\n", headers: { "Content-Disposition": 'attachment; filename="leadta-leads.csv"' } });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/dashboard") return json(route, { metrics, recentContacts: [], latestReport: null });
    if (pathname === "/api/lead-suite/leads") {
      return json(route, { items: [lead(ids.a, "Pizzería Don Ugo", "contacted"), lead(ids.b, "Pizzería La Esquina", "not_contacted"), lead(ids.c, "Pizzería Napoli", "replied")], page: 1, totalPages: 1 });
    }
    return json(route, {});
  });
}

test.describe("sin sesión", () => {
  test("EXPORTAR SELECCIONADOS: el endpoint con ids responde 401 sin sesión", async ({ request }) => {
    expect((await request.get(`/api/export/csv?ids=${ids.a},${ids.b}`)).status()).toBe(401);
    expect((await request.get(`/api/export/xlsx?ids=${ids.a},${ids.b}`)).status()).toBe(401);
  });
});

test("EXPORTAR SELECCIONADOS: exporta solo las filas marcadas y los botones quedan junto al contador", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(page.getByText("Pizzería Don Ugo")).toBeVisible();

  await page.getByRole("checkbox", { name: /Pizzería Don Ugo/ }).check();
  await page.getByRole("checkbox", { name: /Pizzería Napoli/ }).check();

  const group = page.getByRole("group", { name: "2 seleccionados" });
  const csv = group.getByRole("link", { name: "Exportar CSV" });
  const xlsx = group.getByRole("link", { name: "Exportar Excel" });
  await expect(csv).toHaveAttribute("href", `/api/export/csv?ids=${ids.a}%2C${ids.c}`);
  await expect(xlsx).toHaveAttribute("href", `/api/export/xlsx?ids=${ids.a}%2C${ids.c}`);
  await expect(group.getByRole("button", { name: "Archivar" })).toBeVisible();
  await expect(group.getByRole("button", { name: "Cancelar" })).toBeVisible();

  // Layout: el grupo empieza justo a la derecha del texto "2 seleccionados", no al extremo de la tarjeta.
  const label = page.locator("label", { hasText: "2 seleccionados" }).first();
  const labelBox = (await label.boundingBox())!;
  const groupBox = (await group.boundingBox())!;
  expect(groupBox.x - (labelBox.x + labelBox.width)).toBeLessThan(40);
  expect(groupBox.x).toBeGreaterThan(labelBox.x + labelBox.width - 1);

  // La descarga es una navegación del navegador (no pasa por page.route): se verifica la URL pedida.
  const [download] = await Promise.all([page.waitForEvent("download"), csv.click()]);
  const requested = new URL(download.url());
  expect(requested.pathname).toBe("/api/export/csv");
  expect(requested.searchParams.get("ids")).toBe(`${ids.a},${ids.c}`);
  expect([...requested.searchParams.keys()]).toEqual(["ids"]);
  await page.screenshot({ path: "test-results/export-selected.png" });

  // Sin selección los botones de arriba siguen exportando todo.
  await group.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("link", { name: "Exportar CSV" })).toHaveAttribute("href", "/api/export/csv");
});
