import { expect, test, type Page, type Route } from "@playwright/test";
import { selectRecentReplies, type LeadContact, type LeadMatch } from "../lib/lead-suite";

// Lead Suite > Contactados: "Respuestas recientes" muestra solo respuestas que cuentan (regla de 2 minutos de
// lib/lead-suite.ts) y ambas tarjetas paginan de a 10. /api/* se simula en el navegador: nada llega a PocketBase.
// La respuesta simulada del dashboard se arma con la misma función que usa el servidor (selectRecentReplies).

const user = { id: "lsr-e2e", email: "lsr@example.com", name: "LSR", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const SENT_AT = "2026-11-20T12:00:00.000Z";
const after = (ms: number) => new Date(Date.parse(SENT_AT) + ms).toISOString();
const contact = (id: string, leadId: string, leadName: string, status: LeadContact["status"], contactedAt: string, notes = ""): LeadContact =>
  ({ id, leadId, leadName, channel: "whatsapp", message: status === "contacted" ? "Hola, ¿cómo están?" : "", status, notes, contactedAt, created: contactedAt });
const pendingLead = (i: number): LeadMatch => ({ id: `pl${i}`, name: `Seguimiento ${String(i).padStart(2, "0")}`, category: "Pizzería", city: "CABA", phone: "", website: "", batchId: "b", contactStatus: "contacted", lastContactedAt: after(-i * 60_000) });

function metrics(pendingFollowUps: LeadMatch[]) {
  return {
    range: { from: SENT_AT, to: SENT_AT }, totalContactedLeads: 3, contactsInRange: 5, leadsContactedInRange: 3,
    byChannel: { whatsapp: 5, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
    byStatus: { not_contacted: 0, contacted: 2, replied: 1, meeting: 0, won: 0, lost: 0 },
    byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 1 / 3, pendingFollowUps,
  };
}

async function mockApi(page: Page, body: unknown) {
  const json = (route: Route, payload: unknown, status = 200) => route.fulfill({ status, json: payload });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/dashboard") return json(route, body);
    return json(route, {});
  });
}

const repliesCard = (page: Page) => page.getByTestId("ls-recent-replies");
const pendingCard = (page: Page) => page.getByTestId("ls-pending-card");

test("RESPUESTAS RECIENTES: una respuesta a menos de 2 minutos no cuenta; solo se lista la de 10 minutos", async ({ page }) => {
  const raw = [
    contact("n0", "ln", "Sin Respuesta SA", "contacted", SENT_AT),
    contact("f0", "lf", "Bot Rápido SRL", "contacted", SENT_AT),
    contact("f1", "lf", "Bot Rápido SRL", "replied", after(60_000), "Respuesta: Gracias por escribir, te respondemos a la brevedad."),
    contact("h0", "lh", "Humano Real", "contacted", SENT_AT),
    contact("h1", "lh", "Humano Real", "replied", after(10 * 60_000), "Respuesta: Sí, me interesa, ¿cuándo hablamos?"),
  ];
  await mockApi(page, { metrics: metrics([]), recentContacts: selectRecentReplies(raw, 50), latestReport: null });
  await page.goto("/lead-suite");
  const card = repliesCard(page);
  await expect(card.getByRole("heading", { name: "Respuestas recientes" })).toBeVisible();
  await expect(card.getByText("Humano Real")).toBeVisible();
  await expect(card.getByText("Bot Rápido SRL")).toHaveCount(0);
  await expect(card.getByText("Sin Respuesta SA")).toHaveCount(0);
  await expect(card.getByRole("listitem")).toHaveCount(1);
  await expect(card.getByRole("navigation")).toHaveCount(0);
});

test("RESPUESTAS RECIENTES: estado vacío cuando no hay respuestas que cuenten", async ({ page }) => {
  const raw = [contact("f0", "lf", "Bot Rápido SRL", "contacted", SENT_AT), contact("f1", "lf", "Bot Rápido SRL", "replied", after(119_000))];
  await mockApi(page, { metrics: metrics([pendingLead(1)]), recentContacts: selectRecentReplies(raw, 50), latestReport: null });
  await page.goto("/lead-suite");
  await expect(repliesCard(page).getByText("Todavía no hay respuestas.", { exact: false })).toBeVisible();
});

// Deben coincidir con PENDING_PAGE_SIZE / REPLIES_PAGE_SIZE de app/[locale]/lead-suite/card-pager.tsx.
const REPLIES_PAGE = 7;
const PENDING_PAGE = 9;
const MAX_CARD_HEIGHT = 730;

test("PAGINAR CONTACTADOS: más ítems que una página muestran la página 1 y Siguiente muestra el resto", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const raw: LeadContact[] = [];
  for (let i = 1; i <= 13; i++) {
    const name = `Respuesta ${String(i).padStart(2, "0")}`;
    raw.push(contact(`s${i}`, `l${i}`, name, "contacted", after(-i * 3_600_000)));
    raw.push(contact(`r${i}`, `l${i}`, name, "replied", after(-i * 3_600_000 + 15 * 60_000), "Respuesta: Dale, hablemos."));
  }
  const pending = Array.from({ length: 12 }, (_, i) => pendingLead(i + 1));
  await mockApi(page, { metrics: metrics(pending), recentContacts: selectRecentReplies(raw, 50), latestReport: null });
  await page.goto("/lead-suite");

  for (const [card, first, last, total, size] of [
    [repliesCard(page), "Respuesta 01", "Respuesta 13", 13, REPLIES_PAGE],
    [pendingCard(page), "Seguimiento 01", "Seguimiento 12", 12, PENDING_PAGE],
  ] as const) {
    const items = card.getByRole("listitem");
    const pager = card.getByRole("navigation");
    await expect(items).toHaveCount(size);
    // Página llena: altura máxima pedida a 1440 de ancho, sin scroll interno.
    expect((await card.boundingBox())?.height ?? 0).toBeLessThanOrEqual(MAX_CARD_HEIGHT);
    expect(await card.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
    await expect(card.getByText(first)).toBeVisible();
    await expect(card.getByText(last)).toHaveCount(0);
    await expect(pager.getByText("Página 1 de 2")).toBeVisible();
    await expect(pager.getByRole("button", { name: "Anterior" })).toBeDisabled();
    // Teclado: foco en "Siguiente" y Enter.
    await pager.getByRole("button", { name: "Siguiente" }).focus();
    await page.keyboard.press("Enter");
    await expect(items).toHaveCount(total - size);
    await expect(card.getByText(last)).toBeVisible();
    await expect(card.getByText(first)).toHaveCount(0);
    await expect(pager.getByText("Página 2 de 2")).toBeVisible();
    await expect(pager.getByRole("button", { name: "Siguiente" })).toBeDisabled();
    await pager.getByRole("button", { name: "Anterior" }).click();
    await expect(card.getByText(first)).toBeVisible();
  }
});
