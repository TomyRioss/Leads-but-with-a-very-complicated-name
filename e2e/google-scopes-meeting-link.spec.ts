import { expect, test, type Page, type Route } from "@playwright/test";

// Verificación de Google: la app no usa Calendar. Gmail pide solo gmail.send, Drive solo drive.file, y las reuniones
// ofrecen el link "Agregar a Google Calendar". Con sesión, todo /api/* se simula en el navegador: nada llega a PocketBase de
// producción y las escrituras reales están bloqueadas.

const user = { id: "gs-e2e", email: "gs@example.com", name: "GS", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const now = "2026-11-20T12:00:00.000Z";
const CALENDAR_URL = "https://calendar.google.com/calendar/render?action=TEMPLATE&text=Reuni%C3%B3n%20con%20Pizzer%C3%ADa%20Don%20Ugo&dates=20261201T130000Z/20261201T133000Z&details=Leadta&add=ugo%40pizzeria.com";

const lead = { id: "lm1", name: "Pizzería Don Ugo", category: "Pizzería", city: "CABA", phone: "+54 11 5555 0000", website: "", batchId: "abcdefghij12345", contactStatus: "contacted", lastContactedAt: now };
const meetingContact = { id: "ct1", leadId: "lm1", leadName: lead.name, channel: "whatsapp", message: "", status: "meeting", notes: `Pasar el presupuesto\nCalendario: ${CALENDAR_URL}`, contactedAt: now, created: now };
const metrics = {
  range: { from: now, to: now }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
  byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
  byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
};

async function mockApi(page: Page) {
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (request.method() === "POST" && pathname === "/api/lead-suite/contacts") {
      const body = request.postDataJSON() as Record<string, unknown>;
      posted.push({ url: pathname + search, body });
      // El servidor real agrega la línea "Calendario: …" a las notas cuando llega `meeting`.
      return json(route, { contact: { ...meetingContact, id: "ct-new", notes: body.meeting ? `Calendario: ${CALENDAR_URL}` : "" }, lead });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/lead-suite/dashboard") return json(route, { metrics, recentContacts: [], latestReport: null });
    if (pathname === "/api/lead-suite/leads") return json(route, { items: [lead], page: 1, totalPages: 1 });
    if (pathname === "/api/lead-suite/contacts") return json(route, { businessId: "", items: [meetingContact] });
    if (pathname === "/api/batches") return json(route, { batches: [], page: 1, perPage: 100, totalItems: 0, totalPages: 0 });
    return json(route, {});
  });
  return posted;
}

test.describe("sin sesión", () => {
  test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): conectar Google sin sesión redirige a /login", async ({ request }) => {
    const response = await request.get("/api/integrations/google/connect?features=gmail&returnTo=/integraciones", { maxRedirects: 0 });
    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(response.status()).toBeLessThan(400);
    expect(response.headers().location).toContain("/login");
    expect(response.headers().location).not.toContain("accounts.google.com");
  });
});

test("CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): Gmail y Drive piden cada uno solo su permiso y no hay Calendar", async ({ page }) => {
  await mockApi(page);
  await page.goto("/integraciones");

  const gmail = page.getByRole("link", { name: "Conectar Gmail" });
  await expect(gmail).toBeVisible();
  const gmailHref = new URL((await gmail.getAttribute("href")) ?? "", "http://localhost");
  expect(gmailHref.pathname).toBe("/api/integrations/google/connect");
  // El servidor traduce features=gmail a "openid email gmail.send" (ver google.selfcheck.mjs): ni drive.file ni calendar.
  expect(gmailHref.searchParams.get("features")).toBe("gmail");
  expect(gmailHref.search).not.toMatch(/calendar|drive/i);

  const drive = page.getByRole("link", { name: "Conectar Google Drive" });
  await expect(drive).toBeVisible();
  const driveHref = new URL((await drive.getAttribute("href")) ?? "", "http://localhost");
  expect(driveHref.searchParams.get("features")).toBe("drive");
  expect(driveHref.search).not.toMatch(/gmail|calendar/i);

  await expect(page.getByText(/calendar/i)).toHaveCount(0);
});

test("CARGAR CONTACTO (REUNIÓN): al guardar una reunión aparece el link Agregar a Google Calendar", async ({ page }) => {
  const posted = await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await page.getByRole("button", { name: `Cargar contacto: ${lead.name}` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Estado").selectOption("meeting");

  // Sin conexión a Calendar: no se pide ningún permiso, solo fecha y duración.
  await expect(dialog.getByText(/conecta google calendar/i)).toHaveCount(0);
  await dialog.getByLabel("Agregar la reunión a Google Calendar").check();
  await expect(dialog.getByLabel("Fecha y hora de la reunión")).toBeVisible();
  await expect(dialog.getByLabel("Duración")).toBeVisible();
  await expect(dialog.getByText(/meet|invitar/i)).toHaveCount(0);

  await dialog.getByRole("button", { name: "Guardar contacto" }).click();
  const link = dialog.getByRole("link", { name: /Agregar a Google Calendar/ });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href")) ?? "";
  expect(href.startsWith("https://calendar.google.com/calendar/render?action=TEMPLATE")).toBe(true);
  expect(href).toContain("dates=");
  expect(href).toContain("add=");
  await expect(link).toHaveAttribute("target", "_blank");

  expect(posted).toHaveLength(1);
  const meeting = posted[0].body.meeting as { start: string; durationMinutes: number };
  expect(meeting.durationMinutes).toBe(30);
  expect(Number.isNaN(Date.parse(meeting.start))).toBe(false);
  expect(posted[0].body).not.toHaveProperty("calendar");

  await dialog.getByRole("button", { name: "Listo" }).click();
  await expect(dialog).toBeHidden();
});

test("VER HISTORIAL DE CONTACTOS: una reunión guardada muestra Agregar a Google Calendar y no el link crudo", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await page.getByRole("button", { name: `Historial de contactos de ${lead.name}` }).click();
  const history = page.getByRole("region", { name: `Historial de contactos de ${lead.name}` });
  const link = history.getByRole("link", { name: /Agregar a Google Calendar/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", CALENDAR_URL);
  await expect(history.getByText("Pasar el presupuesto")).toBeVisible();
  await expect(history.getByText("Calendario: https", { exact: false })).toHaveCount(0);
});

test("REUNIONES EN LEADTITA: la tarjeta no ofrece Meet ni conectar Calendar y al confirmar muestra Agregar a Google Calendar", async ({ page }) => {
  const MEETING_TOKEN = "meeting-token-e2e";
  const confirms: Record<string, unknown>[] = [];
  await page.addInitScript((id) => {
    localStorage.setItem("leadta:leadtita-history-owner", id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-permission", "ask");
  }, user.id);
  const start = new Date(Date.now() + 2 * 24 * 3_600_000).toISOString();
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      const actions = [{ type: "pending_change", token: MEETING_TOKEN, change: { kind: "create_meeting", leadName: "Café Central", data: {}, extra: { title: "Reunión con Café Central", start, durationMinutes: 30, attendee: "hola@cafecentral.com" } } }];
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify({ reply: "Confirmá la reunión.", actions })}\n\n` });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      confirms.push(request.postDataJSON() as Record<string, unknown>);
      return json({ result: { leadName: "Café Central", summary: { calendarUrl: CALENDAR_URL } } });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });

  await page.goto("/leadtita");
  await page.getByLabel("Mensaje", { exact: true }).fill("Agendá una reunión con Café Central");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();

  const card = page.getByRole("article", { name: "Agendar reunión con Café Central" });
  await expect(card).toBeVisible();
  await expect(card.getByLabel("Título")).toHaveValue("Reunión con Café Central");
  await expect(card.getByText(/Agregar a hola@cafecentral.com como invitado/)).toBeVisible();
  await expect(card.getByText(/meet/i)).toHaveCount(0);
  await expect(card.getByText(/conecta google calendar|conectar calendar/i)).toHaveCount(0);

  await card.getByRole("button", { name: "Confirmar" }).click();
  await expect(card.getByText("Confirmado")).toBeVisible();
  const link = page.getByRole("link", { name: "Agregar a Google Calendar" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", CALENDAR_URL);
  expect(confirms).toHaveLength(1);
  expect(confirms[0]).toMatchObject({ token: MEETING_TOKEN, edits: { title: "Reunión con Café Central", durationMinutes: 30, invite: true } });
  expect(confirms[0].edits).not.toHaveProperty("meet");
});
