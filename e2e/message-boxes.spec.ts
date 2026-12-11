import { expect, test, type Page, type Route } from "@playwright/test";

// "Mis propuestas" como desplegable (Inbox / Outbox). Todo /api/* se simula en el navegador: ningún request llega a PocketBase (e2e corre contra producción).
const user = { id: "mb-e2e", email: "mb@example.com", name: "MB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

const contact = (id: string, leadId: string, leadName: string, channel: "whatsapp" | "email", status: "contacted" | "replied", at: string, extra: Record<string, unknown> = {}) =>
  ({ id, leadId, leadName, channel, message: "", status, notes: "", contactedAt: at, created: at, ...extra });

// Respuestas ya ordenadas como las entrega el servidor: más reciente primero, una por lead.
const inboxAll = [
  { key: "r1", account: "business", preview: "Gracias, nos interesa. ¿Cuándo podemos hablar?", contact: contact("r1", "lead1", "Pizzería Don Carlos", "whatsapp", "replied", "2026-12-04T15:00:00.000Z", { notes: "Respuesta: Gracias, nos interesa. ¿Cuándo podemos hablar?" }) },
  { key: "r2", account: "own", preview: "Mandame el menú por favor", contact: contact("r2", "lead2", "Café Armenia", "whatsapp", "replied", "2026-12-03T11:00:00.000Z", { notes: "Respuesta: Mandame el menú por favor" }) },
  { key: "r3", account: "business", preview: "Hoy no puedo, escribime el lunes", contact: contact("r3", "lead3", "Ferretería Sur", "whatsapp", "replied", "2026-12-01T09:00:00.000Z", { notes: "Respuesta: Hoy no puedo, escribime el lunes" }) },
];
const outboxAll = [
  { id: "m1", leadId: "lead1", leadName: "Pizzería Don Carlos", channel: "whatsapp", account: "business", at: "2026-12-04T14:00:00.000Z", subject: "", text: "Hola Carlos, te escribo por el menú digital." },
  { id: "m2", leadId: "lead2", leadName: "Café Armenia", channel: "email", account: "own", at: "2026-12-03T10:00:00.000Z", subject: "Menú digital", text: "Hola equipo, les dejo la propuesta." },
  { id: "m3", leadId: "lead3", leadName: "Ferretería Sur", channel: "whatsapp", account: "business", at: "2026-12-01T08:00:00.000Z", subject: "", text: "Buen día, ¿tienen un minuto?" },
];
const proposals = [
  { id: "p1", businessId: "b1", campaignId: "", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", to: "573000000001", subject: "", body: "Hola, ¿cómo están?", status: "draft", error: "", sentAt: "", created: "2026-11-24T10:00:00.000Z" },
];
const feedItem = (p: (typeof proposals)[number]) => ({ key: `proposal:${p.id}`, kind: "proposal", source: "proposal", id: p.id, channel: p.channel, leadName: p.leadName, to: p.to, subject: p.subject, body: p.body, status: p.status, error: "", sendAt: "", sentAt: "", date: p.created });

type Options = { accountOptions?: string[]; accountReady?: boolean; pageSize?: number; empty?: boolean };

/** Calls = los GET a inbox/outbox con sus params; el servidor simulado aplica account/channel/q y pagina con cursor "oN". */
async function mockApi(page: Page, options: Options = {}) {
  const { accountOptions = ["all"], accountReady = true, pageSize = 25, empty = false } = options;
  const calls: string[] = [];
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\/|\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: "b1" } }));
  await page.route(/\/api\/sales-campaigns/, (route) => route.fulfill({ json: { businessId: "b1", campaigns: [] } }));
  await page.route(/\/api\/proposals(\/|\?|$)/, (route) => route.fulfill({ json: { businessId: "b1", proposals: empty ? [] : proposals, items: empty ? [] : proposals.map(feedItem), totalItems: empty ? 0 : proposals.length, nextCursor: null } }));
  await page.route(/\/api\/lead-suite\/(inbox|outbox)/, (route: Route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname.split("/").pop() + url.search);
    const account = url.searchParams.get("account") ?? "all";
    const channel = url.searchParams.get("channel") ?? "all";
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const inbox = url.pathname.endsWith("/inbox");
    const base = (inbox ? inboxAll : outboxAll) as Array<Record<string, unknown> & { account: string; contact?: { channel: string }; channel?: string }>;
    const filtered = (empty ? [] : base)
      .filter((item) => account === "all" || item.account === account)
      .filter((item) => channel === "all" || (item.contact?.channel ?? item.channel) === channel)
      .filter((item) => !q || JSON.stringify(item).toLowerCase().includes(q));
    const cursor = url.searchParams.get("cursor");
    const start = cursor ? Number(cursor.slice(1)) : 0;
    const items = filtered.slice(start, start + pageSize);
    const nextCursor = start + pageSize < filtered.length ? `o${start + pageSize}` : null;
    return route.fulfill({ json: { businessId: "b1", items, nextCursor, accountOptions, account, accountReady, ...(inbox ? { emailSync: false } : {}) } });
  });
  await page.route(/\/api\/lead-suite\/contacts\?leadId=/, (route) => {
    const leadId = new URL(route.request().url()).searchParams.get("leadId");
    const at = "2026-12-04T14:00:00.000Z";
    return route.fulfill({ json: { items: [
      contact("r1", leadId!, "Pizzería Don Carlos", "whatsapp", "replied", "2026-12-04T15:00:00.000Z", { notes: "Respuesta: Gracias, nos interesa. ¿Cuándo podemos hablar?" }),
      contact("m1", leadId!, "Pizzería Don Carlos", "whatsapp", "contacted", at, { message: "Hola Carlos, te escribo por el menú digital." }),
    ] } });
  });
  return calls;
}

// Capturas opcionales: BOX_SHOTS=<carpeta> las guarda ahí (sin la variable no hace nada).
const shot = (page: Page, name: string) => (process.env.BOX_SHOTS ? page.screenshot({ path: `${process.env.BOX_SHOTS}/${name}.png` }) : Promise.resolve(undefined));
const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });
const group = (page: Page) => nav(page).getByRole("button", { name: "Mis propuestas" });
const names = async (page: Page, listName: string) => (await page.getByRole("list", { name: listName }).getByRole("listitem").locator("span.truncate.font-semibold").allTextContents());

test("SIDEBAR MIS PROPUESTAS: desplegable con Inbox y Outbox, accesible y con el activo en lima", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page);

  // En una página fuera del grupo arranca cerrado.
  await page.goto("/campanas");
  await expect(group(page)).toHaveAttribute("aria-expanded", "false");
  await expect(nav(page).getByRole("link", { name: "Inbox" })).toBeHidden();
  // Hover: el avión pasa a chevron (ChevronRight cerrado).
  const plane = group(page).locator("svg.lucide-send");
  const chevron = group(page).locator("svg.lucide-chevron-right").first();
  await expect(plane).toHaveCSS("opacity", "1");
  await expect(chevron).toHaveCSS("opacity", "0");
  await group(page).hover();
  await expect(plane).toHaveCSS("opacity", "0");
  await expect(chevron).toHaveCSS("opacity", "1");
  await shot(page, "sidebar-hover-chevron-desktop");

  // Teclado: Enter abre, y el chevron pasa a ChevronDown; Enter de nuevo cierra.
  await group(page).focus();
  await page.keyboard.press("Enter");
  await expect(group(page)).toHaveAttribute("aria-expanded", "true");
  await expect(nav(page).getByRole("link", { name: "Inbox" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Outbox" })).toBeVisible();
  await expect(group(page).locator("svg.lucide-chevron-down").first()).toBeAttached();
  await page.keyboard.press("Enter");
  await expect(group(page)).toHaveAttribute("aria-expanded", "false");
  await expect(nav(page).getByRole("link", { name: "Inbox" })).toBeHidden();

  // Ir a Inbox: el grupo queda abierto y el subítem activo va en lima.
  await group(page).click();
  await nav(page).getByRole("link", { name: "Inbox" }).click();
  await expect(page).toHaveURL(/\/propuestas\/inbox$/);
  await expect(group(page)).toHaveAttribute("aria-expanded", "true");
  const inbox = nav(page).getByRole("link", { name: "Inbox" });
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(inbox).toHaveCSS("background-color", /^(color\(srgb 0\.[78]|rgb\(2[0-3]\d, 2[34]\d)/);
  await expect(nav(page).getByRole("link", { name: "Outbox" })).not.toHaveAttribute("aria-current", "page");
  await shot(page, "sidebar-open-desktop");

  // Outbox (la ruta de siempre) marca Outbox.
  await nav(page).getByRole("link", { name: "Outbox" }).click();
  await expect(page).toHaveURL(/\/propuestas$/);
  await expect(nav(page).getByRole("link", { name: "Outbox" })).toHaveAttribute("aria-current", "page");
});

test("SIDEBAR MIS PROPUESTAS: en móvil abre desde el menú y muestra Inbox y Outbox", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto("/campanas");
  await page.getByRole("button", { name: "Abrir menú" }).click();
  await expect(group(page)).toBeVisible();
  // Sin hover (táctil) el chevron fijo al final avisa que se despliega.
  await group(page).click();
  await expect(nav(page).getByRole("link", { name: "Inbox" })).toBeVisible();
  await shot(page, "sidebar-open-mobile");
  await nav(page).getByRole("link", { name: "Inbox" }).click();

  await expect(page).toHaveURL(/\/propuestas\/inbox$/);
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
});

test("INBOX: conversaciones con respuesta, la más reciente primero, filtros de cuenta/canal y hilo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await mockApi(page, { accountOptions: ["all", "own", "business"] });
  await page.goto("/propuestas/inbox");
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toEqual(["Pizzería Don Carlos", "Café Armenia", "Ferretería Sur"]);
  await expect(page.getByTestId("inbox-email-note")).toContainText("Las respuestas por correo todavía no se sincronizan");
  await shot(page, "inbox-desktop");

  // Alternador de cuenta: pide al servidor y filtra.
  const accounts = page.getByRole("group", { name: "Cuenta" });
  await expect(accounts.getByRole("button", { name: "Todas" })).toHaveAttribute("aria-pressed", "true");
  await accounts.getByRole("button", { name: "Personal" }).click();
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toEqual(["Café Armenia"]);
  expect(calls.some((call) => call.includes("account=own"))).toBe(true);
  await accounts.getByRole("button", { name: "Negocio" }).click();
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toEqual(["Pizzería Don Carlos", "Ferretería Sur"]);

  // Canal correo: sin respuestas por mail todavía.
  await page.getByRole("group", { name: "Canal" }).getByRole("button", { name: "Correo" }).click();
  await expect(page.getByRole("heading", { name: "No hay respuestas con estos filtros" })).toBeVisible();
  await page.getByRole("group", { name: "Canal" }).getByRole("button", { name: "WhatsApp" }).click();
  await accounts.getByRole("button", { name: "Todas" }).click();
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toHaveLength(3);
  await expect(page.getByRole("note")).toHaveCount(0);

  // Abrir una conversación muestra el hilo (envío y respuesta).
  await page.getByRole("button", { name: "Abrir la conversación con Pizzería Don Carlos" }).click();
  const thread = page.getByTestId("ls-reply-thread");
  await expect(thread).toBeVisible();
  await expect(thread.getByTestId("thread-in")).toContainText("Gracias, nos interesa");
  await expect(thread.getByTestId("thread-out")).toContainText("te escribo por el menú digital");
  await shot(page, "inbox-thread-desktop");
});

test("INBOX: vendedor sin cuenta del negocio no ve el alternador; paginado con Ver más", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, { accountOptions: ["own"], pageSize: 2 });
  await page.goto("/propuestas/inbox");
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toHaveLength(2);
  await expect(page.getByRole("group", { name: "Cuenta" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ver más" }).click();
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toEqual(["Pizzería Don Carlos", "Café Armenia", "Ferretería Sur"]);
  await expect(page.getByRole("button", { name: "Ver más" })).toHaveCount(0);
});

test("INBOX: sin respuestas muestra el estado vacío; migración pendiente avisa del filtro", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, { empty: true, accountOptions: ["all", "own", "business"], accountReady: false });
  await page.goto("/propuestas/inbox");
  await expect(page.getByRole("heading", { name: "Todavía no hay respuestas" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir a Leadtita" })).toBeVisible();
  await page.getByRole("group", { name: "Cuenta" }).getByRole("button", { name: "Personal" }).click();
  await expect(page.getByRole("status").filter({ hasText: "El filtro por cuenta se activa" })).toBeVisible();
});

test("OUTBOX: enviados del más nuevo al más viejo, búsqueda, filtros y hilo; propuestas listas se conservan", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await mockApi(page, { accountOptions: ["all", "own", "business"] });
  await page.goto("/propuestas");
  // Propuestas listas (lo de siempre) con las pestañas del Outbox.
  await expect(page.getByRole("heading", { name: "Outbox", level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Propuestas" }).getByRole("listitem")).toHaveCount(1);
  const tabs = page.getByRole("navigation", { name: "Vistas del Outbox" });
  await expect(tabs.getByRole("link", { name: "Propuestas listas" })).toHaveAttribute("aria-current", "page");
  await shot(page, "outbox-proposals-desktop");

  await tabs.getByRole("link", { name: "Enviados" }).click();
  await expect(page).toHaveURL(/\/propuestas\?view=sent$/);
  await expect.poll(() => names(page, "Mensajes enviados")).toEqual(["Pizzería Don Carlos", "Café Armenia", "Ferretería Sur"]);
  await expect(page.locator("[data-sent-detail]")).toContainText("Pizzería Don Carlos");
  await shot(page, "outbox-sent-desktop");
  await expect(nav(page).getByRole("link", { name: "Outbox" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("group", { name: "Cuenta" }).getByRole("button", { name: "Personal" }).click();
  await expect.poll(() => names(page, "Mensajes enviados")).toEqual(["Café Armenia"]);
  await page.getByRole("group", { name: "Cuenta" }).getByRole("button", { name: "Todas" }).click();
  await page.getByRole("group", { name: "Canal" }).getByRole("button", { name: "Correo" }).click();
  await expect.poll(() => names(page, "Mensajes enviados")).toEqual(["Café Armenia"]);
  await page.getByRole("group", { name: "Canal" }).getByRole("button", { name: "Todos" }).click();

  await page.getByRole("searchbox", { name: "Buscar mensajes enviados" }).fill("ferretería");
  await expect.poll(() => names(page, "Mensajes enviados")).toEqual(["Ferretería Sur"]);
  expect(calls.some((call) => call.startsWith("outbox") && call.includes("q=ferreter"))).toBe(true);

  await expect(page.locator("[data-sent-detail]")).toContainText("Ferretería Sur");
  await page.getByRole("button", { name: "Ver conversación" }).click();
  await expect(page.getByTestId("ls-reply-thread")).toBeVisible();
});

test("OUTBOX móvil: lista de enviados sin desbordes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { accountOptions: ["all", "own", "business"] });
  await page.goto("/propuestas?view=sent");
  await expect.poll(() => names(page, "Mensajes enviados")).toHaveLength(3);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "outbox-sent-mobile");
  await page.goto("/propuestas/inbox");
  await expect.poll(() => names(page, "Conversaciones con respuesta")).toHaveLength(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, "inbox-mobile");
});

test("INBOX / OUTBOX: sin sesión responden 401 y parámetros inválidos nunca llegan a la base", async ({ request }) => {
  for (const path of ["inbox", "outbox"]) {
    expect((await request.get(`/api/lead-suite/${path}`)).status()).toBe(401);
    expect((await request.get(`/api/lead-suite/${path}?account=x&channel=y&cursor=z`)).status()).toBe(401);
  }
});
