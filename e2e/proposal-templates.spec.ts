import { expect, test, type Page, type Route } from "@playwright/test";

// Plantillas de propuestas (pestaña de /campanas, ?tab=plantillas; /plantillas redirige): plantillas Gmail / WhatsApp del negocio activo. Listar, filtrar por canal, crear a mano o con Leadtita, editar y borrar.
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase ni a la IA (e2e corre contra producción).
test.use({ contextOptions: { reducedMotion: "reduce" } });

const ID = "aaaaaaaaaaaaaaa";
const user = { id: "pt-e2e", email: "pt@example.com", name: "PT", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const template = (id: string, channel: "gmail" | "whatsapp", name: string, body: string, updated: string, kind: "proposal" | "followup" = "proposal") => ({
  id, businessId: "b1", channel, kind, name, subject: channel === "gmail" ? "Hola {nombre_lead}" : "", body, created: updated, updated,
});
const seed = () => [
  template("t1", "gmail", "Primer contacto", "Hola {nombre_lead}, somos {mi_negocio}.", "2026-11-24T10:00:00.000Z"),
  template("t2", "whatsapp", "Seguimiento corto", "Hola, ¿pudieron ver el catálogo?", "2026-11-23T10:00:00.000Z"),
];

// Predefinidas de código (lib/message-model-presets.ts): se ven siempre en la pestaña, en el idioma activo.
const PRESETS = ["Desarrollo Web", "SaaS", "Agencias"];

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
      const created = { ...template(`n${list.length + 1}aaaaaaaaaaaaa`.slice(0, 15), body.channel, body.name, body.body, "2026-11-25T10:00:00.000Z", body.kind), subject: body.subject };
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

// Con ?kind válido o inválido sin sesión, el 401 llega antes que la validación (nunca toca datos).
for (const [feature, method, path] of [
  ["LISTAR PLANTILLAS por tipo seguimiento", "GET", "/api/proposal-templates?kind=followup"],
  ["LISTAR PLANTILLAS por tipo inválido", "GET", "/api/proposal-templates?kind=otro"],
  ["CREAR PLANTILLA de seguimiento", "POST", "/api/proposal-templates"],
  ["CREAR PLANTILLA de tipo inválido", "POST", "/api/proposal-templates"],
  ["CREAR PLANTILLA CON LEADTITA de seguimiento", "POST", "/api/proposal-templates/generate"],
] as const) {
  test(`${feature} exige sesión`, async ({ request }) => {
    const data = feature.includes("inválido") ? { channel: "whatsapp", kind: "otro" } : { channel: "whatsapp", kind: "followup", name: "x", subject: "", body: "x" };
    const response = await request.fetch(path, { method, data: method === "GET" ? undefined : data });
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
  // "Mis propuestas" es un desplegable (botón): en /campanas no es la página activa, así que queda cerrado y sin resaltar.
  const proposals = nav.getByRole("button", { name: "Mis propuestas" });
  await expect(proposals).toBeVisible();
  await expect(proposals).toHaveAttribute("aria-expanded", "false");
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
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(2 + PRESETS.length);
});

test("PLANTILLAS PROPUESTAS > Crear (a mano): guarda una plantilla de WhatsApp", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("button", { name: "WhatsApp" }).click();
  await dialog.getByLabel("Nombre de la plantilla").fill("Oferta rápida");
  await dialog.getByLabel("Mensaje").fill("Hola ");
  await dialog.getByRole("button", { name: "{nombre_lead}" }).click();
  await expect(dialog.getByLabel("Mensaje")).toHaveValue("Hola {nombre_lead}");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Oferta rápida" })).toBeVisible();
  const post = calls.find((call) => call.method === "POST" && call.path === "/api/proposal-templates");
  expect(post?.body).toEqual({ channel: "whatsapp", kind: "proposal", name: "Oferta rápida", subject: "", body: "Hola {nombre_lead}" });
});

test("PLANTILLAS PROPUESTAS > Crear: Gmail pide asunto", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByLabel("Nombre de la plantilla").fill("Sin asunto");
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
  await expect(dialog.getByLabel("Nombre de la plantilla")).toHaveValue("Demo de 15 minutos");
  await expect(dialog.getByLabel("Asunto")).toHaveValue("Una demo para {nombre_lead}");
  await dialog.getByLabel("Nombre de la plantilla").fill("Demo corta");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Demo corta" })).toBeVisible();
  expect(calls.find((call) => call.path === "/api/proposal-templates/generate")?.body).toEqual({ channel: "gmail", kind: "proposal", instruction: "invitar a una demo" });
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
  await dialog.getByLabel("Nombre de la plantilla").fill("Seguimiento largo");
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

test("PLANTILLAS PROPUESTAS: sin plantillas propias muestra las predefinidas y un aviso", async ({ page }) => {
  await mockApi(page, { templates: [] });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByText("Todavía no creaste plantillas propias")).toBeVisible();
  for (const name of PRESETS) await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  await expect(page.getByText("3 plantillas", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear", exact: true })).toBeEnabled();
});

test("PLANTILLAS PROPUESTAS: las predefinidas llevan badge, cuentan en el contador y en los filtros", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByText("5 plantillas", { exact: true })).toBeVisible();
  const presetCards = page.locator("[data-preset]");
  await expect(presetCards).toHaveCount(3);
  await expect(presetCards.getByText("Predefinido", { exact: true })).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Editar (Desarrollo Web|SaaS|Agencias)/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Eliminar (Desarrollo Web|SaaS|Agencias)/ })).toHaveCount(0);
  const filter = page.getByRole("group", { name: "Filtrar por canal" });
  await expect(filter.getByRole("button", { name: /Todas/ })).toContainText("5");
  await expect(filter.getByRole("button", { name: /Gmail/ })).toContainText("4");
  await filter.getByRole("button", { name: /WhatsApp/ }).click();
  await expect(page.getByRole("heading", { name: "Seguimiento corto" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toHaveCount(0);
  for (const name of PRESETS) await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
});

test("PLANTILLAS PROPUESTAS > Duplicar predefinida: abre el diálogo con el texto y se guarda como plantilla propia", async ({ page }) => {
  const calls = await mockApi(page, { templates: [] });
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Duplicar SaaS" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await expect(dialog.getByLabel("Nombre de la plantilla")).toHaveValue("SaaS (copia)");
  await expect(dialog.getByLabel("Mensaje")).toHaveValue(/^Hola, ¿qué tal\? Soy \[nombre\], de \{mi_negocio\}\./);
  // Las variables {…} de la predefinida se reemplazan en la vista previa (negocio activo + datos de ejemplo del lead); lo que va entre [corchetes] queda para completar a mano.
  const preview = dialog.getByTestId("template-preview").getByTestId("preview-body");
  await expect(dialog.getByLabel("Mensaje")).toHaveValue(/\{nombre_lead\}/);
  await expect(preview).toContainText("Soy [nombre], de Loruppa.");
  await expect(preview).toContainText("Vi que Café Armenia atiende [horario] en [dirección]");
  await expect(preview).not.toContainText(/\{(nombre_lead|mi_negocio)\}/);
  await dialog.getByRole("button", { name: "WhatsApp" }).click();
  await dialog.getByLabel("Mensaje").fill("Hola [nombre], mi versión editada");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "SaaS (copia)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "SaaS", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByText("4 plantillas", { exact: true })).toBeVisible();
  expect(calls.find((call) => call.method === "POST")?.body).toEqual({ channel: "whatsapp", kind: "proposal", name: "SaaS (copia)", subject: "", body: "Hola [nombre], mi versión editada" });
});

test("PLANTILLAS PROPUESTAS: la predefinida muestra el contexto de uso desplegable", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  const card = page.getByRole("article", { name: "Desarrollo Web" });
  await expect(card.getByText("Lo que lo hace funcionar")).toBeHidden();
  await card.getByText("Cómo usarlo").click();
  await expect(card.getByText("Lo que lo hace funcionar")).toBeVisible();
});

test("PLANTILLAS PROPUESTAS: las predefinidas salen en inglés con locale en", async ({ page }) => {
  await mockApi(page, { templates: [] });
  await page.goto("/en/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Web Development", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agencies", level: 2 })).toBeVisible();
  await expect(page.locator("[data-preset]").first().getByText("Preset", { exact: true })).toBeVisible();
});

test("PLANTILLAS PROPUESTAS: si la caché del negocio activo quedó vieja, se alinea en vez de cargar para siempre", async ({ page }) => {
  await mockApi(page);
  let listCalls = 0;
  let businessCalls = 0;
  // La caché de la sesión apunta a b-viejo; el servidor responde con b1 y la lista de negocios refrescada ya trae b1 activo.
  await page.addInitScript(() => sessionStorage.setItem("leadta.businesses", JSON.stringify({ businesses: [{ id: "b-viejo", name: "Viejo", domain: "", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-01T10:00:00.000Z" }], activeId: "b-viejo" })));
  await page.route(/\/api\/businesses(\/|\?|$)/, async (route) => {
    businessCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 1200)); // la lista llega después que las plantillas: el id de la caché sigue viejo
    return route.fulfill({ json: { businesses: [{ id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" }], activeId: "b1" } });
  });
  await page.route(/\/api\/proposal-templates(\?|$)/, (route) => {
    listCalls += 1;
    return route.fulfill({ json: { businessId: "b1", templates: [template("t1", "gmail", "Primer contacto", "Hola {nombre_lead}", "2026-11-24T10:00:00.000Z")] } });
  });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  expect(businessCalls).toBeGreaterThan(0);
  expect(listCalls).toBeGreaterThan(1);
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

test("PLANTILLAS PROPUESTAS > Crear: las variables se resaltan en verde en Mensaje y Asunto sin alterar el texto", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByLabel("Asunto").fill("Para {nombre_lead} {inventada}");
  await dialog.getByLabel("Mensaje").fill("Hola {nombre_lead}, soy de {mi_negocio}.\n{ciudad_lead}");
  const marks = dialog.locator("[data-variable-mirror] mark");
  await expect(marks).toHaveText(["{nombre_lead}", "{inventada}", "{nombre_lead}", "{mi_negocio}", "{ciudad_lead}"]);
  await expect(dialog.getByLabel("Mensaje")).toHaveValue("Hola {nombre_lead}, soy de {mi_negocio}.\n{ciudad_lead}");
  await expect(dialog.getByLabel("Asunto")).toHaveValue("Para {nombre_lead} {inventada}");
  // La variable conocida es lima (no gris); el espejo no recibe foco ni eventos.
  const known = marks.nth(2);
  expect(await known.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  // Insertar con el chip actualiza el espejo.
  await dialog.getByLabel("Mensaje").fill("Hola ");
  await dialog.getByRole("button", { name: "{rubro_lead}" }).click();
  await expect(dialog.locator("[data-variable-mirror] mark", { hasText: "{rubro_lead}" })).toHaveCount(1);
  // Espejo y campo miden lo mismo (mismo wrap y scroll).
  const sizes = await dialog.getByLabel("Mensaje").evaluate((el) => {
    const mirror = el.previousElementSibling as HTMLElement;
    return [el.clientWidth, mirror.clientWidth, el.getBoundingClientRect().height, mirror.getBoundingClientRect().height];
  });
  expect(sizes[0]).toBe(sizes[1]);
  expect(sizes[2]).toBe(sizes[3]);
});

test("PLANTILLAS PROPUESTAS > Crear: la vista previa muestra Gmail con datos de ejemplo mientras se escribe", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  const preview = dialog.getByTestId("template-preview");
  await expect(preview.getByTestId("preview-subject")).toHaveText("(sin asunto)");
  await dialog.getByLabel("Asunto").fill("Una demo para {nombre_lead}");
  await dialog.getByLabel("Mensaje").fill("Hola {nombre_lead} ({rubro_lead}, {ciudad_lead}), somos {mi_negocio}: {mi_web}");
  await expect(preview.getByTestId("preview-subject")).toHaveText("Una demo para Café Armenia");
  await expect(preview.getByTestId("preview-body")).toHaveText("Hola Café Armenia (cafetería, Palermo), somos Loruppa: https://loruppa.com");
  await expect(preview.getByText("Datos de ejemplo")).toBeVisible();
  await expect(dialog.getByLabel("Mensaje")).toHaveValue("Hola {nombre_lead} ({rubro_lead}, {ciudad_lead}), somos {mi_negocio}: {mi_web}");
});

test("PLANTILLAS PROPUESTAS > Crear: la vista previa de WhatsApp es una burbuja con formato", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("button", { name: "WhatsApp" }).click();
  await dialog.getByLabel("Mensaje").fill("Hola *{nombre_lead}*, _¿viste el catálogo?_");
  const body = dialog.getByTestId("template-preview").getByTestId("preview-body");
  await expect(body).toHaveText("Hola Café Armenia, ¿viste el catálogo?");
  await expect(body.locator("strong")).toHaveText("Café Armenia");
  await expect(body.locator("em")).toHaveText("¿viste el catálogo?");
  await expect(dialog.getByTestId("template-preview").getByTestId("preview-subject")).toHaveCount(0);
});

test("PLANTILLAS PROPUESTAS > Crear: el diálogo con vista previa no desborda en móvil", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByLabel("Mensaje").fill("Hola {nombre_lead}");
  await expect(dialog.getByTestId("template-preview")).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("PLANTILLAS PROPUESTAS: en móvil las predefinidas se ven, cuentan y no desbordan", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockApi(page, { templates: [] });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByText("3 plantillas", { exact: true })).toBeVisible();
  for (const name of PRESETS) await expect(page.getByRole("heading", { name, level: 2 })).toBeAttached();
  await expect(page.getByRole("button", { name: "Duplicar Desarrollo Web" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

const FOLLOWUP = template("t3", "whatsapp", "Recordatorio amable", "Hola {nombre_lead}, ¿pudiste ver mi mensaje?", "2026-11-22T10:00:00.000Z", "followup");

test("PLANTILLAS PROPUESTAS: filtra por tipo, con badge, y las predefinidas solo cuentan en Propuestas", async ({ page }) => {
  await mockApi(page, { templates: [...seed(), FOLLOWUP] });
  await page.goto("/campanas?tab=plantillas");
  await expect(page.getByText("6 plantillas", { exact: true })).toBeVisible();
  const kinds = page.getByRole("group", { name: "Filtrar por tipo" });
  await expect(kinds.getByRole("button", { name: /Todos/ })).toContainText("6");
  await expect(kinds.getByRole("button", { name: /Propuestas/ })).toContainText("5");
  await expect(kinds.getByRole("button", { name: /Seguimientos/ })).toContainText("1");
  await kinds.getByRole("button", { name: /Seguimientos/ }).click();
  await expect(page.getByRole("heading", { name: "Recordatorio amable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toHaveCount(0);
  await expect(page.locator("[data-preset]")).toHaveCount(0);
  await expect(page.getByText("1 plantilla", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Recordatorio amable" }).getByText("Seguimiento", { exact: true })).toBeVisible();
  await kinds.getByRole("button", { name: /Propuestas/ }).click();
  await expect(page.getByRole("heading", { name: "Recordatorio amable" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Primer contacto" })).toBeVisible();
  await expect(page.locator("[data-preset]")).toHaveCount(3);
});

test("PLANTILLAS PROPUESTAS > Crear: elige el tipo Seguimiento, arranca con el tipo del filtro y lo envía", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("group", { name: "Filtrar por tipo" }).getByRole("button", { name: /Seguimientos/ }).click();
  await page.getByRole("button", { name: "Crear" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  const type = dialog.getByRole("group", { name: "Tipo" });
  await expect(type.getByRole("button", { name: "Seguimiento" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "WhatsApp" }).click();
  await dialog.getByLabel("Nombre de la plantilla").fill("Retomar");
  await dialog.getByLabel("Mensaje").fill("Hola, ¿viste mi mensaje?");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Retomar" })).toBeVisible();
  expect(calls.find((call) => call.method === "POST" && call.path === "/api/proposal-templates")?.body).toEqual({ channel: "whatsapp", kind: "followup", name: "Retomar", subject: "", body: "Hola, ¿viste mi mensaje?" });
});

test("PLANTILLAS PROPUESTAS > Crear con Leadtita envía el tipo; Editar muestra el tipo sin poder cambiarlo", async ({ page }) => {
  const calls = await mockApi(page, { templates: [FOLLOWUP] });
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Crear" }).click();
  let dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await dialog.getByRole("group", { name: "Tipo" }).getByRole("button", { name: "Seguimiento" }).click();
  await dialog.getByRole("button", { name: "Con Leadtita" }).click();
  await dialog.getByRole("button", { name: "Generar con Leadtita" }).click();
  await expect(dialog.getByText("Borrador de Leadtita. Revisalo y guardalo.")).toBeVisible();
  expect(calls.find((call) => call.path === "/api/proposal-templates/generate")?.body).toEqual({ channel: "gmail", kind: "followup", instruction: "" });
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Editar Recordatorio amable" }).click();
  dialog = page.getByRole("dialog", { name: "Editar plantilla" });
  await expect(dialog.getByRole("group", { name: "Tipo" })).toHaveCount(0);
  await expect(dialog.getByText("Seguimiento", { exact: true })).toBeVisible();
});

test("PLANTILLAS PROPUESTAS > Duplicar predefinida: el tipo es siempre Propuesta", async ({ page }) => {
  await mockApi(page, { templates: [FOLLOWUP] });
  await page.goto("/campanas?tab=plantillas");
  await page.getByRole("button", { name: "Duplicar SaaS" }).click();
  const dialog = page.getByRole("dialog", { name: /Nueva plantilla/ });
  await expect(dialog.getByRole("group", { name: "Tipo" }).getByRole("button", { name: "Propuesta" })).toHaveAttribute("aria-pressed", "true");
});
