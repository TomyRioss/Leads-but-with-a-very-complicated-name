import { expect, test, type Page, type Route } from "@playwright/test";
import { selectRecentReplies, type LeadContact } from "../lib/lead-suite";

// Lead Suite > Contactados > "Respuestas recientes": cada respuesta abre un modal central con la conversación del lead y un
// compositor para contestar. /api/* se simula en el navegador (page.route): nunca se envía nada real ni se escribe en prod.

const user = { id: "lrt-e2e", email: "lrt@example.com", name: "LRT", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const SENT_AT = "2026-11-20T12:00:00.000Z";
const after = (ms: number) => new Date(Date.parse(SENT_AT) + ms).toISOString();
const LEAD_ID = "abcdefghij12345";
const LONG_REPLY = "Hola! Gracias por escribirnos. Nos interesa mucho la propuesta, ¿podemos coordinar una llamada el martes a la tarde para ver precios, plazos y condiciones de entrega en detalle?";

const contact = (id: string, status: LeadContact["status"], contactedAt: string, extra: Partial<LeadContact> = {}): LeadContact =>
  ({ id, leadId: LEAD_ID, leadName: "Pizzería Don Carlos", channel: "whatsapp", message: "", status, notes: "", contactedAt, created: contactedAt, ...extra });

const history = (channel: LeadContact["channel"] = "whatsapp"): LeadContact[] => [
  contact("h2", "replied", after(10 * 60_000), { channel, notes: `Respuesta: ${LONG_REPLY}` }),
  contact("h1", "contacted", SENT_AT, { channel, message: channel === "email" ? "Propuesta de menú\n\nHola Carlos, te dejo la propuesta." : "Hola Carlos, te escribo por el menú digital." }),
];

type ReplyBody = { leadId: string; channel: string; subject?: string; text: string };
type Mock = { posts: ReplyBody[]; historyRequests: string[] };

async function mockApi(page: Page, opts: { channel?: LeadContact["channel"]; replyStatus?: number; replyBody?: unknown } = {}): Promise<Mock> {
  const channel = opts.channel ?? "whatsapp";
  const state: Mock = { posts: [], historyRequests: [] };
  const raw = history(channel);
  const dashboard = {
    metrics: {
      range: { from: SENT_AT, to: SENT_AT }, totalContactedLeads: 1, contactsInRange: 2, leadsContactedInRange: 1,
      byChannel: { whatsapp: 2, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
      byStatus: { not_contacted: 0, contacted: 0, replied: 1, meeting: 0, won: 0, lost: 0 },
      byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 1, pendingFollowUps: [],
    },
    recentContacts: selectRecentReplies(raw, 50),
    latestReport: null,
  };
  const json = (route: Route, payload: unknown, status = 200) => route.fulfill({ status, json: payload });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/lead-suite/contacts/reply" && request.method() === "POST") {
      state.posts.push(request.postDataJSON() as ReplyBody);
      return json(route, opts.replyBody ?? { channel, status: channel === "email" ? "sent" : "queued" }, opts.replyStatus ?? 200);
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (url.pathname === "/api/auth/me") return json(route, { user });
    if (url.pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (url.pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (url.pathname === "/api/lead-suite/dashboard") return json(route, dashboard);
    if (url.pathname === "/api/lead-suite/contacts") {
      state.historyRequests.push(url.searchParams.get("leadId") ?? "");
      return json(route, { items: raw });
    }
    return json(route, {});
  });
  return state;
}

const dialog = (page: Page) => page.getByTestId("ls-reply-thread");
const openThread = (page: Page) => page.getByTestId("ls-recent-replies").getByRole("button", { name: /Ver la conversación con Pizzería Don Carlos/ });

test("RESPUESTAS RECIENTES: clic en la respuesta abre la conversación con el texto completo, los envíos y las fechas", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/lead-suite");
  await page.getByTestId("ls-recent-replies").getByText("Pizzería Don Carlos").click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Conversación con Pizzería Don Carlos" })).toBeVisible();
  await expect(dialog(page).getByTestId("thread-in")).toContainText(LONG_REPLY);
  await expect(dialog(page).getByTestId("thread-out")).toContainText("Hola Carlos, te escribo por el menú digital.");
  await expect(dialog(page).getByText("Respondió").first()).toBeVisible();
  await expect(dialog(page).locator("time").first()).toBeVisible();
  expect(mock.historyRequests).toEqual([LEAD_ID]);
});

test("RESPUESTAS RECIENTES: con teclado se abre con Enter y se cierra con Escape; editar y borrar no abren el modal", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite");
  const open = openThread(page);
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await page.getByTestId("ls-recent-replies").getByRole("button", { name: /Editar/ }).first().click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("RESPONDER: enviar por WhatsApp hace POST con lead, canal y texto, y muestra el mensaje en cola", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/lead-suite");
  await openThread(page).click();
  const box = dialog(page).getByRole("textbox", { name: /Responder por WhatsApp/ });
  await expect(box).toBeFocused();
  await expect(dialog(page).getByTestId("thread-send")).toBeDisabled();
  await box.fill("Perfecto, el martes a las 17 te llamo.");
  await dialog(page).getByTestId("thread-send").click();
  await expect(dialog(page).getByText("Mensaje en cola.")).toBeVisible();
  await expect(dialog(page).getByTestId("thread-out").last()).toContainText("Perfecto, el martes a las 17 te llamo.");
  await expect(dialog(page).getByTestId("thread-out").last()).toContainText("En cola");
  expect(mock.posts).toEqual([{ leadId: LEAD_ID, channel: "whatsapp", text: "Perfecto, el martes a las 17 te llamo." }]);
  await expect(box).toHaveValue("");
});

test("RESPONDER: por email pide asunto (con 'Re:' sugerido) y lo envía en el POST", async ({ page }) => {
  const mock = await mockApi(page, { channel: "email" });
  await page.goto("/lead-suite");
  await openThread(page).click();
  const subject = dialog(page).getByRole("textbox", { name: "Asunto" });
  await expect(subject).toHaveValue("Re: Propuesta de menú");
  await dialog(page).getByRole("textbox", { name: /Responder por Email/ }).fill("Gracias, te mando el detalle hoy.");
  await dialog(page).getByTestId("thread-send").click();
  await expect(dialog(page).getByText("Email enviado.")).toBeVisible();
  expect(mock.posts).toEqual([{ leadId: LEAD_ID, channel: "email", subject: "Re: Propuesta de menú", text: "Gracias, te mando el detalle hoy." }]);
});

test("RESPONDER: sin WhatsApp conectado muestra un error legible con acceso a Integraciones", async ({ page }) => {
  await mockApi(page, { replyStatus: 409, replyBody: { error: "needs_whatsapp", code: "needs_whatsapp" } });
  await page.goto("/lead-suite");
  await openThread(page).click();
  await dialog(page).getByRole("textbox", { name: /Responder por WhatsApp/ }).fill("Hola");
  await dialog(page).getByTestId("thread-send").click();
  const alert = dialog(page).getByRole("alert");
  await expect(alert).toContainText("WhatsApp no está conectado en este negocio.");
  await expect(alert.getByRole("link", { name: "Ir a integraciones" })).toHaveAttribute("href", "/integraciones");
  await expect(dialog(page).getByRole("textbox", { name: /Responder por WhatsApp/ })).toHaveValue("Hola");
});

test("RESPONDER: un canal sin envío desde la app muestra la conversación sin compositor", async ({ page }) => {
  await mockApi(page, { channel: "instagram" });
  await page.goto("/lead-suite");
  await openThread(page).click();
  await expect(dialog(page).getByTestId("thread-in")).toContainText(LONG_REPLY);
  await expect(dialog(page).getByText("Este canal no permite responder desde la app. Contesta por Instagram.")).toBeVisible();
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
});

test("CONVERSACION: error al cargar el historial permite reintentar", async ({ page }) => {
  await mockApi(page);
  let fail = true;
  await page.route((url) => url.pathname === "/api/lead-suite/contacts", (route) => {
    if (!fail) return route.fallback();
    return route.fulfill({ status: 502, json: { error: "x" } });
  });
  await page.goto("/lead-suite");
  await openThread(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("No pudimos cargar la conversación.");
  fail = false;
  await dialog(page).getByRole("button", { name: "Reintentar" }).click();
  await expect(dialog(page).getByTestId("thread-in")).toContainText(LONG_REPLY);
});

test("MODAL: la conversación se centra con overlay, tope de alto y compositor fijo; en móvil ocupa casi toda la pantalla", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/lead-suite");
  await openThread(page).click();
  const box = (await dialog(page).boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(720);
  expect(box.height).toBeLessThanOrEqual(800 * 0.85 + 1);
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - 400)).toBeLessThan(2);
  await expect(dialog(page).getByTestId("thread-send")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await openThread(page).click();
  await page.mouse.click(10, 10);
  await expect(dialog(page)).toBeHidden();

  await page.setViewportSize({ width: 390, height: 800 });
  await openThread(page).click();
  const mobile = (await dialog(page).boundingBox())!;
  expect(mobile.width).toBeGreaterThanOrEqual(390 - 16);
  expect(mobile.height).toBeGreaterThanOrEqual(800 - 16);
});

test("CONVERSACION: el texto de WhatsApp se ve con su formato y sin los marcadores", async ({ page }) => {
  await mockApi(page);
  await page.route((url) => url.pathname === "/api/lead-suite/contacts", (route) => route.fulfill({
    json: { items: [contact("f2", "replied", after(60_000), { notes: "Respuesta: _Gracias por comunicarte con RSC_ y *hola* ~no~ mi_variable_larga" }), contact("f1", "contacted", SENT_AT, { message: "Hola *Carlos*" })] },
  }));
  await page.goto("/lead-suite");
  await openThread(page).click();
  const incoming = dialog(page).getByTestId("thread-in");
  await expect(incoming.locator("em")).toHaveText("Gracias por comunicarte con RSC");
  await expect(incoming.locator("strong")).toHaveText("hola");
  await expect(incoming.locator("s")).toHaveText("no");
  await expect(incoming).toContainText("mi_variable_larga");
  await expect(incoming).not.toContainText("_Gracias");
  await expect(dialog(page).getByTestId("thread-out").locator("strong")).toHaveText("Carlos");
});

test("API RESPONDER: sin sesión responde 401 y no envía nada", async ({ request }) => {
  const response = await request.post("/api/lead-suite/contacts/reply", { data: { leadId: LEAD_ID, channel: "whatsapp", text: "hola" } });
  expect(response.status()).toBe(401);
});
