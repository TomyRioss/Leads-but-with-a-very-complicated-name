import { expect, test, type Page, type Route } from "@playwright/test";
import { selectContactedInRange, type LeadMatch, type MetricsContactRow } from "../lib/lead-suite";

// Lead Suite > Contactados: lista de leads contactados del rango (nombre, canal, fecha, estado, cantidad de contactos).
// /api/* se simula en el navegador: nada llega a PocketBase. La lista simulada se arma con la función que usa el servidor.

const user = { id: "lsc-e2e", email: "lsc@example.com", name: "LSC", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const lead = (id: string, name: string, contactStatus: LeadMatch["contactStatus"]): LeadMatch =>
  ({ id, name, category: "Pizzería", city: "CABA", phone: "", website: "", batchId: "b", contactStatus, lastContactedAt: ago(1) });

const leads = new Map([["a", lead("a", "Pizzería Alfa", "contacted")], ["b", lead("b", "Café Beta", "replied")]]);
const contacts: MetricsContactRow[] = [
  { id: "a0", leadId: "a", channel: "email", status: "contacted", contactedAt: ago(3) },
  { id: "a1", leadId: "a", channel: "whatsapp", status: "contacted", contactedAt: ago(2) },
  { id: "b0", leadId: "b", channel: "phone", status: "contacted", contactedAt: ago(1) },
];

function metrics(inRange: number) {
  return {
    range: { from: ago(30), to: ago(0) }, totalContactedLeads: 2, contactsInRange: 3, leadsContactedInRange: inRange,
    byChannel: { whatsapp: 1, email: 1, phone: 1, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
    byStatus: { not_contacted: 0, contacted: 1, replied: 1, meeting: 0, won: 0, lost: 0 },
    byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0.5, pendingFollowUps: [],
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

const card = (page: Page) => page.getByTestId("ls-contacted-card");

test("LEADS CONTACTADOS: la pestaña lista los leads del rango con canal, fecha, estado y cantidad de contactos", async ({ page }) => {
  const contactedLeads = selectContactedInRange(contacts, leads, { from: ago(30), to: ago(0) });
  await mockApi(page, { metrics: metrics(2), contactedLeads, recentContacts: [], latestReport: null });
  await page.goto("/lead-suite");
  await expect(card(page).getByRole("heading", { name: "Leads contactados en el rango" })).toBeVisible();
  const rows = card(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  // Más reciente primero: Café Beta (hace 1 día, teléfono) y Pizzería Alfa (último contacto por WhatsApp, 2 contactos).
  await expect(rows.nth(0)).toContainText("Café Beta");
  await expect(rows.nth(0)).toContainText("Respondió");
  await expect(rows.nth(0)).toContainText("Teléfono");
  await expect(rows.nth(1)).toContainText("Pizzería Alfa");
  await expect(rows.nth(1)).toContainText("WhatsApp");
  await expect(rows.nth(1)).toContainText("2 contactos");
  await expect(card(page).getByRole("navigation")).toHaveCount(0);
});

test("LEADS CONTACTADOS: estado vacío cuando el rango no tiene contactos", async ({ page }) => {
  await mockApi(page, { metrics: metrics(0), contactedLeads: [], recentContacts: [], latestReport: null });
  await page.goto("/lead-suite");
  await expect(card(page).getByText("Ningún lead contactado en este rango", { exact: false })).toBeVisible();
  await expect(card(page).getByRole("listitem")).toHaveCount(0);
});

test("LEADS CONTACTADOS: más de una página se pagina con Anterior y Siguiente", async ({ page }) => {
  const many = new Map<string, LeadMatch>();
  const rows: MetricsContactRow[] = [];
  for (let i = 1; i <= 12; i++) {
    many.set(`l${i}`, lead(`l${i}`, `Lead ${String(i).padStart(2, "0")}`, "contacted"));
    rows.push({ id: `c${i}`, leadId: `l${i}`, channel: "whatsapp", status: "contacted", contactedAt: ago(i / 10) });
  }
  await mockApi(page, { metrics: metrics(12), contactedLeads: selectContactedInRange(rows, many, { from: ago(30), to: ago(0) }), recentContacts: [], latestReport: null });
  await page.goto("/lead-suite");
  await expect(card(page).getByRole("listitem")).toHaveCount(9);
  await expect(card(page).getByText("Lead 12")).toHaveCount(0);
  await card(page).getByRole("button", { name: "Siguiente" }).click();
  await expect(card(page).getByRole("listitem")).toHaveCount(3);
  await expect(card(page).getByText("Lead 12")).toBeVisible();
});
