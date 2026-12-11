import { expect, test, type Page } from "@playwright/test";

// Outbox: alternador Todos / Personal de dueño y admin, autor en lista y detalle, y mismo layout en Propuestas listas y Enviados.
// Todo /api/* se simula en el navegador: ningún request de datos llega a PocketBase (el e2e corre contra producción).
const SHOTS = "test-results/outbox-scope";
const user = { id: "own1", email: "own@example.com", name: "Dueño", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const me = { name: "Dueño", mine: true };
const ana = { name: "Ana Pérez", mine: false };

type Item = { key: string; id: string; leadName: string; to: string; channel: "whatsapp" | "gmail"; date: string; body: string; subject?: string; author: { name: string; mine: boolean } };
const rows: Item[] = [
  { key: "proposal:p1", id: "p1", leadName: "Café Uno", to: "573000000001", channel: "whatsapp", date: "2026-12-04T10:00:00.000Z", body: "Hola, te escribo por el menú digital.", author: me },
  { key: "proposal:p2", id: "p2", leadName: "Panadería Sol", to: "sol@panaderia.com", channel: "gmail", date: "2026-12-03T10:00:00.000Z", body: "Hola equipo, les cuento.", subject: "Menú digital", author: ana },
  { key: "proposal:p3", id: "p3", leadName: "Taller Norte", to: "573000000003", channel: "whatsapp", date: "2026-12-02T10:00:00.000Z", body: "Buenas, ¿hablamos?", author: ana },
];
const feedItem = (row: Item, withAuthor: boolean) => ({ key: row.key, kind: "proposal", source: "proposal", id: row.id, channel: row.channel, leadName: row.leadName, to: row.to, subject: row.subject ?? "", body: row.body, status: "draft", error: "", sendAt: "", sentAt: "", date: row.date, ...(withAuthor ? { author: row.author } : {}) });
const proposalOf = (row: Item) => ({ id: row.id, businessId: "b1", campaignId: "", leadId: `l-${row.id}`, leadName: row.leadName, channel: row.channel, to: row.to, subject: row.subject ?? "", body: row.body, status: "draft", error: "", sentAt: "", created: row.date });
const outboxItem = (row: Item, withAuthor: boolean) => ({ id: row.id, leadId: `l-${row.id}`, leadName: row.leadName, to: row.to, channel: row.channel === "gmail" ? "email" : "whatsapp", account: "business", at: row.date, subject: row.subject ?? "", text: row.body, ...(withAuthor ? { author: row.author } : {}) });

/** `role` owner/admin: alternador y autores; seller: solo lo suyo, sin alternador. `seen` registra los ?scope= que llegan a la API. */
async function mockApi(page: Page, role: "owner" | "seller", seen: string[]) {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [business] } }));
  await page.route("**/api/sales-campaigns**", (route) => route.fulfill({ json: { campaigns: [] } }));
  const pick = (scope: string | null) => (role === "seller" || scope === "mine" ? rows.filter((row) => row.author.mine) : rows);
  await page.route("**/api/proposals**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    seen.push(`proposals:${params.get("scope") ?? ""}`);
    const list = pick(params.get("scope"));
    const owner = role === "owner";
    const scope = params.get("scope") === "mine" ? "mine" : "all";
    route.fulfill({ json: { businessId: "b1", proposals: list.map(proposalOf), items: list.map((row) => feedItem(row, owner && scope === "all")), totalItems: list.length, nextCursor: null, canToggleScope: owner, ...(owner ? { scope } : {}) } });
  });
  await page.route("**/api/lead-suite/outbox**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    seen.push(`outbox:${params.get("scope") ?? ""}`);
    const list = pick(params.get("scope"));
    const owner = role === "owner";
    const scope = params.get("scope") === "mine" ? "mine" : "all";
    route.fulfill({ json: { businessId: "b1", items: list.map((row) => outboxItem(row, owner && scope === "all")), nextCursor: null, accountOptions: owner ? ["all"] : ["own"], account: owner ? "all" : "own", accountReady: true, canToggleScope: owner, ...(owner ? { scope } : {}) } });
  });
}

test("OUTBOX TODOS / PERSONAL: las rutas privadas responden 401 sin sesión", async ({ request }) => {
  for (const url of ["/api/proposals?scope=mine", "/api/proposals?scope=all", "/api/lead-suite/outbox?scope=all", "/api/lead-suite/outbox?scope=mine"]) {
    expect((await request.get(url)).status(), url).toBe(401);
  }
});

test("OUTBOX TODOS / PERSONAL: dueño ve Todos por defecto con autor y alterna a Personal (Propuestas listas)", async ({ page }) => {
  const seen: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, "owner", seen);
  await page.goto("/propuestas");
  const toggle = page.getByRole("group", { name: "Ver" });
  await expect(toggle.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
  const list = page.getByRole("list", { name: "Propuestas" }).getByRole("listitem");
  await expect(list).toHaveCount(3);
  await expect(page.getByText("3 propuestas", { exact: true })).toBeVisible();
  await expect(list.nth(0)).toContainText("Vos");
  await expect(list.nth(1)).toContainText("Por Ana Pérez");
  await expect(page.locator("[data-author-line]")).toContainText("Vos");
  await list.nth(1).getByRole("button").click();
  await expect(page.locator("[data-author-line]")).toContainText("Ana Pérez");
  await page.screenshot({ path: `${SHOTS}/propuestas-todos.png` });

  await toggle.getByRole("button", { name: "Personal" }).click();
  await expect(list).toHaveCount(1);
  await expect(page.getByText("1 propuesta", { exact: true })).toBeVisible();
  await expect(list.first()).not.toContainText("Por ");
  expect(seen).toContain("proposals:mine");
  await page.screenshot({ path: `${SHOTS}/propuestas-personal.png` });

  // El buscador y el contador siguen el filtro: se manda ?scope=mine con el texto buscado.
  await expect(page.getByRole("searchbox", { name: "Buscar propuestas" })).toBeVisible();
});

test("OUTBOX TODOS / PERSONAL: Enviados usa el mismo layout, con autor y alternador", async ({ page }) => {
  const seen: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, "owner", seen);
  await page.goto("/propuestas?view=sent");
  const list = page.getByRole("list", { name: "Mensajes enviados" }).getByRole("listitem");
  await expect(list).toHaveCount(3);
  await expect(page.getByText("3 enviados", { exact: true })).toBeVisible();
  await expect(list.nth(1)).toContainText("Panadería Sol");
  await expect(list.nth(1)).toContainText("sol@panaderia.com");
  await expect(list.nth(1)).toContainText("Por Ana Pérez");
  await list.nth(1).getByRole("button").click();
  const detail = page.locator("[data-sent-detail]");
  await expect(detail).toContainText("Panadería Sol");
  await expect(detail).toContainText("Menú digital");
  await expect(detail.locator("[data-author-line]")).toContainText("Ana Pérez");
  await expect(detail.getByRole("textbox")).toHaveValue("Hola equipo, les cuento.");
  await page.screenshot({ path: `${SHOTS}/enviados-todos.png` });

  await page.getByRole("group", { name: "Ver" }).getByRole("button", { name: "Personal" }).click();
  await expect(list).toHaveCount(1);
  await expect(page.getByText("1 enviado", { exact: true })).toBeVisible();
  expect(seen).toContain("outbox:mine");
  await page.screenshot({ path: `${SHOTS}/enviados-personal.png` });
});

test("OUTBOX TODOS / PERSONAL: vendedor no ve alternador ni autores", async ({ page }) => {
  const seen: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, "seller", seen);
  for (const url of ["/propuestas", "/propuestas?view=sent"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: "Outbox" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Café Uno" }).first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Ver" })).toHaveCount(0);
    await expect(page.getByText("Por Ana")).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/vendedor-${url.includes("sent") ? "enviados" : "propuestas"}.png` });
  }
  expect(seen.every((entry) => entry.endsWith(":"))).toBe(true);
});

test("OUTBOX TODOS / PERSONAL: las dos pestañas comparten encabezado, filtros y buscador sin saltos de layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, "owner", []);
  const boxes: Record<string, { x: number; y: number; width: number }> = {};
  const shots: Buffer[] = [];
  for (const [name, url, search] of [["proposals", "/propuestas", "Buscar propuestas"], ["sent", "/propuestas?view=sent", "Buscar mensajes enviados"]] as const) {
    await page.goto(url);
    await expect(page.getByRole("list").getByRole("listitem").first()).toBeVisible();
    const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;
    const aside = await box(page.locator("aside"));
    const toggle = await box(page.getByRole("group", { name: "Ver" }));
        const searchBox = await box(page.getByRole("searchbox", { name: search }));
    boxes[name] = { x: aside.x, y: aside.y, width: aside.width };
    boxes[`${name}-pos`] = { x: Math.round(toggle.y), y: Math.round(searchBox.y), width: Math.round(searchBox.width) };
    shots.push(await page.screenshot());
  }
  expect(boxes.sent).toEqual(boxes.proposals);
  expect(boxes["sent-pos"]).toEqual(boxes["proposals-pos"]);
  const images = shots.map((buffer) => `data:image/png;base64,${buffer.toString("base64")}`);
  await page.setContent(`<body style="margin:0;display:flex;gap:8px;background:#222"><img style="width:50%" src="${images[0]}"><img style="width:50%" src="${images[1]}"></body>`);
  await page.setViewportSize({ width: 1440, height: 450 });
  await page.screenshot({ path: `${SHOTS}/tabs-lado-a-lado.png` });
});
