import { expect, test, type Page, type Route } from "@playwright/test";

// Equipos: el dueño y los administradores leen las conversaciones de Leadtita del equipo (solo lectura).
// Todo /api/* se simula en el navegador: nada llega al PocketBase de producción.

const user = { id: "own-1", email: "owner@example.com", name: "Dueña", credits: 900, role: "user", kind: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const members = [
  { id: "m0", userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", monthlyCap: 0, spentThisMonth: 0, active: true },
  { id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", monthlyCap: 0, spentThisMonth: 0, active: true },
];
const ana = { id: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller" };
const activity = {
  items: [
    { id: "a-ana", actor: ana, action: "leadtita_message", targetType: "conversation", targetId: "conv1", credits: 0, meta: { turnId: "t1" }, created: "2026-12-01T12:00:00.000Z" },
    { id: "a-owner", actor: { id: "own-1", name: "Dueña", email: "owner@example.com", role: "owner" }, action: "leadtita_message", targetType: "conversation", targetId: "conv9", credits: 0, meta: null, created: "2026-12-01T11:00:00.000Z" },
    { id: "a-search", actor: ana, action: "lead_search", targetType: "batch", targetId: "x", credits: 25, meta: { query: "dentistas en Córdoba" }, created: "2026-12-01T10:00:00.000Z" },
  ],
  page: 1,
  totalPages: 1,
  summary: { byMember: [{ userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", credits: 25, searches: 1, leads: 0, messages: 1, lastActiveAt: "2026-12-01T12:00:00.000Z" }] },
};
const at = (iso: string) => Date.parse(iso);
const conversation = {
  id: "conv1", title: "Dentistas en Córdoba", archived: false, actor: ana, messageCount: 4, truncated: false,
  messages: [
    { role: "user", content: "Buscame dentistas en Córdoba y armá un mensaje", at: at("2026-12-01T11:59:50.000Z"), attachments: [{ name: "clientes.csv", kind: "csv", rows: 40, source: "upload" }], tools: [], generated: [] },
    { role: "assistant", content: "Encontré 12 dentistas. Te dejo un mensaje sugerido.", at: at("2026-12-01T11:59:58.000Z"), attachments: [], tools: ["message_suggestions"],
      generated: [{ leadName: "Clínica Sonrisa", messages: [{ channel: "whatsapp", subject: "", text: "Hola, vi su clínica y quería ofrecerle una agenda online." }] }] },
    { role: "user", content: "Revisá este archivo", at: at("2026-12-01T12:00:10.000Z"), attachments: [], tools: [], generated: [] },
    { role: "assistant", content: "", redacted: "drive", at: at("2026-12-01T12:00:20.000Z"), attachments: [], tools: [], generated: [] },
  ],
};

type Options = { role?: "owner" | "admin"; conversationStatus?: number };

async function mockApi(page: Page, options: Options = {}) {
  const { role = "owner", conversationStatus = 200 } = options;
  const calls: string[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    calls.push(pathname);
    if (pathname === "/api/auth/me") return json(route, { user, memberships: [] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: "b1" });
    if (pathname === "/api/teams") return json(route, { business: { id: "b1", name: "Loruppa" }, role, members, invites: [] });
    if (pathname === "/api/teams/activity") return json(route, activity);
    if (pathname === "/api/teams/activity/a-ana/conversation") return conversationStatus === 200 ? json(route, { conversation }) : json(route, { error: "forbidden" }, conversationStatus);
    return json(route, {});
  });
  return calls;
}

async function openActivity(page: Page) {
  await page.goto("/teams");
  await page.getByRole("tab", { name: "Actividad" }).click();
  await expect(page.getByRole("table", { name: "Actividad del equipo" })).toBeVisible();
}

const shot = (name: string) => (process.env.TEAMS_SHOT ? { path: `${process.env.TEAMS_SHOT}-${name}.png` } : null);

test.describe("CONVERSACIONES DEL EQUIPO", () => {
  test("VER CONVERSACIÓN DE UN MIEMBRO: el dueño abre el diálogo de solo lectura desde la fila", async ({ page }) => {
    const calls = await mockApi(page);
    await openActivity(page);
    // Solo las filas "Mensaje a Leadtita" tienen el acceso.
    await expect(page.getByRole("button", { name: /Ver la conversación de/ })).toHaveCount(2);
    await page.getByRole("button", { name: "Ver la conversación de Ana Pérez con Leadtita" }).click();

    const dialog = page.getByRole("dialog", { name: "Dentistas en Córdoba" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Solo lectura.")).toBeVisible();
    await expect(dialog.getByText("Buscame dentistas en Córdoba y armá un mensaje")).toBeVisible();
    await expect(dialog.getByText("clientes.csv")).toBeVisible();
    await expect(dialog.getByText("Hola, vi su clínica y quería ofrecerle una agenda online.")).toBeVisible();
    await expect(dialog.getByText("Respuesta oculta: se armó con un archivo de Google Drive.")).toBeVisible();
    await expect(dialog.getByText("4 mensajes")).toBeVisible();
    expect(calls).toContain("/api/teams/activity/a-ana/conversation");
    const target = shot("desktop");
    if (target) await page.screenshot(target);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Ver la conversación de Ana Pérez con Leadtita" })).toBeFocused();
  });

  test("VER CONVERSACIÓN DE UN MIEMBRO: el administrador no ve el acceso en las filas del dueño", async ({ page }) => {
    await mockApi(page, { role: "admin" });
    await openActivity(page);
    await expect(page.getByRole("button", { name: /Ver la conversación de/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Ver la conversación de Ana Pérez con Leadtita" })).toBeVisible();
  });

  test("VER CONVERSACIÓN DE UN MIEMBRO: si el servidor rechaza, el diálogo muestra el error", async ({ page }) => {
    await mockApi(page, { conversationStatus: 403 });
    await openActivity(page);
    await page.getByRole("button", { name: "Ver la conversación de Ana Pérez con Leadtita" }).click();
    await expect(page.getByRole("dialog")).toContainText("No tenés permiso para hacer esto.");
  });

  test("VER CONVERSACIÓN DE UN MIEMBRO: en móvil el diálogo cabe sin scroll horizontal", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await mockApi(page);
    await openActivity(page);
    await page.getByRole("button", { name: "Ver la conversación de Ana Pérez con Leadtita" }).click();
    const dialog = page.getByRole("dialog", { name: "Dentistas en Córdoba" });
    await expect(dialog.getByText("Buscame dentistas en Córdoba y armá un mensaje")).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const target = shot("mobile");
    if (target) await page.screenshot(target);
  });

  test("VER CONVERSACIÓN DE UN MIEMBRO: la API privada exige sesión", async ({ request }) => {
    expect((await request.get("/api/teams/activity/abc123/conversation")).status()).toBe(401);
  });
});
