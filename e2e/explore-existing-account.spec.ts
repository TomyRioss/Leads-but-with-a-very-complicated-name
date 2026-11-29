import { expect, test, type Page, type Route } from "@playwright/test";

// Cuenta existente que corrió /explorar: el claim (lib/server/explore/store.ts) crea todas las campañas de la corrida,
// pero solo la elegida en el paso 4 recibe lote y propuestas. ORQ-1-0193 arregla la causa 1 de ORQ-1-0191:
// /campanas (campaigns-view.tsx, pickInitialCampaign) preselecciona ?campaign=<id>, si no la campaña con propuestas
// más reciente, si no list[0]; cada tarjeta muestra el conteo de propuestas (proposalCount de GET /api/sales-campaigns)
// y "Ver propuestas" solo aparece si la campaña seleccionada tiene propuestas.
// Sesión y /api/* simulados en el navegador: ningún request toca PocketBase (e2e corre contra producción).
const user = { id: "ex-e2e", email: "ex@example.com", name: "EX", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

const businesses = [
  { id: "bOld", name: "Negocio viejo", domain: "viejo.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-01T10:00:00.000Z" },
  { id: "bNew", name: "Negocio nuevo", domain: "nuevo.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-29T10:00:00.000Z" },
];
const campaign = (id: string, businessId: string, name: string, fit: number, batchIds: string[], leadCount: number, proposalCount: number | null) =>
  ({ id, businessId, name, icon: "sparkles", fit, pitch: "", pain: "", criteria: [], examples: [], keywords: [], batchIds, leadCount, proposalCount, created: "2026-11-29T10:00:00.000Z" });
// Orden del servidor: -fit,-created. La campaña con propuestas (cChosen) no es list[0]: la preselección no debe depender del orden.
const campaigns = [
  campaign("cOld", "bOld", "Campaña vieja", 95, [], 0, 0),
  campaign("cOther", "bNew", "Gimnasios", 88, [], 0, 0),
  campaign("cChosen", "bNew", "Cafeterías", 61, ["bt1"], 50, 10),
];
const proposals = Array.from({ length: 10 }, (_, index) => ({
  id: `p${index}`, businessId: "bNew", campaignId: "cChosen", leadId: `l${index}`, leadName: `Café ${index}`, channel: "whatsapp",
  to: "573000000000", subject: "", body: "Hola", status: "draft", error: "", sentAt: "", created: "",
}));

/** Espera a que /propuestas termine de cargar (lista o estado vacío), para no afirmar sobre la pantalla de carga. */
async function loaded(page: Page) {
  await expect(page.getByRole("list", { name: "Propuestas" }).or(page.getByRole("heading", { name: "Esta campaña no tiene propuestas" }))).toBeVisible();
}

async function mockExistingAccount(page: Page, list: typeof campaigns = campaigns) {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/(businesses|sales-campaigns|proposals)(\/|\?|$)/, async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/businesses") return route.fulfill({ json: { businesses, activeBusinessId: "bOld" } });
    if (path === "/api/sales-campaigns") return route.fulfill({ json: { campaigns: list } });
    if (/^\/api\/sales-campaigns\/[^/]+\/leads$/.test(path)) return route.fulfill({ json: { leads: [] } });
    if (path === "/api/proposals") {
      // Mismo filtro que listProposals (repository.ts): user + campaign + business.
      const campaignId = url.searchParams.get("campaign");
      const businessId = url.searchParams.get("business");
      return route.fulfill({ json: { proposals: proposals.filter((item) => (!campaignId || item.campaignId === campaignId) && (!businessId || item.businessId === businessId)) } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
}

test("PASAR LEADS DE EXPLORAR A LA CUENTA: /propuestas sin filtro muestra las 10 propuestas del claim", async ({ page }) => {
  await mockExistingAccount(page);
  await page.goto("/propuestas");
  await expect(page.getByRole("list", { name: "Propuestas" }).getByRole("listitem")).toHaveCount(10);
});

test("VER MIS CAMPAÑAS: desde /campanas, la campaña preseleccionada es la que tiene propuestas y 'Ver propuestas' muestra las 10", async ({ page }) => {
  await mockExistingAccount(page);
  await page.goto("/campanas");
  const chosen = page.getByRole("button", { name: /Cafeterías/ });
  await expect(chosen).toHaveAttribute("aria-pressed", "true");
  await expect(chosen).toContainText("10 propuestas");
  await page.getByRole("link", { name: "Ver propuestas" }).click();
  await expect(page).toHaveURL(/\/propuestas\?campaign=cChosen$/);
  await loaded(page);
  await expect(page.getByRole("list", { name: "Propuestas" }).getByRole("listitem")).toHaveCount(10);
});

test("VER MIS CAMPAÑAS: campaña sin propuestas muestra 'Sin propuestas' y no ofrece 'Ver propuestas'", async ({ page }) => {
  await mockExistingAccount(page);
  await page.goto("/campanas");
  const gyms = page.getByRole("button", { name: /Gimnasios/ });
  await gyms.click();
  await expect(gyms).toContainText("Sin propuestas");
  await expect(page.getByRole("heading", { name: "Leads de Gimnasios" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver propuestas" })).toHaveCount(0);
});

test("VER MIS CAMPAÑAS: ?campaign=<id> en la URL abre esa campaña", async ({ page }) => {
  await mockExistingAccount(page);
  await page.goto("/campanas?campaign=cOld");
  await expect(page.getByRole("button", { name: /Campaña vieja/ })).toHaveAttribute("aria-pressed", "true");
});

test("VER MIS CAMPAÑAS: en inglés las tarjetas muestran el conteo de propuestas", async ({ page }) => {
  await mockExistingAccount(page);
  await page.goto("/en/campanas");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toContainText("10 proposals");
  await expect(page.getByRole("button", { name: /Gimnasios/ })).toContainText("No proposals");
});

test("VER MIS CAMPAÑAS: proposalCount null (cuenta con muchas propuestas, sin contar) ofrece 'Ver propuestas' y no dice 'Sin propuestas'", async ({ page }) => {
  // repository.ts: más de 10 páginas de propuestas → las campañas sin conteo llegan con proposalCount null.
  await mockExistingAccount(page, campaigns.map((item) => (item.id === "cOld" ? { ...item, proposalCount: null } : item)));
  await page.goto("/campanas?campaign=cOld");
  const card = page.getByRole("button", { name: /Campaña vieja/ });
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByText("Sin leads")).toBeVisible();
  await expect(card.getByText("Sin propuestas")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ver propuestas" })).toHaveAttribute("href", "/propuestas?campaign=cOld");
});
