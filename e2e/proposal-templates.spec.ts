import { expect, test, type Page, type Route } from "@playwright/test";

// Plantillas de propuestas (pestaña de /campanas, ?tab=plantillas; /plantillas redirige): plantillas Gmail / WhatsApp del negocio activo. Listar, filtrar por canal, crear a mano o con Leadtita, editar y borrar.
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase ni a la IA (e2e corre contra producción).
test.use({ contextOptions: { reducedMotion: "reduce" } });

const ID = "aaaaaaaaaaaaaaa";
const user = { id: "pt-e2e", email: "pt@example.com", name: "PT", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const template = (id: string, channel: "gmail" | "whatsapp", name: string, body: string, updated: string) => ({
  id, businessId: "b1", channel, name, subject: channel === "gmail" ? "Hola {nombre_lead}" : "", body, created: updated, updated,
});
const seed = () => [
  template("t1", "gmail", "Primer contacto", "Hola {nombre_lead}, somos {mi_negocio}.", "2026-11-24T10:00:00.000Z"),
  template("t2", "whatsapp", "Seguimiento corto", "Hola, ¿pudieron ver el catálogo?", "2026-11-23T10:00:00.000Z"),
];

type Options = { templates?: ReturnType<typeof template>[]; businesses?: unknown[]; listStatus?: number; listError?: string; generateStatus?: number };

async function mockApi(page: Page, options: Options = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const list = options.templates ? [...options.templates] : seed();
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\/|\?|$)/, (route) => route.fulfill({ json: { businesses: options.businesses ?? [business], activeId: options.businesses && options.businesses.length === 0 ? "" : "b1" } }));
  await page.route(/\/api\/proposal-templates(\/|\?|$)/, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    calls.push({ method, path: url.pathname, body });
    if (url.pathname === "/api/proposal-templates" && method === "GET") {
      if (options.listStatus && options.listStatus !== 200) return route.fulfill({ status: options.listStatus, json: { error: options.listError ?? "workspace_unavailable" } });
      const noBusiness = options.businesses && options.businesses.length === 0;
      return route.fulfill({ json: { businessId: noBusiness ? "" : "b1", templates: noBusiness ? [] : list } });
    }
    if (url.pathname === "/api/proposal-templates" && method === "POST") {
      const created = { ...template(`n${list.length + 1}aaaaaaaaaaaaa`.slice(0, 15), body.channel, body.name, body.body, "2026-11-25T10:00:00.000Z"), subject: body.subject };
      list.unshift(created);
      return route.fulfill({ status: 201, json: { template: created } });
    }
    if (url.pathname === "/api/proposal-templates/generate" && method === "POST") {
      if (options.generateStatus && options.generateStatus !== 200) return route.fulfill({ status: options.generateStatus, json: { error: "generate_failed" } });
      return route.fulfill({ json: { draft: { channel: body.channel, name: "Demo de 15 minutos", subject: body.channel === "gmail" ? "Una demo para {nombre_lead}" : "", body: "Hola {nombre_lead}, ¿te muestro cómo {mi_negocio} puede ayudarte?" } } });
    }
    const match = url.pathname.match(/^\/api\/proposal-templates\/([^/]+)$/);
    const index = match ? list.findIndex((item) => item.id === match[1]) : -1;
    if (match && index >= 0 && method === "PATCH") {
      list[index] = { ...list[index], ...body, updated: "2026-11-26T10:00:00.000Z" };
      return route.fulfill({ json: { template: list[index] } });
    }
    if (match && index >= 0 && method === "DELETE") {
      list.splice(index, 1);
      return route.fulfill({ json: { deletedId: match[1] } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return calls;
}

// 1. APIs privadas: sin sesión cada ruta responde 401 (nunca crea datos).
const routes: [string, "GET" | "POST" | "PATCH" | "DELETE", string][] = [
  ["LISTAR PLANTILLAS", "GET", "/api/proposal-templates"],
  ["CREAR PLANTILLA", "POST", "/api/proposal-templates"],
  ["CREAR PLANTILLA CON LEADTITA", "POST", "/api/proposal-templates/generate"],
  ["EDITAR PLANTILLA", "PATCH", `/api/proposal-templates/${ID}`],
  ["BORRAR PLANTILLA", "DELETE", `/api/proposal-templates/${ID}`],
];
for (const [feature, method, path] of routes) {
  test(`${feature} exige sesión`, async ({ request }) => {
    const response = await request.fetch(path, { method, data: method === "GET" || method === "DELETE" ? undefined : {} });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });
}

test("PLANTILLAS PROPUESTAS sin sesión vuelve al inicio", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: null } }));
  await page.route("**/api/proposal-templates", (route) => route.fulfill({ status: 401, json: { error: "unauthorized" } }));
  await page.goto("/plantillas");
  await expect(page).toHaveURL(/\/$/);
});

// 2. UI con API simulada.
test("PLANTILLAS PROPUESTAS: es una pestaña de Mis campañas (sin ítem en el sidebar) y lista las plantillas", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link", { name: "Mis propuestas" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Plantillas Propuestas" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Mis campañas" })).toHaveAttribute("aria-current", "page");
  const tabs = page.getByRole("tablist", { name: "Pestañas de Mis campañas" });
  await expect(tabs.getByRole("tab", { name: "Plantillas de propuestas" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Mis campañas", level: 1 })).toBeAttached();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seguimiento corto" })).toBeVisible();
  await expect(page.getByText("Asunto:")).toBeVisible();
  await expect(page.getByText("{nombre_lead}").first()).toBeVisible();
});

test("PLANTILLAS PROPUESTAS: /plantillas redirige a /campanas?tab=plantillas", async ({ page }) => {
  await mockApi(page);
  await page.goto("/plantillas");
  await expect(page).toHaveURL(/\/campanas\?tab=plantillas$/);
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
});

test("PLANTILLAS PROPUESTAS: filtra por canal", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  const filter = page.getByRole("group", { name: "Filtrar por canal" });
  await filter.getByRole("button", { name: /WhatsApp/ }).click();
  await expect(page.getByRole("heading", { name: "Seguimiento corto" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toHaveCount(0);
  await filter.getByRole("button", { name: /Gmail/ }).click();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seguimiento corto" })).toHaveCount(0);
  await filter.getByRole("button", { name: /Todas/ }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(2);
});

test("PLANTILLAS PROPUESTAS > Crear (a mano): guarda una plantilla de WhatsApp", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("button", { name: "WhatsApp" }).click();
  await dialog.getByLabel("Nombre").fill("Oferta rápida");
  await dialog.getByLabel("Mensaje").fill("Hola ");
  await dialog.getByRole("button", { name: "{nombre_lead}" }).click();
  await expect(dialog.getByLabel("Mensaje")).toHaveValue("Hola {nombre_lead}");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Oferta rápida" })).toBeVisible();
  const post = calls.find((call) => call.method === "POST" && call.path === "/api/proposal-templates");
  expect(post?.body).toEqual({ channel: "whatsapp", name: "Oferta rápida", subject: "", body: "Hola {nombre_lead}" });
});

test("PLANTILLAS PROPUESTAS > Crear: Gmail pide asunto", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByLabel("Nombre").fill("Sin asunto");
  await dialog.getByLabel("Mensaje").fill("Texto");
  await dialog.getByLabel("Asunto").fill("   ");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByRole("alert")).toContainText("asunto");
});

test("PLANTILLAS PROPUESTAS > Crear con Leadtita: genera un borrador editable y lo guarda", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("button", { name: "Con Leadtita" }).click();
  await dialog.getByLabel("¿Qué querés lograr?").fill("invitar a una demo");
  await dialog.getByRole("button", { name: "Generar con Leadtita" }).click();
  await expect(dialog.getByText("Borrador de Leadtita. Revisalo y guardalo.")).toBeVisible();
  await expect(dialog.getByLabel("Nombre")).toHaveValue("Demo de 15 minutos");
  await expect(dialog.getByLabel("Asunto")).toHaveValue("Una demo para {nombre_lead}");
  await dialog.getByLabel("Nombre").fill("Demo corta");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Demo corta" })).toBeVisible();
  expect(calls.find((call) => call.path === "/api/proposal-templates/generate")?.body).toEqual({ channel: "gmail", instruction: "invitar a una demo" });
  expect((calls.find((call) => call.method === "POST" && call.path === "/api/proposal-templates")?.body as { name: string }).name).toBe("Demo corta");
});

test("PLANTILLAS PROPUESTAS > Crear con Leadtita: muestra el error si la IA falla", async ({ page }) => {
  await mockApi(page, { generateStatus: 502 });
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("button", { name: "Con Leadtita" }).click();
  await dialog.getByRole("button", { name: "Generar con Leadtita" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Leadtita no pudo escribir la plantilla");
});

test("PLANTILLAS PROPUESTAS > Editar: actualiza la plantilla", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Editar Seguimiento corto" }).click();
  const dialog = page.getByRole("dialog", { name: "Editar plantilla" });
  await expect(dialog.getByLabel("Asunto")).toHaveCount(0);
  await dialog.getByLabel("Nombre").fill("Seguimiento largo");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Seguimiento largo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seguimiento corto" })).toHaveCount(0);
  expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ name: "Seguimiento largo", body: "Hola, ¿pudieron ver el catálogo?" });
});

test("PLANTILLAS PROPUESTAS > Eliminar: pide confirmación y borra", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Eliminar Primer contacto" }).click();
  const dialog = page.getByRole("dialog", { name: /Eliminar plantilla/ });
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  await page.getByRole("button", { name: "Eliminar Primer contacto" }).click();
  await page.getByRole("dialog", { name: /Eliminar plantilla/ }).getByRole("button", { name: "Eliminar" }).click();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toHaveCount(0);
  expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
});

test("PLANTILLAS PROPUESTAS: estado vacío invita a crear", async ({ page }) => {
  await mockApi(page, { templates: [] });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Todavía no tenés plantillas" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear" })).toHaveCount(2);
});

test("PLANTILLAS PROPUESTAS: sin negocio pide crear uno", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Primero necesitás un negocio" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear", exact: true })).toBeDisabled();
});

test("PLANTILLAS PROPUESTAS: sin migración muestra un aviso legible", async ({ page }) => {
  await mockApi(page, { listStatus: 503, listError: "templates_unavailable" });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Plantillas no disponibles todavía" })).toBeVisible();
});

test("PLANTILLAS PROPUESTAS: en móvil no desborda horizontalmente", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
