import { expect, test, type Page, type Route } from "@playwright/test";

// Mis negocios: Administrar / Usar como negocio activo / Eliminar (contrato lib/workspace/types.ts).
// Sesión y API simuladas en el navegador: ningún request de la página toca PocketBase (e2e corre contra producción).
const user = { id: "biz-e2e", email: "biz@example.com", name: "Biz", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

const B1 = "bizaaaaaaaaaaa1";
const B2 = "bizaaaaaaaaaaa2";

function seed() {
  return [
    {
      id: B1, name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
      headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos", "Pedidos por WhatsApp"], buyerSearches: ["catálogo online"],
      competitors: [{ name: "Wix", domain: "wix.com" }], created: "2026-11-20T10:00:00.000Z",
    },
    {
      id: B2, name: "Ferretería Sur", domain: "ferreteriasur.com", summary: "Herramientas para obra.", location: "Argentina", country: "Argentina",
      headline: "Todo para la obra", valueProps: ["Entrega en el día"], buyerSearches: ["ferretería cerca"],
      competitors: [], created: "2026-11-21T10:00:00.000Z",
    },
  ];
}

type Call = { method: string; path: string; body: unknown };

/** API simulada con estado: PATCH/DELETE cambian la lista y el activo que devuelve GET. */
async function mockBusinesses(page: Page, options: { businesses?: ReturnType<typeof seed>; deleteError?: { status: number; error: string } } = {}) {
  const state = { businesses: options.businesses ?? seed(), activeId: B1 };
  const calls: Call[] = [];
  await page.addInitScript((email) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1");
    const w = window as unknown as { __activeBusinessEvents: number };
    w.__activeBusinessEvents = 0;
    window.addEventListener("leadta:active-business-changed", () => { w.__activeBusinessEvents += 1; });
  }, user.email);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/(businesses|sales-campaigns|proposals)(\/|\?|$)/, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    let body: unknown = null;
    try { body = request.postDataJSON(); } catch { body = request.postData(); }
    calls.push({ method, path: path + url.search, body });

    if (path === "/api/businesses" && method === "GET") return route.fulfill({ json: { businesses: state.businesses, activeId: state.activeId } });
    if (path === "/api/businesses/active" && method === "PATCH") {
      state.activeId = (body as { businessId: string }).businessId;
      return route.fulfill({ json: { activeId: state.activeId } });
    }
    const match = /^\/api\/businesses\/([^/]+)$/.exec(path);
    if (match) {
      const index = state.businesses.findIndex((item) => item.id === match[1]);
      if (index < 0) return route.fulfill({ status: 404, json: { error: "not_found" } });
      if (method === "PATCH") {
        state.businesses[index] = { ...state.businesses[index], ...(body as object) };
        return route.fulfill({ json: { business: state.businesses[index] } });
      }
      if (method === "DELETE") {
        if (options.deleteError) return route.fulfill({ status: options.deleteError.status, json: { error: options.deleteError.error } });
        state.businesses.splice(index, 1);
        if (state.activeId === match[1]) state.activeId = state.businesses[0]?.id ?? "";
        return route.fulfill({ json: { deletedId: match[1], activeId: state.activeId } });
      }
    }
    if (path === "/api/sales-campaigns") return route.fulfill({ json: { campaigns: [] } });
    if (path === "/api/proposals") return route.fulfill({ json: { proposals: [] } });
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return calls;
}

const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });

async function openActions(page: Page, name: string) {
  const trigger = card(page, name).getByRole("button", { name: `Acciones de ${name}` });
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

test("VER MIS NEGOCIOS: menú de acciones por negocio y chip Activo en el activo", async ({ page }) => {
  await mockBusinesses(page);
  await page.goto("/negocios");
  await expect(card(page, "Loruppa").getByText("Activo", { exact: true })).toBeVisible();
  await expect(card(page, "Ferretería Sur").getByText("Activo", { exact: true })).toHaveCount(0);

  let menu = await openActions(page, "Ferretería Sur");
  await expect(menu.getByRole("menuitem")).toHaveText(["Administrar", "Usar como negocio activo", "Eliminar"]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  menu = await openActions(page, "Loruppa");
  await expect(menu.getByRole("menuitem")).toHaveText(["Administrar", "Eliminar"]);
  await expect(menu.getByRole("menuitem", { name: "Usar como negocio activo" })).toHaveCount(0);
});

test("VER MIS NEGOCIOS: Administrar edita y guarda los datos del negocio", async ({ page }) => {
  const calls = await mockBusinesses(page);
  await page.goto("/negocios");
  const menu = await openActions(page, "Loruppa");
  await menu.getByRole("menuitem", { name: "Administrar" }).click();

  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Nombre", { exact: true })).toHaveValue("Loruppa");
  await expect(dialog.getByLabel("Puntos de la propuesta de valor")).toHaveValue("Se arma en minutos\nPedidos por WhatsApp");

  await dialog.getByLabel("Nombre", { exact: true }).fill("Loruppa Pro");
  await dialog.getByLabel("Sitio web").fill("loruppapro.com");
  await dialog.getByLabel("Descripción").fill("Catálogos y pedidos para tiendas.");
  await dialog.getByLabel("Ubicación").fill("México");
  await dialog.getByLabel("Título de la propuesta de valor").fill("Vendé por WhatsApp");
  await dialog.getByLabel("Puntos de la propuesta de valor").fill("  Listo en 5 minutos  \n\nSin comisiones\n");
  await dialog.getByLabel("Qué busca su comprador").fill("tienda online\n  catálogo whatsapp \n");
  await dialog.getByRole("button", { name: "Guardar" }).click();

  await expect(dialog).toBeHidden();
  const patch = calls.find((call) => call.method === "PATCH" && call.path === `/api/businesses/${B1}`);
  expect(patch?.body).toEqual({
    name: "Loruppa Pro", domain: "loruppapro.com", summary: "Catálogos y pedidos para tiendas.", location: "México",
    headline: "Vendé por WhatsApp", valueProps: ["Listo en 5 minutos", "Sin comisiones"], buyerSearches: ["tienda online", "catálogo whatsapp"],
  });

  const updated = card(page, "Loruppa Pro");
  await expect(updated).toBeVisible();
  await expect(updated.getByText("Catálogos y pedidos para tiendas.")).toBeVisible();
  await expect(updated.getByText(/México/)).toBeVisible();
  await expect(updated.getByText("Vendé por WhatsApp")).toBeVisible();
  await expect(updated.getByText("Listo en 5 minutos")).toBeVisible();
  await expect(updated.getByText("catálogo whatsapp")).toBeVisible();
  await expect(card(page, "Loruppa")).toHaveCount(0);
});

test("VER MIS NEGOCIOS: Administrar > Cancelar no guarda", async ({ page }) => {
  const calls = await mockBusinesses(page);
  await page.goto("/negocios");
  const menu = await openActions(page, "Loruppa");
  await menu.getByRole("menuitem", { name: "Administrar" }).click();
  const dialog = page.getByRole("dialog", { name: "Administrar negocio" });
  await dialog.getByLabel("Nombre", { exact: true }).fill("Otro nombre");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, "Loruppa")).toBeVisible();
  expect(calls.some((call) => call.method === "PATCH")).toBe(false);
});

test("CAMBIAR NEGOCIO ACTIVO: desde Mis negocios, el chip Activo pasa al elegido y avisa al sidebar", async ({ page }) => {
  const calls = await mockBusinesses(page);
  await page.goto("/negocios");
  await expect(card(page, "Loruppa").getByText("Activo", { exact: true })).toBeVisible();
  const menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Usar como negocio activo" }).click();

  await expect(card(page, "Ferretería Sur").getByText("Activo", { exact: true })).toBeVisible();
  await expect(card(page, "Loruppa").getByText("Activo", { exact: true })).toHaveCount(0);
  const patch = calls.find((call) => call.method === "PATCH" && call.path === "/api/businesses/active");
  expect(patch?.body).toEqual({ businessId: B2 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __activeBusinessEvents: number }).__activeBusinessEvents)).toBeGreaterThanOrEqual(1);
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("button", { name: "Espacio de Trabajo: Ferretería Sur", exact: true })).toBeVisible();
});

test("VER MIS NEGOCIOS: Eliminar pide confirmación; Cancelar no borra y confirmar borra", async ({ page }) => {
  const calls = await mockBusinesses(page);
  await page.goto("/negocios");
  let menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Eliminar" }).click();

  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "¿Eliminar Ferretería Sur?" })).toBeVisible();
  await expect(dialog).toContainText(/campañas/i);
  await expect(dialog).toContainText(/propuestas/i);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, "Ferretería Sur")).toBeVisible();
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);

  menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Eliminar" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Eliminar negocio" }).click();
  await expect(card(page, "Ferretería Sur")).toHaveCount(0);
  await expect(card(page, "Loruppa")).toBeVisible();
  expect(calls.filter((call) => call.method === "DELETE").map((call) => call.path)).toEqual([`/api/businesses/${B2}`]);
});

// Servidor real sin sesión: withUser corta con 401 antes de mirar el id; no toca datos.
for (const method of ["PATCH", "DELETE"] as const) {
  test(`VER MIS NEGOCIOS: ${method} /api/businesses/<id> sin sesión → 401`, async ({ request }) => {
    const response = await request.fetch("/api/businesses/x", { method, data: method === "PATCH" ? { name: "x" } : undefined });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });
}

const LAST_BUSINESS = "Tiene que quedar al menos un negocio. Creá otro para poder eliminar este.";

test("VER MIS NEGOCIOS: con un solo negocio, Eliminar queda deshabilitado y explica por qué", async ({ page }) => {
  const calls = await mockBusinesses(page, { businesses: seed().slice(0, 1) });
  await page.goto("/negocios");
  const menu = await openActions(page, "Loruppa");
  const remove = menu.getByRole("menuitem", { name: /Eliminar/ });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await expect(menu.getByText(LAST_BUSINESS)).toBeVisible();
  await remove.click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(0);
});

test("VER MIS NEGOCIOS: si el servidor responde 409 last_business, el diálogo lo explica y la tarjeta queda", async ({ page }) => {
  await mockBusinesses(page, { deleteError: { status: 409, error: "last_business" } });
  await page.goto("/negocios");
  const menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Eliminar" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Eliminar Ferretería Sur?" });
  await dialog.getByRole("button", { name: "Eliminar negocio" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(LAST_BUSINESS);
  await expect(card(page, "Ferretería Sur")).toBeVisible();
});

test("BORRAR NEGOCIO: el negocio eliminado no vuelve tras recargar y tampoco está en el selector del sidebar", async ({ page }) => {
  await mockBusinesses(page);
  await page.goto("/negocios");
  const menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Eliminar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Eliminar negocio" }).click();
  await expect(card(page, "Ferretería Sur")).toHaveCount(0);

  await page.reload();
  await expect(card(page, "Loruppa")).toBeVisible();
  await expect(card(page, "Ferretería Sur")).toHaveCount(0);

  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await nav.getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
  const switcher = page.getByRole("menu", { name: /negocio/i });
  await expect(switcher.getByRole("menuitem", { name: "Loruppa" })).toBeVisible();
  await expect(switcher.getByRole("menuitem", { name: "Ferretería Sur" })).toHaveCount(0);
});

test("BORRAR NEGOCIO: si el servidor responde 503 migration_pending (sin columna active), no finge éxito y la tarjeta queda", async ({ page }) => {
  const calls = await mockBusinesses(page, { deleteError: { status: 503, error: "migration_pending" } });
  await page.goto("/negocios");
  const menu = await openActions(page, "Ferretería Sur");
  await menu.getByRole("menuitem", { name: "Eliminar" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Eliminar Ferretería Sur?" });
  await dialog.getByRole("button", { name: "Eliminar negocio" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(card(page, "Ferretería Sur")).toBeVisible();
  expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
});
