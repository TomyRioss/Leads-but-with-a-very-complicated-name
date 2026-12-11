import { expect, test, type Page, type Route } from "@playwright/test";

// Compartir el WhatsApp de un vendedor con dueño/admin: ajuste del vendedor, Inbox con filtro por vendedor, avatar y "Tomar control".
// Todo /api/* con sesión se simula en el navegador: ningún request llega a PocketBase ni se envía nada. Los 401 pegan al servidor sin cookie (nada se escribe).
const SHOTS = process.env.WA_SHARE_SHOTS;
const BIZ = "b12345678901234";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test.describe("endpoints nuevos sin sesión", () => {
  const cases: [string, string, string][] = [
    ["GET", "/api/integrations/whatsapp/share", ""],
    ["PATCH", "/api/integrations/whatsapp/share", '{"level":"manage"}'],
    ["GET", "/api/lead-suite/inbox/thread?leadId=l1&seller=s1", ""],
    ["POST", "/api/lead-suite/inbox/send", '{"leadId":"l1","seller":"s1","text":"hola"}'],
    ["GET", "/api/lead-suite/inbox/avatar?leadId=l1&account=own&sender=s1", ""],
    ["GET", "/api/lead-suite/inbox?seller=s1", ""],
  ];
  for (const [method, url, body] of cases) {
    test(`COMPARTIR WHATSAPP: ${method} ${url.split("?")[0]} sin sesión responde 401`, async ({ request }) => {
      const response = await request.fetch(url, { method, ...(body ? { data: body, headers: { "Content-Type": "application/json" } } : {}) });
      expect(response.status()).toBe(401);
    });
  }
});

// ---------- Ajuste del vendedor ----------

const seller = { id: "seller-e2e", email: "vende@example.com", name: "Ana", credits: 0, role: "user", kind: "member", access: "ok", trialEndsAt: "" };
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });

async function mockSeller(page: Page) {
  const patches: unknown[] = [];
  let level = "none";
  await page.addInitScript((userId) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-video-seen", "1");
  }, seller.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname.startsWith("/api/leadtita/conversations")) return json(route, request.method() === "GET" ? { conversations: [] } : { ok: true });
    if (pathname === "/api/integrations/whatsapp/share") {
      if (request.method() === "PATCH") {
        const body = JSON.parse(request.postData() ?? "{}") as { level: string };
        patches.push(body);
        level = body.level;
        return json(route, { level });
      }
      return json(route, { businessId: BIZ, role: "seller", canShare: true, level });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user: seller, memberships: [{ businessId: BIZ, businessName: "Mi negocio", role: "seller" }] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/lead-suite/chat/usage") return json(route, { whatsapp: { used: 0, limit: 100 }, gmail: { used: 0, limit: 750, period: "month" }, ai: null, send: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [{ id: BIZ, name: "Mi negocio", domain: "example.com" }], activeId: BIZ });
    if (pathname === "/api/integrations/accounts") {
      const ch = { businessEnabled: false, businessConnected: true, ownConnected: true, selection: "own", effective: "own" };
      return json(route, { businessId: BIZ, role: "seller", channels: { email: { ...ch, ownConnected: false, effective: null }, whatsapp: ch } });
    }
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: searchParams.get("account") === "own" ? null : "5491122334567", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json(route, { items: [] });
    return json(route, {}, 404);
  });
  return patches;
}

test("COMPARTIR WHATSAPP: el vendedor elige qué comparte (default No) y se guarda", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const patches = await mockSeller(page);
  await page.goto("/leadtita");
  await page.getByRole("button", { name: /Canales/ }).click();
  const share = page.getByTestId("whatsapp-share");
  await expect(share).toBeVisible();
  const radio = (name: string) => share.getByRole("radio", { name: new RegExp(`^${name}\\b`) });
  await expect(radio("No")).toHaveAttribute("aria-checked", "true");
  await expect(radio("Ver chats")).toHaveAttribute("aria-checked", "false");
  await radio("Administrar").click();
  await expect(radio("Administrar")).toHaveAttribute("aria-checked", "true");
  await expect(radio("No")).toHaveAttribute("aria-checked", "false");
  expect(patches).toEqual([{ level: "manage" }]);
  if (SHOTS) await page.getByRole("dialog").screenshot({ path: `${SHOTS}/seller-share-setting.png` });
  await radio("No").click();
  await expect(radio("No")).toHaveAttribute("aria-checked", "true");
  expect(patches).toEqual([{ level: "manage" }, { level: "none" }]);
});

// ---------- Inbox de dueño / admin ----------

const owner = { id: "owner-e2e", email: "dueno@example.com", name: "Dueña", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: BIZ, name: "Loruppa", domain: "loruppa.com", summary: "", location: "Argentina", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const lead = (extra: object) => ({ phone: "+54 9 11 5555-0001", email: "hola@cafeuno.com", website: "cafeuno.com", category: "Cafetería", address: "Gorriti 123", ...extra });
const contact = (id: string, leadId: string, leadName: string, at: string) => ({ id, leadId, leadName, channel: "whatsapp", message: "", status: "replied", notes: "Respuesta: me interesa", contactedAt: at, created: at });
const inboxItems = [
  { key: "c1", account: "own", senderId: "s-pedro", preview: "Hola! Me interesa", contact: contact("c1", "l1", "Café Uno", "2026-12-04T10:00:00.000Z"), seller: { id: "s-pedro", name: "Pedro", canManage: true }, lead: lead({}) },
  { key: "c2", account: "own", senderId: "s-lucia", preview: "¿Cuánto sale?", contact: contact("c2", "l2", "Panadería Sol", "2026-12-03T10:00:00.000Z"), seller: { id: "s-lucia", name: "Lucía", canManage: false }, lead: lead({ email: "", website: "" }) },
  { key: "c3", account: "business", preview: "No gracias", contact: contact("c3", "l3", "Bar Tres", "2026-12-01T10:00:00.000Z"), lead: lead({ phone: "+54 9 11 5555-0003" }) },
];
const sellers = [{ id: "s-pedro", name: "Pedro", level: "manage" }, { id: "s-lucia", name: "Lucía", level: "chats" }];

type ThreadMode = "ok" | "revoked";
async function mockOwner(page: Page, { thread = "ok" as ThreadMode, sendStatus = 200 } = {}) {
  const sends: unknown[] = [];
  const inboxUrls: string[] = [];
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), owner.email);
  await page.route(/\/api\//, (route) => json(route, { error: "not_found" }, 404));
  await page.route("**/api/auth/me", (route) => json(route, { user: owner }));
  await page.route("**/api/subscriptions", (route) => json(route, { subscription: null }));
  await page.route("**/api/businesses**", (route) => json(route, { businesses: [business] }));
  await page.route("**/api/sales-campaigns**", (route) => json(route, { campaigns: [] }));
  await page.route("**/api/lead-suite/inbox/avatar**", (route) => {
    const leadId = new URL(route.request().url()).searchParams.get("leadId");
    // Solo el primer lead tiene foto: el resto cae a iniciales.
    return leadId === "l1" ? route.fulfill({ status: 200, body: PNG, contentType: "image/png" }) : route.fulfill({ status: 404 });
  });
  await page.route("**/api/lead-suite/inbox/thread**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (thread === "revoked") return json(route, { error: "forbidden", code: "forbidden" }, 403);
    const manage = params.get("seller") === "s-pedro";
    const sellerName = manage ? "Pedro" : "Lucía";
    return json(route, {
      seller: { id: params.get("seller"), name: sellerName }, canManage: manage, lead: lead({}),
      items: [
        { id: "m1", leadId: params.get("leadId"), leadName: "Café Uno", channel: "whatsapp", message: "Hola, te escribo por el menú digital.", status: "contacted", notes: "", contactedAt: "2026-12-04T09:00:00.000Z", created: "2026-12-04T09:00:00.000Z", from: "seller", fromName: sellerName },
        { id: "m2", leadId: params.get("leadId"), leadName: "Café Uno", channel: "whatsapp", message: "Hola! Me interesa", status: "replied", notes: "Respuesta: Hola! Me interesa", contactedAt: "2026-12-04T10:00:00.000Z", created: "2026-12-04T10:00:00.000Z", from: "lead", fromName: "" },
        { id: "m3", leadId: params.get("leadId"), leadName: "Café Uno", channel: "whatsapp", message: "Te paso el precio por acá.", status: "contacted", notes: "", contactedAt: "2026-12-04T10:30:00.000Z", created: "2026-12-04T10:30:00.000Z", from: "manager", fromName: "Dueña" },
      ],
    });
  });
  await page.route("**/api/lead-suite/inbox/send", (route) => {
    sends.push(JSON.parse(route.request().postData() ?? "{}"));
    return sendStatus === 200 ? json(route, { businessId: BIZ, channel: "whatsapp", status: "queued" }) : json(route, { error: "forbidden", code: "forbidden" }, sendStatus);
  });
  await page.route("**/api/lead-suite/inbox?**", (route) => {
    inboxUrls.push(route.request().url());
    const seller = new URL(route.request().url()).searchParams.get("seller") ?? "all";
    const items = inboxItems.filter((item) => seller === "all" || item.seller?.id === seller);
    return json(route, { businessId: BIZ, nextCursor: null, accountOptions: ["all"], account: "all", accountReady: true, emailSync: false, sellers, seller, items });
  });
  return { sends, inboxUrls };
}

test.use({ viewport: { width: 1280, height: 900 } });

test("COMPARTIR WHATSAPP: Inbox del dueño lista chats de vendedores con filtro por vendedor, datos del lead y avatar con respaldo", async ({ page }) => {
  const { inboxUrls } = await mockOwner(page);
  await page.goto("/propuestas/inbox");
  const list = page.getByRole("list", { name: "Conversaciones con respuesta" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  const first = list.getByRole("listitem").first();
  await expect(first).toContainText("Café Uno");
  await expect(first).toContainText("+54 9 11 5555-0001 · hola@cafeuno.com · cafeuno.com");
  await expect(first).toContainText("Chat de Pedro · puedes responder");
  await expect(list.getByRole("listitem").nth(1)).toContainText("Chat de Lucía");
  await expect(list.getByRole("listitem").nth(2)).toContainText("Cuenta del negocio");
  // Avatar: la foto carga para l1; l2 devuelve 404 y queda con iniciales.
  await expect(first.locator("[data-avatar]")).toHaveAttribute("data-avatar", "photo");
  await expect.poll(() => first.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(list.getByRole("listitem").nth(1).locator("[data-avatar]")).toHaveAttribute("data-avatar", "initials");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/owner-inbox.png` });
  // Filtro por vendedor: pide ?seller=<id> al servidor.
  const filter = page.getByRole("group", { name: "Vendedor" });
  await filter.getByRole("button", { name: "Lucía" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("Panadería Sol");
  expect(inboxUrls.some((url) => new URL(url).searchParams.get("seller") === "s-lucia")).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/owner-inbox-filtered.png` });
});

test("COMPARTIR WHATSAPP: tomar control (administración) envía por el WhatsApp del vendedor y marca quién escribió", async ({ page }) => {
  const { sends } = await mockOwner(page);
  await page.goto("/propuestas/inbox");
  await page.getByRole("button", { name: "Abrir la conversación con Café Uno" }).click();
  const dialog = page.getByTestId("ls-reply-thread");
  await expect(dialog.getByTestId("shared-lead-info")).toContainText("Chat de Pedro");
  await expect(dialog.getByTestId("shared-lead-info")).toContainText("hola@cafeuno.com");
  await expect(dialog.getByTestId("thread-out")).toHaveCount(2);
  await expect(dialog.getByTestId("thread-out").first()).toContainText("Pedro (vendedor)");
  await expect(dialog.getByTestId("thread-out").nth(1)).toContainText("Dueña (dueño/admin)");
  // Sin tomar el control no hay compositor.
  await expect(dialog.getByTestId("thread-send")).toHaveCount(0);
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/take-control-before.png` });
  await dialog.getByTestId("take-control").click();
  await expect(dialog.getByTestId("shared-controlling")).toContainText("Respondes desde el WhatsApp de Pedro");
  await dialog.getByRole("textbox").fill("Te llamo hoy a las 15.");
  await dialog.getByTestId("thread-send").click();
  await expect(dialog.getByRole("status")).toContainText("Sale desde el WhatsApp de Pedro");
  expect(sends).toEqual([{ leadId: "l1", seller: "s-pedro", text: "Te llamo hoy a las 15." }]);
  await expect(dialog.getByText("Tú (dueño/admin) · En cola")).toBeVisible();
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/take-control-sent.png` });
});

test("COMPARTIR WHATSAPP: con Ver chats el dueño solo lee, sin tomar control", async ({ page }) => {
  await mockOwner(page);
  await page.goto("/propuestas/inbox");
  await page.getByRole("button", { name: "Abrir la conversación con Panadería Sol" }).click();
  const dialog = page.getByTestId("ls-reply-thread");
  await expect(dialog.getByTestId("shared-readonly")).toContainText("Lucía compartió sus chats contigo: solo puedes leerlos.");
  await expect(dialog.getByTestId("take-control")).toHaveCount(0);
  await expect(dialog.getByTestId("thread-send")).toHaveCount(0);
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/read-only.png` });
});

test("COMPARTIR WHATSAPP: si el vendedor revoca, el chat deja de mostrarse y no se puede enviar", async ({ page }) => {
  await mockOwner(page, { thread: "revoked" });
  await page.goto("/propuestas/inbox");
  await page.getByRole("button", { name: "Abrir la conversación con Café Uno" }).click();
  const dialog = page.getByTestId("ls-reply-thread");
  await expect(dialog.getByTestId("shared-revoked")).toContainText("Pedro dejó de compartir este chat contigo.");
  await expect(dialog.getByTestId("take-control")).toHaveCount(0);
  await expect(dialog.getByTestId("thread-out")).toHaveCount(0);
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/revoked.png` });
});

test("COMPARTIR WHATSAPP: un 403 al enviar (permiso revocado a mitad) cierra el compositor", async ({ page }) => {
  await mockOwner(page, { sendStatus: 403 });
  await page.goto("/propuestas/inbox");
  await page.getByRole("button", { name: "Abrir la conversación con Café Uno" }).click();
  const dialog = page.getByTestId("ls-reply-thread");
  await dialog.getByTestId("take-control").click();
  await dialog.getByRole("textbox").fill("Hola");
  await dialog.getByTestId("thread-send").click();
  await expect(dialog.getByRole("alert")).toContainText("Ya no tienes permiso para responder desde este WhatsApp.");
  await expect(dialog.getByTestId("thread-send")).toHaveCount(0);
});
