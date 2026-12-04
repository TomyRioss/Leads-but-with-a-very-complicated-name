import { expect, test, type Page, type Route } from "@playwright/test";

// Mis negocios / Mis campañas / Mis propuestas (contrato lib/workspace/types.ts).
// Sesión y API simuladas en el navegador: ningún request toca PocketBase (e2e corre contra producción).
const user = { id: "ws-e2e", email: "ws@example.com", name: "WS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

const business = {
  id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
  headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos", "Pedidos por WhatsApp", "Sin comisiones"],
  buyerSearches: ["catálogo online", "menú digital"], competitors: [{ name: "Wix", domain: "wix.com" }, { name: "Tiendanube", domain: "tiendanube.com" }],
  created: "2026-11-20T10:00:00.000Z",
};
const campaigns = [
  { id: "c1", businessId: "b1", name: "Cafeterías", icon: "utensils", fit: 92, pitch: "Menú **digital** con pedidos", pain: "Cartas de papel desactualizadas", criteria: ["Tiene Instagram", "Atiende en mesa"], examples: ["Cafés de especialidad"], keywords: ["cafetería"], batchIds: ["bt1"], leadCount: 2, proposalCount: 2, created: "2026-11-20T10:00:00.000Z" },
  { id: "c2", businessId: "b1", name: "Ferreterías", icon: "wrench", fit: 71, pitch: "Catálogo con **stock**", pain: "Consultas repetidas por WhatsApp", criteria: ["Vende al público"], examples: [], keywords: ["ferretería"], batchIds: [], leadCount: 0, proposalCount: 0, created: "2026-11-20T10:00:00.000Z" },
];
const proposals = [
  { id: "p1", businessId: "b1", campaignId: "c1", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", to: "573000000000", subject: "", body: "Hola, ¿cómo están?", status: "draft", error: "", sentAt: "", created: "" },
  { id: "p2", businessId: "b1", campaignId: "c1", leadId: "l2", leadName: "Café Dos", channel: "gmail", to: "dos@example.com", subject: "Menú digital", body: "Hola equipo", status: "sent", error: "", sentAt: "2026-11-21T12:00:00.000Z", created: "" },
];

type Overrides = Partial<Record<"businesses" | "campaigns" | "proposals", unknown[]>> & { send?: { status: number; json: unknown } };

async function mockWorkspace(page: Page, overrides: Overrides = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/(businesses|sales-campaigns|proposals)(\/|\?|$)/, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    calls.push({ method, path: url.pathname + url.search, body: request.postDataJSON?.() ?? null });
    const path = url.pathname;
    if (path === "/api/businesses") return route.fulfill({ json: { businesses: overrides.businesses ?? [business], activeId: "b1" } });
    if (path === "/api/sales-campaigns") {
      const list = (overrides.campaigns ?? campaigns) as typeof campaigns;
      const filter = url.searchParams.get("business");
      return route.fulfill({ json: { businessId: "b1", campaigns: filter ? list.filter((item) => item.businessId === filter) : list } });
    }
    if (path === "/api/proposals") return route.fulfill({ json: { proposals: overrides.proposals ?? proposals } });
    const patchMatch = /^\/api\/proposals\/([^/]+)$/.exec(path);
    if (patchMatch && method === "PATCH") {
      const current = proposals.find((item) => item.id === patchMatch[1])!;
      return route.fulfill({ json: { proposal: { ...current, ...(request.postDataJSON() as object) } } });
    }
    const sendMatch = /^\/api\/proposals\/([^/]+)\/send$/.exec(path);
    if (sendMatch) {
      const reply = overrides.send ?? { status: 200, json: { proposal: { ...proposals.find((item) => item.id === sendMatch[1])!, status: "sent", sentAt: "2026-11-25T12:00:00.000Z" } } };
      return route.fulfill({ status: reply.status, json: reply.json });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return calls;
}

test("VER MIS NEGOCIOS: ficha y competidores desde el sidebar", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/negocios");
  const card = page.getByRole("article", { name: "Loruppa" });
  await expect(card).toBeVisible();
  await expect(card.getByText("Catálogo digital para comercios.")).toBeVisible();
  await expect(card.getByText("Tiendanube", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mis negocios" })).toHaveAttribute("aria-current", "page");
});

/** /api/explore/start simulado: devuelve `reply` y guarda el body enviado. */
async function mockExploreStart(page: Page, reply: { status: number; json: unknown }) {
  const bodies: unknown[] = [];
  await page.route("**/api/explore/start", (route) => { bodies.push(route.request().postDataJSON()); return route.fulfill(reply); });
  await page.route("**/api/explore", (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  return bodies;
}

test("EXPLORAR NEGOCIO DESDE LA APP: estado vacío de Mis negocios arranca la exploración sin ir a la landing", async ({ page }) => {
  await mockWorkspace(page, { businesses: [] });
  const bodies = await mockExploreStart(page, { status: 200, json: { ok: true } });
  await page.goto("/negocios");
  await expect(page.getByRole("heading", { name: "Todavía no tenés negocios" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Nuevo negocio" })).toHaveCount(0);
  await main.getByRole("textbox").fill("loruppa.com");
  await main.getByRole("button", { name: "Empezar", exact: true }).click();
  await expect(page).toHaveURL(/\/explorar$/);
  expect(bodies[0]).toEqual({ input: { mode: "web", url: "loruppa.com" } });
});

test("EXPLORAR NEGOCIO DESDE LA APP: Mis campañas muestra el input; sin cupo, error sin límite", async ({ page }) => {
  await mockWorkspace(page, { businesses: [], campaigns: [], proposals: [] });
  await mockExploreStart(page, { status: 429, json: { error: "account_quota" } });
  await page.goto("/campanas");
  const main = page.getByRole("main");
  await main.getByRole("textbox").fill("loruppa.com");
  await main.getByRole("textbox").press("Enter");
  await expect(main.getByRole("alert")).toHaveText("Ya has analizado muchos negocios, intenta de nuevo más tarde.");
  await expect(page).toHaveURL(/\/campanas$/);
  await page.goto("/propuestas");
  await expect(page.getByRole("main").getByRole("link", { name: "Ir a Leadtita" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
});

test("EXPLORAR NEGOCIO DESDE LA APP: el botón Nuevo negocio de Mis negocios abre el input", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/negocios");
  await expect(page.getByRole("button", { name: "Explorar un negocio" })).toHaveCount(0);
  const toggle = page.getByRole("main").getByRole("button", { name: "Nuevo negocio" });
  await expect(page.locator("#explore-business")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#explore-business").getByRole("textbox")).toBeVisible();
});

test("VER CAMPAÑAS DE UN NEGOCIO: el botón del negocio activo lleva a /campanas sin filtro por URL", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/negocios");
  await page.getByRole("link", { name: "Ver campañas" }).click();
  await expect(page).toHaveURL(/\/campanas$/);
  await expect(page.getByRole("heading", { name: "Mis campañas", level: 1 })).toBeAttached();
  await expect(page.getByRole("region", { name: "Resumen de Loruppa" })).toBeVisible();
  expect(calls.some((call) => call.path.includes("business="))).toBe(false);
});

test("VER MIS CAMPAÑAS: tarjetas con afinidad y cantidad de leads", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/campanas");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /Cafeterías/ }).getByText("2 leads")).toBeVisible();
  await expect(page.getByRole("button", { name: /Ferreterías/ }).getByText("Sin leads")).toBeVisible();
});

test("VER MIS CAMPAÑAS: ya no hay sección de leads de la campaña seleccionada", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/campanas");
  await expect(page.getByRole("button", { name: /Cafeterías/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Ferreterías/ }).click();
  await expect(page.getByRole("button", { name: /Ferreterías/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: /^Leads de / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buscar más leads" })).toHaveCount(0);
  expect(calls.some((call) => /\/api\/sales-campaigns\/[^/]+\/(leads|search)/.test(call.path))).toBe(false);
});

test("VER MIS PROPUESTAS: filtradas por campaña, con estados", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/propuestas?campaign=c1");
  await expect(page.getByText("Campaña: Cafeterías")).toBeVisible();
  const list = page.getByRole("list", { name: "Propuestas" });
  await expect(list.getByText("Borrador")).toBeVisible();
  await expect(list.getByText("Enviada")).toBeVisible();
  expect(calls.some((call) => call.path === "/api/proposals?campaign=c1")).toBe(true);
});

test("EDITAR PROPUESTA: guardar manda PATCH y las enviadas son de solo lectura", async ({ page }) => {
  const calls = await mockWorkspace(page);
  await page.goto("/propuestas");
  const save = page.getByRole("button", { name: "Guardar", exact: true });
  await expect(save).toBeDisabled();
  await page.getByLabel("Mensaje").fill("Hola, les escribo por el menú digital.");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "Cambios guardados." })).toBeVisible();
  expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ body: "Hola, les escribo por el menú digital." });

  await page.getByRole("button", { name: /Café Dos/ }).click();
  await expect(page.getByLabel("Mensaje")).toHaveJSProperty("readOnly", true);
  await expect(page.getByText("Las propuestas enviadas no se pueden editar.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar", exact: true })).toHaveCount(0);
});

test("ENVIAR PROPUESTA: éxito marca Enviada", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/propuestas");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Propuesta enviada." })).toBeVisible();
  await expect(page.getByRole("list", { name: "Propuestas" }).getByText("Enviada")).toHaveCount(2);
});

test("ENVIAR PROPUESTA: sin WhatsApp conectado lleva a Integraciones", async ({ page }) => {
  await mockWorkspace(page, { send: { status: 409, json: { error: "needs_whatsapp" } } });
  await page.goto("/propuestas");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Conectá tu WhatsApp para enviar esta propuesta." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir a Integraciones" })).toHaveAttribute("href", "/integraciones");
});

test("MIS NEGOCIOS en inglés", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/en/negocios");
  await expect(page.getByRole("heading", { name: "My businesses" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View campaigns" })).toBeVisible();
});

test("CAMBIAR NEGOCIO ACTIVO: label \"Espacio de Trabajo\" sobre el selector, nombre accesible y oculto al colapsar", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/negocios");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  const label = nav.getByText("Espacio de Trabajo", { exact: true });
  const trigger = nav.getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true });
  await expect(label).toBeVisible();
  await expect(trigger).toBeVisible();
  const [labelBox, triggerBox] = [await label.boundingBox(), await trigger.boundingBox()];
  expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(triggerBox!.y);
  await expect(trigger).toHaveAccessibleName(/^Espacio de Trabajo: /);

  await nav.getByRole("button", { name: "Colapsar menú lateral" }).click();
  await expect(label).toBeHidden();
  await expect(trigger).toBeVisible();
  await nav.getByRole("button", { name: "Expandir menú lateral" }).click();
  await expect(label).toBeVisible();
});

test("CAMBIAR NEGOCIO ACTIVO: label en inglés", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/en/negocios");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByText("Workspace", { exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Workspace: Loruppa", exact: true })).toBeVisible();
});

test("CAMBIAR NEGOCIO ACTIVO: label en móvil (390)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page);
  await page.goto("/negocios");
  await page.getByRole("button", { name: "Abrir menú" }).click();
  await expect(page.getByText("Espacio de Trabajo", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true })).toBeVisible();
});

for (const path of ["/buscar", "/personas"]) {
  test(`${path} ya no existe (404)`, async ({ request }) => {
    expect((await request.get(path)).status()).toBe(404);
  });
}
