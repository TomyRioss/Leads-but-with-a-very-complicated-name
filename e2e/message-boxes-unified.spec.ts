import { expect, test, type Page } from "@playwright/test";

// Inbox y Outbox (Propuestas listas / Enviados) comparten encabezado, contador, buscador, fila e insignias.
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase (e2e corre contra producción).
const user = { id: "mb-e2e", email: "mb@example.com", name: "MB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const proposal = { id: "p1", businessId: "b1", campaignId: "", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", to: "573000000001", subject: "", body: "Hola", status: "draft", error: "", sentAt: "", created: "2026-12-04T10:00:00.000Z" };
const feedItem = { key: "proposal:p1", kind: "proposal", source: "proposal", id: "p1", channel: "whatsapp", leadName: "Café Uno", to: "573000000001", subject: "", body: "Hola", status: "draft", error: "", sendAt: "", sentAt: "", date: "2026-12-04T10:00:00.000Z" };
const meta = { businessId: "b1", nextCursor: null, accountOptions: ["all"], account: "all", accountReady: true };
const outbox = [
  { id: "o1", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", account: "own", at: "2026-12-04T10:00:00.000Z", subject: "", text: "Hola, te escribo por el menú digital." },
  { id: "o2", leadId: "l2", leadName: "Café Dos", channel: "email", account: "business", at: "2026-12-02T10:00:00.000Z", subject: "Menú digital", text: "Hola equipo, les cuento." },
];
const inbox = [
  { key: "c1", account: "own", preview: "Hola! Me interesa, ¿más info?", contact: { id: "c1", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", message: "", status: "replied", notes: "", contactedAt: "2026-12-04T10:00:00.000Z", created: "2026-12-04T10:00:00.000Z" } },
  { key: "c2", account: "business", preview: "No gracias", contact: { id: "c2", leadId: "l2", leadName: "Panadería Sol", channel: "whatsapp", message: "", status: "replied", notes: "", contactedAt: "2026-12-01T10:00:00.000Z", created: "2026-12-01T10:00:00.000Z" } },
];

async function mockApi(page: Page, { empty = false }: { empty?: boolean } = {}) {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route("**/api/businesses**", (route) => route.fulfill({ json: { businesses: [business] } }));
  await page.route("**/api/sales-campaigns**", (route) => route.fulfill({ json: { campaigns: [] } }));
  await page.route("**/api/proposals**", (route) => route.fulfill({ json: { proposals: [proposal], items: [feedItem], totalItems: 1, nextCursor: null, businessId: "b1" } }));
  await page.route("**/api/lead-suite/outbox**", (route) => {
    const q = (new URL(route.request().url()).searchParams.get("q") ?? "").toLowerCase();
    route.fulfill({ json: { ...meta, items: empty ? [] : outbox.filter((item) => !q || item.leadName.toLowerCase().includes(q)) } });
  });
  await page.route("**/api/lead-suite/inbox**", (route) => route.fulfill({ json: { ...meta, items: empty ? [] : inbox, emailSync: false } }));
}

const cases = [
  { url: "/propuestas", title: "Outbox", count: "1 propuesta", search: "Buscar propuestas", list: "Propuestas" },
  { url: "/propuestas?view=sent", title: "Outbox", count: "2 enviados", search: "Buscar mensajes enviados", list: "Mensajes enviados" },
  { url: "/propuestas/inbox", title: "Inbox", count: "2 conversaciones", search: "Buscar conversaciones", list: "Conversaciones con respuesta" },
];

for (const viewport of [{ width: 440, height: 900 }, { width: 1440, height: 900 }]) {
  for (const item of cases) {
    test(`VER INBOX / OUTBOX: ${item.url} usa el mismo encabezado y fila (${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mockApi(page);
      await page.goto(item.url);
      await expect(page.getByRole("heading", { level: 1, name: item.title })).toBeVisible();
      await expect(page.getByText(item.count, { exact: true })).toBeVisible();
      await expect(page.getByRole("searchbox", { name: item.search })).toBeVisible();
      const row = page.getByRole("list", { name: item.list }).getByRole("listitem").first();
      await expect(row).toContainText("Café Uno");
      await expect(row.locator("time")).toHaveText("4 dic");
      // Logo de marca del canal a la derecha (decorativo en propuestas, con nombre en Inbox/Enviados).
      await expect(row.locator("svg").last()).toBeVisible();
      // Sin desborde horizontal.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
}

test("VER INBOX / OUTBOX: pestañas del Outbox con la activa en lime, enlazadas entre sí", async ({ page }) => {
  await mockApi(page);
  await page.goto("/propuestas?view=sent");
  const tabs = page.getByRole("navigation", { name: "Vistas del Outbox" });
  await expect(tabs.getByRole("link", { name: "Enviados" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "Enviados" })).toHaveCSS("background-color", "rgb(201, 233, 79)");
  await tabs.getByRole("link", { name: "Propuestas listas" }).click();
  await expect(page.getByText("1 propuesta", { exact: true })).toBeVisible();
});

test("VER INBOX / OUTBOX: Enviados e Inbox muestran insignias de estado y cuenta, y el buscador filtra", async ({ page }) => {
  await mockApi(page);
  await page.goto("/propuestas?view=sent");
  const sent = page.getByRole("list", { name: "Mensajes enviados" }).getByRole("listitem");
  await expect(sent).toHaveCount(2);
  await expect(sent.first()).toContainText("Enviado");
  await expect(sent.first()).toContainText("Cuenta personal");
  await page.getByRole("searchbox", { name: "Buscar mensajes enviados" }).fill("Dos");
  await expect(sent).toHaveCount(1);
  await expect(sent.first()).toContainText("Café Dos");
  await expect(page.getByText("1 enviado", { exact: true })).toBeVisible();

  await page.goto("/propuestas/inbox");
  const replies = page.getByRole("list", { name: "Conversaciones con respuesta" }).getByRole("listitem");
  await expect(replies.first()).toContainText("Respondió");
  await page.getByRole("searchbox", { name: "Buscar conversaciones" }).fill("panader");
  await expect(replies).toHaveCount(1);
  await expect(replies.first()).toContainText("Panadería Sol");
  await page.getByRole("searchbox", { name: "Buscar conversaciones" }).fill("zzz");
  await expect(page.getByRole("heading", { name: "No hay respuestas con estos filtros" })).toBeVisible();
});

test("VER INBOX / OUTBOX: estados vacíos de Enviados e Inbox llevan a Leadtita", async ({ page }) => {
  await mockApi(page, { empty: true });
  await page.goto("/propuestas?view=sent");
  await expect(page.getByRole("heading", { name: "Todavía no enviaste mensajes" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir a Leadtita" })).toHaveAttribute("href", "/leadtita");
  await page.goto("/propuestas/inbox");
  await expect(page.getByRole("heading", { name: "Todavía no hay respuestas" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir a Leadtita" })).toHaveAttribute("href", "/leadtita");
});
