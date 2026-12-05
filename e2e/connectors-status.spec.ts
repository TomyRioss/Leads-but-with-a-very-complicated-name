import { expect, test, type Page } from "@playwright/test";

// /conectores y /integraciones: alcance por pestaña, estados pending/expired con "Reconectar", un solo pedido de conexiones,
// error con reintento (sin spinner colgado) y refresco silencioso que no pisa el formulario. Todo /api está simulado.
const user = { id: "cs-e2e", email: "cs@example.com", name: "CS", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "biz-cs", name: "Demo", domain: "", summary: "Demo", location: "BA", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z", markets: [], businessTypes: [], channels: [], onboardingStep: "done" };

type Conn = { id: string; name: string; url: string; authMode: "none" | "token" | "oauth"; scope: "account" | "business"; canManage: boolean; enabled: boolean; status?: "active" | "pending" | "expired" };
const conn = (over: Partial<Conn>): Conn => ({ id: "c1", name: "Notion", url: "https://mcp.notion.com/mcp", authMode: "oauth", scope: "account", canManage: true, enabled: true, status: "active", ...over });
const CONNECTIONS: Conn[] = [
  conn({ id: "acc-ok", name: "Agenda cuenta", url: "https://agenda.example.com/mcp", status: "active" }),
  conn({ id: "acc-exp", name: "Notion", status: "expired" }),
  conn({ id: "biz-pen", name: "CRM negocio", url: "https://crm.example.com/mcp", scope: "business", status: "pending" }),
  conn({ id: "biz-ok", name: "Soporte negocio", url: "https://soporte.example.com/mcp", scope: "business", authMode: "token", status: "active" }),
];

async function setup(page: Page, opts: { connections?: Conn[]; listFails?: () => boolean } = {}) {
  const state = { connections: [...(opts.connections ?? CONNECTIONS)], gets: 0, getsWhenBusinessesServed: -1, deletes: [] as string[], posts: [] as { url: string; body: Record<string, unknown> }[] };
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  // Negocio activo tarde: antes de que llegue, el id es "". Un GET extra al llegar sería el pedido duplicado que se evita.
  await page.route(/\/api\/businesses(\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    state.getsWhenBusinessesServed = state.gets;
    await route.fulfill({ json: { businesses: [business], activeId: business.id } });
  });
  await page.route("**/api/oauth/grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/integrations/google/status", (route) => route.fulfill({ json: { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } } }));
  await page.route("**/api/integrations/whatsapp/status", (route) => route.fulfill({ json: { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 } }));
  await page.route("**/api/integrations/custom-mcp", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      state.posts.push({ url: request.url(), body: request.postDataJSON() as Record<string, unknown> });
      return route.fulfill({ status: 201, json: { authorizationUrl: "https://auth.example.test/authorize?client=custom" } });
    }
    state.gets += 1;
    if (opts.listFails?.()) return route.fulfill({ status: 503, json: { error: "service_unavailable" } });
    return route.fulfill({ json: { hasActivePlan: true, connections: state.connections, business: { id: business.id, name: business.name, canManage: true, hasActivePlan: true } } });
  });
  await page.route(/\/api\/integrations\/custom-mcp\/[a-z-]+$/, (route) => {
    const id = route.request().url().split("/").pop() ?? "";
    state.deletes.push(id);
    state.connections = state.connections.filter((item) => item.id !== id);
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/integrations/mcp-marketplace", (route) => {
    state.posts.push({ url: route.request().url(), body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({ status: 201, json: { authorizationUrl: "https://auth.example.test/authorize?client=leadta" } });
  });
  await page.route("https://auth.example.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>consent</title><h1>Consentimiento del proveedor</h1>" }));
  return state;
}

const shot = (page: Page, name: string) => process.env.CONN_SHOT ? page.screenshot({ path: process.env.CONN_SHOT.replace(".png", `-${name}.png`), fullPage: true }) : Promise.resolve(undefined);

test.describe("conectores", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("CONECTORES ALCANCE: cada pestaña lista solo sus conexiones y no repite el GET al llegar el negocio", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    const personal = page.getByTestId("connectors-personal");
    const businessPanel = page.getByTestId("connectors-business");
    await expect(personal.getByText("Agenda cuenta")).toBeVisible();
    await expect(personal.getByText("Notion", { exact: true })).toBeVisible();
    await expect(personal.getByText("CRM negocio")).toHaveCount(0);
    await expect(personal.getByText("Soporte negocio")).toHaveCount(0);
    await page.getByRole("tab", { name: "Negocio" }).click();
    await expect(businessPanel.getByText("CRM negocio")).toBeVisible();
    await expect(businessPanel.getByText("Soporte negocio")).toBeVisible();
    await expect(businessPanel.getByText("Agenda cuenta")).toHaveCount(0);
    await page.waitForTimeout(500);
    // Sin pedido extra cuando llega el negocio activo (en dev React StrictMode monta dos veces: ese doble inicial es ajeno).
    expect(state.getsWhenBusinessesServed).toBeGreaterThan(0);
    expect(state.gets).toBe(state.getsWhenBusinessesServed);
  });

  test("CONECTORES ESTADO: pending/expired muestran badge y Reconectar; las activas no", async ({ page }) => {
    await setup(page);
    await page.goto("/conectores");
    const expired = page.getByTestId("custom-mcp-acc-exp");
    await expect(expired.getByText("Credencial vencida")).toBeVisible();
    await expect(expired.getByRole("button", { name: "Reconectar Notion" })).toBeVisible();
    await expect(page.getByTestId("custom-mcp-acc-ok").getByRole("button", { name: /Reconectar/ })).toHaveCount(0);
    await expect(page.getByTestId("custom-mcp-acc-ok").getByText("Credencial vencida")).toHaveCount(0);
    await shot(page, "personal");
    await page.getByRole("tab", { name: "Negocio" }).click();
    const pending = page.getByTestId("custom-mcp-biz-pen");
    await expect(pending.getByText("Autorización sin completar")).toBeVisible();
    await expect(pending.getByRole("button", { name: "Reconectar CRM negocio" })).toBeVisible();
    await expect(page.getByTestId("custom-mcp-biz-ok").getByRole("button", { name: /Reconectar/ })).toHaveCount(0);
    await shot(page, "negocio");
  });

  test("CONECTORES RECONECTAR: reinicia el OAuth de la misma conexión y va al proveedor (catálogo y personalizado)", async ({ page }) => {
    const state = await setup(page);
    const reconnects: { url: string; body: Record<string, unknown> }[] = [];
    await page.route(/\/api\/integrations\/custom-mcp\/[a-z-]+\/reconnect$/, (route) => {
      reconnects.push({ url: route.request().url(), body: route.request().postDataJSON() as Record<string, unknown> });
      return route.fulfill({ json: { authorizationUrl: "https://auth.example.test/authorize?client=custom" } });
    });
    await page.goto("/conectores");
    await page.getByTestId("custom-mcp-acc-exp").getByRole("button", { name: "Reconectar Notion" }).click();
    await expect(page.getByRole("heading", { name: "Consentimiento del proveedor" })).toBeVisible();
    expect(reconnects[0]).toMatchObject({ url: expect.stringContaining("/custom-mcp/acc-exp/reconnect"), body: { switchAccount: false, returnTo: "conectores" } });

    await page.goto("/conectores");
    await page.getByRole("tab", { name: "Negocio" }).click();
    await page.getByTestId("custom-mcp-biz-pen").getByRole("button", { name: "Reconectar CRM negocio" }).click();
    await expect(page.getByRole("heading", { name: "Consentimiento del proveedor" })).toBeVisible();
    expect(reconnects[1]).toMatchObject({ url: expect.stringContaining("/custom-mcp/biz-pen/reconnect") });
    // La conexión se conserva: ya no se borra y se vuelve a crear.
    expect(state.deletes).toEqual([]);
    expect(state.posts).toEqual([]);
  });

  test("CONECTORES ERROR: si la lista falla no queda el spinner; Reintentar recupera", async ({ page }) => {
    let fail = true;
    await setup(page, { listFails: () => fail });
    await page.goto("/conectores");
    const personal = page.getByTestId("connectors-personal");
    await expect(personal.getByRole("alert")).toContainText("No pudimos cargar tus servidores MCP.");
    await expect(personal.getByText("Revisando tus servidores…")).toHaveCount(0);
    fail = false;
    await personal.getByRole("button", { name: "Reintentar" }).click();
    await expect(personal.getByText("Agenda cuenta")).toBeVisible();
    await expect(personal.getByRole("alert")).toHaveCount(0);
  });

  test("CONECTORES TIMEOUT: un pedido colgado pasa a error a los 15 s con Reintentar", async ({ page }) => {
    test.setTimeout(45_000);
    await setup(page);
    await page.route("**/api/integrations/custom-mcp", () => { /* nunca responde */ });
    await page.goto("/conectores");
    await expect(page.getByTestId("connectors-personal").getByRole("alert")).toContainText("No pudimos cargar tus servidores MCP.", { timeout: 25_000 });
    await expect(page.getByTestId("connectors-personal").getByRole("button", { name: "Reintentar" })).toBeVisible();
  });
});

test.describe("integraciones", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("INTEGRACIONES MCP: sin GET extra al llegar el negocio, lista ambos alcances con estado y el refresco silencioso conserva el formulario", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/integraciones");
    const card = page.locator(".custom-mcp-card");
    await expect(card.getByText("Agenda cuenta")).toBeVisible();
    await expect(card.getByText("CRM negocio")).toBeVisible();
    await expect(card.getByTestId("custom-mcp-acc-exp").getByText("Credencial vencida")).toBeVisible();
    await expect(card.getByTestId("custom-mcp-biz-pen").getByRole("button", { name: "Reconectar CRM negocio" })).toBeVisible();
    await page.waitForTimeout(500);
    expect(state.getsWhenBusinessesServed).toBeGreaterThan(0);
    expect(state.gets).toBe(state.getsWhenBusinessesServed);
    await card.getByLabel("Nombre").fill("Borrador");
    const before = state.gets;
    await page.evaluate(() => window.dispatchEvent(new Event("leadta:mcp-connections-changed")));
    await expect.poll(() => state.gets).toBe(before + 1);
    await expect(card.getByLabel("Nombre")).toHaveValue("Borrador");
    await shot(page, "integraciones");
  });
});
