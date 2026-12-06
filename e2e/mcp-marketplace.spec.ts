import { expect, test, type Page } from "@playwright/test";

// Marketplace de herramientas MCP: /conectores (botón + modal), /conectores/marketplace (grilla) y /conectores/marketplace/[herramienta] (detalle).
// Todo /api está simulado: nada toca PocketBase ni proveedores externos.
const user = { id: "mk-e2e", email: "mk@example.com", name: "MK", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "biz-mk", name: "Demo", domain: "", summary: "Demo", location: "BA", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z", markets: [], businessTypes: [], channels: [], onboardingStep: "done" };

type Conn = { id: string; name: string; url: string; authMode: "none" | "token" | "oauth"; scope: "account" | "business"; canManage: boolean; enabled: boolean; status?: "active" | "pending" | "expired" };
const conn = (over: Partial<Conn>): Conn => ({ id: "abcdefghijklmno", name: "Notion", url: "https://mcp.notion.com/mcp", authMode: "oauth", scope: "account", canManage: true, enabled: true, status: "active", ...over });

async function setup(page: Page, opts: { connections?: Conn[]; plan?: boolean; businessPlan?: boolean; owner?: boolean; noBusiness?: boolean } = {}) {
  const state = { connections: [...(opts.connections ?? [])], posts: [] as Record<string, unknown>[], deletes: [] as string[] };
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id } }));
  await page.route("**/api/oauth/grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/integrations/custom-mcp", (route) => route.fulfill({ json: { hasActivePlan: opts.plan ?? true, connections: state.connections, business: opts.noBusiness ? null : { id: business.id, name: business.name, canManage: opts.owner ?? true, hasActivePlan: opts.businessPlan ?? true } } }));
  await page.route(/\/api\/integrations\/custom-mcp\/[a-z0-9]+$/, (route) => {
    const id = route.request().url().split("/").pop() ?? "";
    state.deletes.push(id);
    state.connections = state.connections.filter((item) => item.id !== id);
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/integrations/mcp-marketplace", (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.posts.push(body);
    if (body.id === "stripe") return route.fulfill({ status: 502, json: { error: "registration_rejected" } });
    if (body.id === "linear") return route.fulfill({ status: 409, json: { error: "connection_limit" } });
    return route.fulfill({ status: 201, json: { authorizationUrl: "https://auth.example.test/authorize?client=leadta" } });
  });
  await page.route("https://auth.example.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>consent</title><h1>Consentimiento del proveedor</h1>" }));
  return state;
}

const shot = (page: Page, name: string, viewport: "desktop" | "mobile") => process.env.MCP_SHOT ? page.screenshot({ path: process.env.MCP_SHOT.replace(".png", `-${name}-${viewport}.png`), fullPage: true }) : Promise.resolve(undefined);

async function openGrid(page: Page, path = "/conectores/marketplace") {
  await page.goto(path);
  await expect(page.getByTestId("mcp-card-notion")).toBeVisible();
}

for (const [viewport, size] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]] as const) {
  test.describe(viewport, () => {
    test.use({ viewport: size });

    test("MARKETPLACE MCP: /conectores solo muestra el acceso; \"Explorar marketplace\" abre el directorio", async ({ page }) => {
      await setup(page);
      await page.goto("/conectores");
      await expect(page.getByTestId("connectors-personal")).toBeVisible();
      await expect(page.locator("[data-testid^='mcp-card-']")).toHaveCount(0);
      await expect(page.getByTestId("connectors-personal").getByText("Todavía no conectaste ningún servidor MCP.")).toBeVisible();
      await shot(page, "connectors", viewport);
      await page.getByRole("link", { name: "Explorar marketplace" }).first().click();
      await expect(page).toHaveURL(/\/conectores\/marketplace$/);
      await expect(page.getByRole("heading", { name: "Marketplace de herramientas" })).toBeVisible();
    });

    test("MARKETPLACE MCP: grilla con logo oficial, categoría y sin desborde", async ({ page }) => {
      await setup(page, { connections: [conn({ id: "notionconn00001" }), conn({ id: "linearconn00001", name: "Linear", url: "https://mcp.linear.app/mcp", status: "pending" })] });
      await openGrid(page);
      await expect(page.locator("[data-testid^='mcp-card-']")).toHaveCount(11);
      await expect(page.getByTestId("mcp-count")).toHaveText("11 herramientas");
      for (const id of ["notion", "linear", "atlassian", "miro", "clickup", "trello", "todoist", "calendly", "stripe", "wix", "posthog"]) {
        // El logo oficial es un SVG de react-icons (Simple Icons) con el color de marca; nunca un icono genérico.
        await expect(page.getByTestId(`mcp-card-${id}`).locator("svg[fill='currentColor']").first()).toBeVisible();
      }
      await expect(page.getByTestId("mcp-card-notion")).toHaveAttribute("data-state", "connected");
      await expect(page.getByTestId("mcp-card-linear")).toHaveAttribute("data-state", "error");
      await expect(page.getByTestId("mcp-card-stripe")).toHaveAttribute("data-state", "idle");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await shot(page, "grid", viewport);
    });

    test("MARKETPLACE MCP: detalle con descripción, capacidades, fuente oficial y conexión", async ({ page }) => {
      const state = await setup(page);
      await openGrid(page);
      await page.getByTestId("mcp-card-notion").getByRole("link").click();
      await expect(page).toHaveURL(/\/conectores\/marketplace\/notion$/);
      await expect(page.getByRole("heading", { level: 1, name: /Notion/ })).toBeVisible();
      await expect(page.getByTestId("mcp-capabilities").locator("li")).toHaveCount(3);
      await expect(page.getByRole("link", { name: "Documentación oficial de Notion" })).toHaveAttribute("href", "https://developers.notion.com/guides/mcp/get-started-with-mcp");
      await expect(page.getByText("Leadtita siempre te muestra la acción y espera tu confirmación antes de ejecutarla.")).toBeVisible();
      await expect(page.getByTestId("mcp-scope-account")).toHaveAttribute("data-state", "idle");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await shot(page, "detail", viewport);
      await page.getByTestId("mcp-scope-account").getByRole("button", { name: /^Conectar Notion/ }).click();
      await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
      expect(state.posts).toEqual([{ id: "notion", scope: "account" }]);
    });
  });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("MARKETPLACE MCP: búsqueda sin tildes, filtro por categoría, estado vacío y limpiar", async ({ page }) => {
    await setup(page);
    await openGrid(page);
    const search = page.getByRole("searchbox", { name: "Buscar herramientas" });
    await search.fill("AGENDA");
    await expect(page.getByTestId("mcp-count")).toHaveText("1 herramienta");
    await expect(page.getByTestId("mcp-card-calendly")).toBeVisible();
    await search.fill("");
    await page.getByRole("button", { name: "Pagos", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pagos", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-testid^='mcp-card-']")).toHaveCount(1);
    await expect(page.getByTestId("mcp-card-stripe")).toBeVisible();
    await search.fill("notion");
    await expect(page.getByTestId("mcp-empty")).toBeVisible();
    await expect(page.getByTestId("mcp-count")).toHaveText("Sin resultados");
    await page.getByTestId("mcp-empty").getByRole("button", { name: "Quitar filtros" }).click();
    await expect(page.locator("[data-testid^='mcp-card-']")).toHaveCount(11);
    await page.getByRole("button", { name: "Tareas y proyectos", exact: true }).click();
    await expect(page.locator("[data-testid^='mcp-card-']")).toHaveCount(4);
    await expect(page.getByTestId("mcp-card-trello")).toBeVisible();
  });

  test("MARKETPLACE MCP: Trello aparece, se busca, abre su detalle con fuente oficial y conecta por OAuth", async ({ page }) => {
    const state = await setup(page);
    await openGrid(page);
    await page.getByRole("searchbox", { name: "Buscar herramientas" }).fill("trello");
    await expect(page.getByTestId("mcp-count")).toHaveText("1 herramienta");
    await expect(page.getByTestId("mcp-card-trello").locator("svg[fill='currentColor']").first()).toBeVisible();
    await page.getByTestId("mcp-card-trello").getByRole("link").click();
    await expect(page).toHaveURL(/\/conectores\/marketplace\/trello$/);
    await expect(page.getByRole("heading", { level: 1, name: /Trello/ })).toBeVisible();
    await expect(page.getByTestId("mcp-capabilities").locator("li")).toHaveCount(3);
    await expect(page.getByRole("link", { name: "Documentación oficial de Trello" })).toHaveAttribute("href", "https://support.atlassian.com/trello/docs/connect-trello-to-ai-assistants-with-trello-mcp/");
    await page.getByTestId("mcp-scope-account").getByRole("button", { name: /^Conectar Trello/ }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "trello", scope: "account" }]);
  });

  test("MARKETPLACE MCP: conectada, desconectar con confirmación", async ({ page }) => {
    const state = await setup(page, { connections: [conn({ id: "notionconn00001" })] });
    await page.goto("/conectores/marketplace/notion");
    const row = page.getByTestId("mcp-scope-account");
    await expect(row).toHaveAttribute("data-state", "connected");
    await expect(row.getByText("Conectado", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "Desconectar Tu cuenta" }).click();
    await expect(row.getByText("Leadtita dejará de usar Notion.")).toBeVisible();
    await row.getByRole("button", { name: "Sí, desconectar" }).click();
    await expect(row).toHaveAttribute("data-state", "idle");
    await expect(page.getByText("Herramienta desconectada.")).toBeVisible();
    expect(state.deletes).toEqual(["notionconn00001"]);
    await expect(row.getByRole("button", { name: /^Conectar Notion/ })).toBeVisible();
  });

  test("MARKETPLACE MCP: pendiente o vencida muestra error y reconectar vuelve a pedir autorización", async ({ page }) => {
    const state = await setup(page, { connections: [conn({ id: "notionconn00001", status: "pending" })] });
    await page.goto("/conectores/marketplace/notion");
    const row = page.getByTestId("mcp-scope-account");
    await expect(row).toHaveAttribute("data-state", "error");
    await expect(row.getByText("Autorización sin completar")).toBeVisible();
    await row.getByRole("button", { name: "Reconectar" }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.deletes).toEqual(["notionconn00001"]);
    expect(state.posts).toEqual([{ id: "notion", scope: "account" }]);
  });

  test("MARKETPLACE MCP: vencida sin refresh se informa", async ({ page }) => {
    await setup(page, { connections: [conn({ id: "closeconn000001", name: "Linear", url: "https://mcp.linear.app/mcp", status: "expired" })] });
    await page.goto("/conectores/marketplace/linear");
    await expect(page.getByTestId("mcp-scope-account").getByText("Credencial vencida")).toBeVisible();
  });

  test("MARKETPLACE MCP: errores del servidor y tope se muestran en el detalle", async ({ page }) => {
    await setup(page);
    await page.goto("/conectores/marketplace/stripe");
    const row = page.getByTestId("mcp-scope-account");
    await row.getByRole("button", { name: /^Conectar Stripe/ }).click();
    await expect(row).toHaveAttribute("data-state", "error");
    await expect(row.getByRole("alert")).toHaveText("La herramienta rechazó el registro automático.");
    await page.goto("/conectores/marketplace/linear");
    await page.getByTestId("mcp-scope-account").getByRole("button", { name: /^Conectar Linear/ }).click();
    await expect(page.getByTestId("mcp-scope-account").getByRole("alert")).toContainText("Llegaste al máximo de 5 conexiones");
  });

  test("MARKETPLACE MCP: con el tope alcanzado no se puede sumar otra", async ({ page }) => {
    const hosts = ["https://mcp.linear.app/mcp", "https://mcp.clickup.com/mcp", "https://ai.todoist.net/mcp", "https://mcp.miro.com/", "https://mcp.wix.com/mcp"];
    await setup(page, { connections: hosts.map((url, index) => conn({ id: `limitconn00000${index}`, name: `S${index}`, url })) });
    await page.goto("/conectores/marketplace/stripe");
    await expect(page.getByTestId("mcp-scope-account").getByRole("button", { name: /^Conectar Stripe/ })).toBeDisabled();
    await expect(page.getByTestId("mcp-scope-account")).toContainText("Llegaste al máximo de 5 conexiones");
  });

  test("MARKETPLACE MCP: sin plan activo avisa y no deja conectar", async ({ page }) => {
    await setup(page, { plan: false });
    await page.goto("/conectores/marketplace/notion");
    const row = page.getByTestId("mcp-scope-account");
    await expect(row.getByText("Necesitás un plan activo para conectar herramientas.")).toBeVisible();
    await expect(row.getByRole("link", { name: "Ver planes" })).toBeVisible();
    await expect(row.getByRole("button")).toHaveCount(0);
  });

  test("MARKETPLACE MCP: detalle ofrece cuenta y negocio; el negocio envía su businessId", async ({ page }) => {
    const state = await setup(page, { connections: [conn({ id: "notionconn00001" }), conn({ id: "bizlinear000001", name: "Linear", url: "https://mcp.linear.app/mcp", scope: "business" })] });
    await page.goto("/conectores/marketplace/notion");
    await expect(page.getByTestId("mcp-scope-account")).toHaveAttribute("data-state", "connected");
    await expect(page.getByTestId("mcp-scope-business")).toHaveAttribute("data-state", "idle");
    await page.getByTestId("mcp-scope-business").getByRole("button", { name: /^Conectar Notion/ }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "notion", scope: "business", businessId: business.id }]);
    await page.goto("/conectores/marketplace/linear");
    await expect(page.getByTestId("mcp-scope-account")).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("mcp-scope-business")).toHaveAttribute("data-state", "connected");
  });

  test("MARKETPLACE MCP: vendedor no administra conexiones del negocio", async ({ page }) => {
    await setup(page, { owner: false, connections: [conn({ id: "bizlinear000001", name: "Linear", url: "https://mcp.linear.app/mcp", scope: "business", canManage: false })] });
    await page.goto("/conectores/marketplace/linear");
    const row = page.getByTestId("mcp-scope-business");
    await expect(row).toHaveAttribute("data-state", "connected");
    await expect(row.getByRole("button")).toHaveCount(0);
    await expect(row.getByText("Solo el dueño puede administrar conexiones del negocio activo.")).toBeVisible();
    await page.goto("/conectores/marketplace/notion");
    await expect(page.getByTestId("mcp-scope-business").getByText("Solo el dueño puede administrar conexiones del negocio activo.")).toBeVisible();
    await expect(page.getByTestId("mcp-scope-business").getByRole("button")).toHaveCount(0);
  });

  test("MARKETPLACE MCP: vuelta del OAuth informa el resultado y limpia la URL", async ({ page }) => {
    await setup(page, { connections: [conn({ id: "notionconn00001" })] });
    await page.goto("/conectores/marketplace/notion?customMcp=connected");
    await expect(page.getByTestId("mcp-oauth-result")).toHaveText("Autorización completada. La herramienta quedó conectada.");
    await expect(page).toHaveURL(/\/conectores\/marketplace\/notion$/);
    await expect(page.getByTestId("mcp-scope-account")).toHaveAttribute("data-state", "connected");
  });

  test("MARKETPLACE MCP: OAuth cancelado o fallido no deja conexión: tarjeta sin conectar, error visible y botón + Conectar", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores/marketplace/notion?customMcp=error&customMcpScope=account");
    const card = page.getByTestId("mcp-scope-account");
    await expect(card).toHaveAttribute("data-state", "idle");
    await expect(card.getByText("Sin conectar")).toBeVisible();
    await expect(page.getByTestId("mcp-oauth-error-account")).toHaveText("No se completó la autorización. Probá de nuevo.");
    await expect(card.getByText("Con error")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Reconectar" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Desconectar" })).toHaveCount(0);
    await expect(page.getByTestId("mcp-scope-business").getByTestId("mcp-oauth-error-business")).toHaveCount(0);
    await expect(page).toHaveURL(/\/conectores\/marketplace\/notion$/);
    await shot(page, "oauth-error", "desktop");
    await card.getByRole("button", { name: /^Conectar Notion/ }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "notion", scope: "account" }]);
  });

  test("MARKETPLACE MCP: OAuth fallido en inglés", async ({ page }) => {
    await setup(page);
    await page.goto("/en/conectores/marketplace/notion?customMcp=error&customMcpScope=account");
    await expect(page.getByTestId("mcp-oauth-error-account")).toHaveText("Authorization was not completed. Try again.");
  });

  test("MARKETPLACE MCP: botón + conecta rápido eligiendo alcance sin navegar la tarjeta", async ({ page }) => {
    const state = await setup(page);
    await openGrid(page);
    const plus = page.getByRole("button", { name: "Conectar Notion" });
    await expect(plus).toBeEnabled();
    const box = await plus.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(36);
    expect(box?.height).toBeGreaterThanOrEqual(36);
    await plus.click();
    await expect(page).toHaveURL(/\/conectores\/marketplace$/);
    const menu = page.getByTestId("mcp-quick-menu-notion");
    await expect(menu.getByText("Conectar en:")).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Tu cuenta" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Negocio: Demo" })).toBeVisible();
    await shot(page, "quick-menu", "desktop");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(plus).toBeFocused();
    await plus.click();
    await page.mouse.click(5, 5);
    await expect(menu).toHaveCount(0);
    await plus.click();
    await menu.getByRole("menuitem", { name: "Negocio: Demo" }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "notion", scope: "business", businessId: business.id }]);
  });

  test("MARKETPLACE MCP: + en cuenta envía scope account; la tarjeta sigue llevando al detalle", async ({ page }) => {
    const state = await setup(page);
    await openGrid(page);
    await page.getByRole("button", { name: "Conectar Miro" }).click();
    await page.getByTestId("mcp-quick-menu-miro").getByRole("menuitem", { name: "Tu cuenta" }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "miro", scope: "account" }]);
    await page.goto("/conectores/marketplace");
    await page.getByTestId("mcp-card-miro").getByRole("link", { name: "Ver Miro" }).click();
    await expect(page).toHaveURL(/\/conectores\/marketplace\/miro$/);
  });

  test("MARKETPLACE MCP: + muestra el error del servidor dentro del menú", async ({ page }) => {
    await setup(page);
    await openGrid(page);
    await page.getByRole("button", { name: "Conectar Stripe" }).click();
    await page.getByTestId("mcp-quick-menu-stripe").getByRole("menuitem", { name: "Tu cuenta" }).click();
    await expect(page.getByTestId("mcp-quick-menu-stripe").getByRole("alert")).toHaveText("La herramienta rechazó el registro automático.");
    await expect(page).toHaveURL(/\/conectores\/marketplace$/);
  });

  test("MARKETPLACE MCP: conectada muestra check lime que lleva al detalle y sin menú +", async ({ page }) => {
    await setup(page, { connections: [conn({ id: "notionconn00001" })] });
    await openGrid(page);
    const check = page.getByTestId("mcp-quick-notion");
    await expect(check).toHaveAttribute("data-kind", "connected");
    await expect(check).toHaveAccessibleName("Conectado: Notion");
    await expect(page.getByRole("button", { name: "Conectar Notion" })).toHaveCount(0);
    await check.hover();
    await expect(check.getByText("Conectado", { exact: true })).toBeVisible();
    await shot(page, "quick-connected", "desktop");
    await check.click();
    await expect(page).toHaveURL(/\/conectores\/marketplace\/notion$/);
  });

  test("MARKETPLACE MCP: cargando el + queda deshabilitado sin spinner; si el estado falla sigue usable", async ({ page }) => {
    const state = await setup(page);
    await page.route("**/api/integrations/custom-mcp", async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.fulfill({ status: 500, json: { error: "boom" } }); });
    await page.goto("/conectores/marketplace");
    const plus = page.getByRole("button", { name: "Conectar Notion" });
    await expect(plus).toBeDisabled();
    await expect(page.getByTestId("mcp-card-notion").locator(".animate-spin")).toHaveCount(0);
    await expect(page.getByText("No pudimos cargar tus conexiones.")).toBeVisible();
    await expect(plus).toBeEnabled();
    await plus.click();
    const menu = page.getByTestId("mcp-quick-menu-notion");
    await expect(menu.getByRole("menuitem")).toHaveCount(1);
    await menu.getByRole("menuitem", { name: "Tu cuenta" }).click();
    await expect(page).toHaveURL(/auth\.example\.test\/authorize/);
    expect(state.posts).toEqual([{ id: "notion", scope: "account" }]);
  });

  test("MARKETPLACE MCP: + ofrece solo los alcances permitidos al rol", async ({ page }) => {
    await setup(page, { owner: false });
    await openGrid(page);
    await page.getByRole("button", { name: "Conectar Notion" }).click();
    const menu = page.getByTestId("mcp-quick-menu-notion");
    await expect(menu.getByRole("menuitem")).toHaveCount(1);
    await expect(menu.getByRole("menuitem", { name: "Tu cuenta" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await setup(page, { plan: false, businessPlan: false });
    await page.reload();
    await page.getByRole("button", { name: "Conectar Notion" }).click();
    await expect(page.getByTestId("mcp-quick-menu-notion").getByRole("menuitem")).toHaveCount(0);
    await expect(page.getByTestId("mcp-quick-menu-notion").getByText("Necesitás un plan activo para conectar herramientas.")).toBeVisible();
    await expect(page.getByTestId("mcp-quick-menu-notion").getByRole("link", { name: "Ver planes" })).toBeVisible();
  });

  test("MARKETPLACE MCP: slug fuera del catálogo es 404", async ({ page }) => {
    await setup(page);
    await page.goto("/conectores/marketplace/herramienta-inexistente");
    await expect(page.getByText("Este lead se nos escapó")).toBeVisible();
    await expect(page.getByTestId("mcp-capabilities")).toHaveCount(0);
  });

  test("MARKETPLACE MCP: en inglés", async ({ page }) => {
    await setup(page);
    await page.goto("/en/conectores/marketplace");
    await expect(page.getByRole("heading", { name: "Tool marketplace" })).toBeVisible();
    await expect(page.getByTestId("mcp-count")).toHaveText("11 tools");
    await page.getByTestId("mcp-card-notion").getByRole("link").click();
    await expect(page).toHaveURL(/\/en\/conectores\/marketplace\/notion$/);
    await expect(page.getByText("What Leadtita can do")).toBeVisible();
    await expect(page.getByTestId("mcp-scope-account").getByRole("button", { name: /^Connect Notion/ })).toBeVisible();
  });
});

// Contrato de seguridad real (sin mock): sin sesión la ruta no conecta nada y rechaza orígenes ajenos.
test("MARKETPLACE MCP: la ruta de conexión exige sesión y origen", async ({ request }) => {
  const anonymous = await request.post("/api/integrations/mcp-marketplace", { data: { id: "notion", scope: "account" } });
  expect([401, 403]).toContain(anonymous.status());
  const foreign = await request.post("/api/integrations/mcp-marketplace", { data: { id: "notion", scope: "account" }, headers: { Origin: "https://evil.example" } });
  expect(foreign.status()).toBe(403);
});
