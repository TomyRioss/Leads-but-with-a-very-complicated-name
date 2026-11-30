import { expect, test, type Page, type Route } from "@playwright/test";

// Subsidebar "Todas las propuestas" de /propuestas (ORQ-1-0206; contrato ProposalFeedItem / ProposalFeedPage en lib/workspace/types.ts).
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase (e2e corre contra producción).
const user = { id: "ps-e2e", email: "ps@example.com", name: "PS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const campaigns = [
  { id: "c1", businessId: "b1", name: "Cafeterías", icon: "utensils", fit: 92, pitch: "", pain: "", criteria: [], examples: [], keywords: [], batchIds: [], leadCount: 2, proposalCount: 2, created: "2026-11-20T10:00:00.000Z" },
  { id: "c2", businessId: "b1", name: "Ferreterías", icon: "wrench", fit: 71, pitch: "", pain: "", criteria: [], examples: [], keywords: [], batchIds: [], leadCount: 1, proposalCount: 1, created: "2026-11-20T10:00:00.000Z" },
];
const proposals = [
  { id: "p1", businessId: "b1", campaignId: "c1", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", to: "573000000001", subject: "", body: "Hola, ¿cómo están?", status: "draft", error: "", sentAt: "", created: "2026-11-24T10:00:00.000Z" },
  { id: "p2", businessId: "b1", campaignId: "c1", leadId: "l2", leadName: "Café Dos", channel: "gmail", to: "cafe2@example.com", subject: "Menú digital", body: "Hola equipo", status: "sent", error: "", sentAt: "2026-11-22T12:00:00.000Z", created: "2026-11-21T10:00:00.000Z" },
  { id: "p3", businessId: "b1", campaignId: "c2", leadId: "l3", leadName: "Ferretería Tres", channel: "whatsapp", to: "573000000003", subject: "", body: "Hola, vi su local", status: "failed", error: "send_failed", sentAt: "", created: "2026-11-20T10:00:00.000Z" },
  // Borrador preparado por Leadtita: sin campaña, etiquetado "Leadtita" pero editable y enviable.
  { id: "p4", businessId: "b1", campaignId: "", source: "leadtita", leadId: "l4", leadName: "Kiosco Luna", channel: "whatsapp", to: "573000000004", subject: "", body: "Hola Kiosco Luna, les cuento del catálogo.", status: "draft", error: "", sentAt: "", created: "2026-11-21T08:00:00.000Z" },
];
// Mensaje que Leadtita dejó programado (solo lectura): creado el 23/11, entre Café Uno (24/11) y Café Dos (21/11).
const scheduledItems = [
  { key: "scheduled:s1", kind: "scheduled", source: "leadtita", id: "s1", channel: "whatsapp", leadName: "Panadería Sol", to: "573000000009", subject: "", body: "Hola Panadería Sol, les escribo por el catálogo.", status: "scheduled", error: "", sendAt: "2026-11-30T09:00:00.000Z", sentAt: "", date: "2026-11-23T09:00:00.000Z" },
];

const feedItem = (p: (typeof proposals)[number]) => ({
  key: `proposal:${p.id}`, kind: "proposal", source: p.source === "leadtita" ? "leadtita" : "proposal", id: p.id, channel: p.channel, leadName: p.leadName, to: p.to, subject: p.subject, body: p.body,
  status: p.status, error: p.error, sendAt: "", sentAt: p.sentAt, date: p.created,
});

/** Igual que el server: orden date desc, búsqueda q (contiene), páginas de `pageSize` con cursor opaco y totalItems solo en la primera. */
async function mockApi(page: Page, { pageSize = 50, empty = false }: { pageSize?: number; empty?: boolean } = {}) {
  const calls: string[] = [];
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  // Red de seguridad: cualquier /api/* no simulado responde 404 en el navegador (los routes posteriores tienen prioridad).
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/(businesses|sales-campaigns|proposals)(\/|\?|$)/, (route: Route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname + url.search);
    if (url.pathname === "/api/businesses") return route.fulfill({ json: { businesses: [business] } });
    if (url.pathname === "/api/sales-campaigns") return route.fulfill({ json: { campaigns } });
    if (url.pathname === "/api/proposals" && route.request().method() === "GET") {
      // Igual que el server: con ?campaign= solo esas propuestas (sin borradores de Leadtita sin campaña) y sin programados.
      const campaign = url.searchParams.get("campaign");
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const source = empty ? [] : proposals;
      const list = campaign ? source.filter((p) => p.campaignId === campaign) : source;
      const all = [...list.map(feedItem), ...(campaign || empty ? [] : scheduledItems)]
        .filter((item) => !q || `${item.leadName} ${item.to} ${item.subject} ${item.body}`.toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date));
      const cursor = url.searchParams.get("cursor");
      const start = cursor ? Number(cursor.replace("o", "")) : 0;
      const items = all.slice(start, start + pageSize);
      const next = start + pageSize < all.length ? `o${start + pageSize}` : null;
      const pageProposals = list.filter((p) => items.some((item) => item.key === `proposal:${p.id}`));
      return route.fulfill({ json: { proposals: pageProposals, items, totalItems: cursor ? null : all.length, nextCursor: next } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return calls;
}

const subsidebar = (page: Page) => page.getByRole("complementary", { name: "Todas las propuestas" });
const list = (page: Page) => page.getByRole("list", { name: "Propuestas" });
const message = (page: Page) => page.getByRole("textbox", { name: "Mensaje", exact: true });

test("VER MIS PROPUESTAS: subsidebar junto al menú con propuestas y mensajes de Leadtita etiquetados, más nuevo primero", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page);
  await page.goto("/propuestas");
  const aside = subsidebar(page);
  await expect(aside).toBeVisible();
  await expect(aside.getByRole("searchbox", { name: "Buscar propuestas" })).toBeVisible();
  await expect(aside.getByText("5 propuestas", { exact: true })).toBeVisible();

  const items = aside.getByRole("list", { name: "Propuestas" }).getByRole("listitem");
  await expect(items).toHaveCount(5);
  const expected = [
    ["Café Uno", "Propuesta", "Borrador"],
    ["Panadería Sol", "Leadtita · Programado"],
    ["Café Dos", "Propuesta", "Enviada"],
    ["Kiosco Luna", "Leadtita", "Borrador"],
    ["Ferretería Tres", "Propuesta", "Falló"],
  ];
  for (const [index, texts] of expected.entries()) {
    for (const text of texts) await expect(items.nth(index).getByRole("button")).toContainText(text);
  }
  // El programado lleva un solo chip "Leadtita · Programado" (sin etiqueta de origen aparte).
  await expect(items.nth(1).getByText("Leadtita · Programado", { exact: true })).toHaveCount(1);
  await expect(items.nth(1).getByText("Leadtita", { exact: true })).toHaveCount(0);

  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  const [navBox, asideBox] = [await nav.boundingBox(), await aside.boundingBox()];
  expect(Math.abs(asideBox!.x - (navBox!.x + navBox!.width))).toBeLessThanOrEqual(2);
  expect(Math.abs(asideBox!.height - 900)).toBeLessThanOrEqual(2);
});

test("VER MIS PROPUESTAS: propuestas (también borradores de Leadtita) abren detalle editable; programado de Leadtita, solo lectura y sin Enviar", async ({ page }) => {
  await mockApi(page);
  await page.goto("/propuestas");
  await list(page).getByRole("button", { name: /Café Uno/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Café Uno" })).toBeVisible();
  await expect(message(page)).toHaveValue("Hola, ¿cómo están?");
  await expect(message(page)).toHaveJSProperty("readOnly", false);
  await expect(page.getByRole("button", { name: "Guardar", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar", exact: true })).toBeVisible();

  await list(page).getByRole("button", { name: /Kiosco Luna/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Kiosco Luna" })).toBeVisible();
  await expect(message(page)).toHaveValue("Hola Kiosco Luna, les cuento del catálogo.");
  await expect(message(page)).toHaveJSProperty("readOnly", false);
  await expect(page.getByRole("button", { name: "Guardar", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar", exact: true })).toBeVisible();
  await expect(page.getByText(/Mensaje preparado por Leadtita/)).toHaveCount(0);

  await list(page).getByRole("button", { name: /Panadería Sol/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Panadería Sol" })).toBeVisible();
  await expect(message(page)).toHaveValue("Hola Panadería Sol, les escribo por el catálogo.");
  await expect(message(page)).toHaveJSProperty("readOnly", true);
  await expect(page.getByText(/Mensaje preparado por Leadtita/)).toBeVisible();
  await expect(page.getByRole("main").locator('a[href="/leadtita"]').first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar", exact: true })).toHaveCount(0);
});

test("VER MIS PROPUESTAS: ?campaign= filtra por campaña y oculta los mensajes de Leadtita", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/propuestas?campaign=c1");
  await expect(page.getByText("Campaña: Cafeterías")).toBeVisible();
  const items = list(page).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Café Uno");
  await expect(items.nth(1)).toContainText("Café Dos");
  await expect(list(page).getByText("Leadtita")).toHaveCount(0);
  await expect(list(page).getByText("Panadería Sol")).toHaveCount(0);
  await expect(list(page).getByText("Kiosco Luna")).toHaveCount(0);
  await expect(subsidebar(page).getByText("2 propuestas", { exact: true })).toBeVisible();
  expect(calls.some((path) => path.startsWith("/api/proposals?") && path.includes("campaign=c1"))).toBe(true);
});

test("VER MIS PROPUESTAS: la búsqueda corre en el servidor (encuentra lo no cargado) y avisa si no hay coincidencias", async ({ page }) => {
  const calls = await mockApi(page, { pageSize: 2 });
  await page.goto("/propuestas");
  const items = list(page).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(list(page).getByText("Ferretería Tres")).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Buscar propuestas" });
  await search.fill("Ferretería");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Ferretería Tres");
  await expect(subsidebar(page).getByText("1 propuesta", { exact: true })).toBeVisible();
  expect(calls.some((path) => path.startsWith("/api/proposals?") && path.includes("q=Ferreter"))).toBe(true);
  await search.fill("zzz sin coincidencia");
  await expect(page.getByText("No hay propuestas que coincidan con la búsqueda.")).toBeVisible();
  await expect(items).toHaveCount(0);
  await search.fill("");
  await expect(items).toHaveCount(2);
});

test("VER MIS PROPUESTAS: el contador muestra el total real y 'Cargar más' trae el resto", async ({ page }) => {
  const calls = await mockApi(page, { pageSize: 2 });
  await page.goto("/propuestas");
  const aside = subsidebar(page);
  const items = list(page).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(aside.getByText("5 propuestas", { exact: true })).toBeVisible();
  const more = aside.getByRole("button", { name: "Cargar más" });
  await more.click();
  await expect(items).toHaveCount(4);
  await expect(items.nth(2)).toContainText("Café Dos");
  await expect(aside.getByText("5 propuestas", { exact: true })).toBeVisible();
  await more.click();
  await expect(items).toHaveCount(5);
  await expect(items.nth(4)).toContainText("Ferretería Tres");
  await expect(more).toHaveCount(0);
  expect(calls.filter((path) => path.startsWith("/api/proposals") && path.includes("cursor=")).length).toBe(2);
  // Lo cargado después también se edita: la propuesta de la última página abre su editor.
  await list(page).getByRole("button", { name: /Ferretería Tres/ }).click();
  await expect(message(page)).toHaveValue("Hola, vi su local");
});

test("VER MIS PROPUESTAS: en móvil (390) lista, detalle y Volver a la lista", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto("/propuestas");
  await expect(list(page)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Café Dos" })).toBeHidden();
  await list(page).getByRole("button", { name: /Café Dos/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Café Dos" })).toBeVisible();
  await expect(list(page)).toBeHidden();
  await page.getByRole("button", { name: "Volver a la lista" }).click();
  await expect(list(page)).toBeVisible();
});

test("VER MIS PROPUESTAS: sin propuestas, el estado vacío lleva a Leadtita (sin el input de /explorar)", async ({ page }) => {
  await mockApi(page, { empty: true });
  await page.goto("/propuestas");
  await expect(page.getByRole("heading", { name: "Iniciá propuestas con Leadtita" })).toBeVisible();
  const cta = page.getByRole("link", { name: "Ir a Leadtita" });
  await expect(cta).toHaveAttribute("href", "/leadtita");
  await expect(page.getByText("Las propuestas se crean al explorar", { exact: false })).toHaveCount(0);
  await expect(page.getByText("Vendo servicios")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Web" })).toHaveCount(0);
  await expect(page.getByPlaceholder("Pega tu web", { exact: false })).toHaveCount(0);
  await cta.click();
  await expect(page).toHaveURL(/\/leadtita$/);
});

test("VER MIS PROPUESTAS: ?campaign= sin propuestas muestra el estado vacío del filtro, no el de Leadtita", async ({ page }) => {
  await mockApi(page);
  await page.goto("/propuestas?campaign=c9");
  await expect(page.getByRole("heading", { name: "Esta campaña no tiene propuestas" })).toBeVisible();
  await expect(page.getByText("Iniciá propuestas con Leadtita")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ir a Leadtita" })).toHaveCount(0);
});
