import { expect, test, type Page, type Route } from "@playwright/test";

// Todo /api/* se simula: estas pruebas nunca escriben en PocketBase.
const user = { id: "custom-mcp-e2e", email: "mcp@example.com", name: "MCP", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-30T03:00:00.000Z" };
const business = {
  id: "biz-mcp", name: "Demo", domain: "", summary: "Demo", location: "Buenos Aires", country: "Argentina",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
  markets: [{ country: "Argentina", region: "" }], businessTypes: ["Servicios"], channels: [], onboardingStep: "done",
};
const otherBusiness = { ...business, id: "biz-mcp-2", name: "Second Demo" };
type MockConnection = { id: string; name: string; url: string; authMode: "none" | "token" | "oauth"; scope: "account" | "business"; canManage: boolean };
const savedConnection: MockConnection = { id: "conn-1", name: "CRM", url: "https://mcp.example.com/mcp", authMode: "oauth", scope: "account", canManage: true };

async function mockApi(page: Page, options: { hasActivePlan?: boolean; connections?: MockConnection[]; businessCanManage?: boolean; businessHasActivePlan?: boolean; authorizationUrl?: string; postError?: { error: string; status: number } } = {}) {
  let connections = options.connections ?? [];
  let activeBusiness = business;
  const calls: { post?: Record<string, unknown>; deleted: string[] } = { deleted: [] };
  await page.route((url) => url.pathname.startsWith("/api/"), async (route: Route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/oauth/grants") return json({ items: [] });
    if (pathname === "/api/businesses" && method === "GET") return json({ businesses: [business, otherBusiness], activeId: activeBusiness.id });
    if (pathname === "/api/businesses/active" && method === "PATCH") {
      activeBusiness = (request.postDataJSON() as { businessId: string }).businessId === otherBusiness.id ? otherBusiness : business;
      return json({ activeId: activeBusiness.id });
    }
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/custom-mcp" && request.method() === "GET") return json({
      hasActivePlan: Boolean(options.hasActivePlan), connections,
      business: { id: activeBusiness.id, name: activeBusiness.name, canManage: options.businessCanManage ?? true, hasActivePlan: options.businessHasActivePlan ?? true },
    });
    if (pathname === "/api/integrations/custom-mcp" && request.method() === "POST") {
      calls.post = request.postDataJSON() as Record<string, unknown>;
      if (options.postError) return json({ error: options.postError.error }, options.postError.status);
      if (calls.post.authMode === "oauth") return json({ authorizationUrl: options.authorizationUrl ?? "https://mcp.example.com/oauth/authorize?state=e2e" });
      const connection: MockConnection = { id: "conn-new", name: calls.post.name as string, url: calls.post.url as string, authMode: calls.post.authMode as "none" | "token" | "oauth", scope: calls.post.scope as "account" | "business", canManage: true };
      connections = [connection, ...connections];
      return json({ connection }, 201);
    }
    if (pathname.startsWith("/api/integrations/custom-mcp/") && request.method() === "DELETE") {
      const id = pathname.split("/").pop() ?? "";
      calls.deleted.push(id);
      connections = connections.filter((item) => item.id !== id);
      return route.fulfill({ status: 204, body: "" });
    }
    return json({ error: "not_found" }, 404);
  });
  return calls;
}

test("MCP PERSONALIZADO: plan activo permite conectar un servidor HTTPS público", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await expect(card.getByRole("heading", { name: "MCP personalizados" })).toBeVisible();
  await expect(card.getByText("Todavía no conectaste ningún servidor MCP.")).toBeVisible();
  await card.getByLabel("Nombre").fill("Agenda");
  await card.getByLabel("URL del servidor").fill("https://agenda.example.com/mcp");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(card.getByText("Agenda", { exact: true })).toBeVisible();
  expect(calls.post).toMatchObject({ name: "Agenda", url: "https://agenda.example.com/mcp", authMode: "none" });
});

test("MCP PERSONALIZADO: sin plan bloquea agregar, permite desconectar y lleva a planes", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: false, connections: [savedConnection] });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await expect(card.getByText("Necesitas un plan activo para conectar servidores MCP.")).toBeVisible();
  await expect(card.getByRole("link", { name: "Ver planes" })).toHaveAttribute("href", "/planes");
  await expect(card.getByRole("button", { name: "Conectar servidor" })).toHaveCount(0);
  await card.getByRole("button", { name: "Desconectar CRM" }).click();
  await card.getByRole("button", { name: "Sí, desconectar" }).click();
  expect(calls.deleted).toEqual(["conn-1"]);
  await expect(card.getByText("Todavía no conectaste ningún servidor MCP.")).toBeVisible();
});

test("MCP PERSONALIZADO: OAuth inicia autorización con registro automático por defecto", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true });
  await page.route("https://mcp.example.com/oauth/authorize**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "OAuth provider mock" }));
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("CRM OAuth");
  await card.getByLabel("URL del servidor").fill("https://mcp.example.com/mcp");
  await card.getByLabel("Autenticación").selectOption("oauth");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(page).toHaveURL(/mcp\.example\.com\/oauth\/authorize/);
  expect(calls.post).toMatchObject({ name: "CRM OAuth", url: "https://mcp.example.com/mcp", authMode: "oauth", scope: "account" });
  expect(calls.post).not.toHaveProperty("clientId");
  expect(calls.post).not.toHaveProperty("clientSecret");
});

test("MCP PERSONALIZADO: rechaza URL HTTP en el cliente", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("Inseguro");
  await card.getByLabel("URL del servidor").fill("http://mcp.example.com/mcp");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(card.getByRole("alert")).toContainText("La URL del servidor debe empezar con https://.");
  expect(calls.post).toBeUndefined();
});

test("MCP PERSONALIZADO: token queda oculto después de conectar", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("CRM seguro");
  await card.getByLabel("URL del servidor").fill("https://crm.example.com/mcp");
  await card.getByLabel("Autenticación").selectOption("token");
  await card.getByLabel("Token de acceso").fill("secret-value");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(card.getByText("CRM seguro", { exact: true })).toBeVisible();
  expect(calls.post).toMatchObject({ authMode: "token", token: "secret-value", scope: "account" });
  await expect(card.getByText("secret-value", { exact: true })).toHaveCount(0);
});

test("MCP PERSONALIZADO: OAuth puede recibir credenciales registradas por el proveedor", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true });
  await page.route("https://mcp.example.com/oauth/authorize**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "OAuth provider mock" }));
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("CRM OAuth manual");
  await card.getByLabel("URL del servidor").fill("https://mcp.example.com/mcp");
  await card.getByLabel("Autenticación").selectOption("oauth");
  await expect(card.getByLabel("ID de cliente")).toBeHidden();
  await card.getByText("Datos de OAuth (opcional)").click();
  await card.getByLabel("ID de cliente").fill("client-123");
  await card.getByLabel("Secreto de cliente").fill("secret-456");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(page).toHaveURL(/mcp\.example\.com\/oauth\/authorize/);
  expect(calls.post).toMatchObject({ authMode: "oauth", clientId: "client-123", clientSecret: "secret-456" });
});

test("MCP PERSONALIZADO: no sigue una autorización OAuth por HTTP", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true, authorizationUrl: "http://mcp.example.com/oauth/authorize" });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("CRM OAuth");
  await card.getByLabel("URL del servidor").fill("https://mcp.example.com/mcp");
  await card.getByLabel("Autenticación").selectOption("oauth");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(card.getByRole("alert")).toContainText("No pudimos conectar el servidor.");
  expect(calls.post).toMatchObject({ authMode: "oauth" });
  await expect(page).toHaveURL(/\/integraciones$/);
});

test("MCP PERSONALIZADO: explica el límite de servidores por alcance", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true, postError: { error: "connection_limit", status: 409 } });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Nombre").fill("Sexto servidor");
  await card.getByLabel("URL del servidor").fill("https://sixth.example.com/mcp");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  await expect(card.getByRole("alert")).toHaveText("Alcanzaste el máximo de 5 servidores para este alcance.");
  expect(calls.post).toHaveProperty("name", "Sexto servidor");
});

test("MCP PERSONALIZADO: muestra el resultado al volver de OAuth y ofrece traducción inglesa", async ({ page }) => {
  await mockApi(page, { hasActivePlan: true });
  await page.goto("/integraciones?customMcp=connected");
  await expect(page.getByRole("status").filter({ hasText: "Autorización completada. El servidor quedó conectado." })).toBeVisible();
  await page.goto("/en/integraciones");
  await expect(page.locator(".custom-mcp-card").getByRole("heading", { name: "Custom MCP servers" })).toBeVisible();
  await expect(page.locator(".custom-mcp-card").getByText("You haven't connected an MCP server yet.")).toBeVisible();
});

test("MCP PERSONALIZADO: negocio comparte conexión y bloquea administración a vendedores", async ({ page }) => {
  const calls = await mockApi(page, {
    hasActivePlan: true,
    businessCanManage: false,
    businessHasActivePlan: true,
    connections: [{ ...savedConnection, scope: "business", canManage: false }],
  });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Dónde usarlo").selectOption("business");
  await expect(card.getByText("La administra el dueño de este negocio.", { exact: false })).toBeVisible();
  await expect(card.getByRole("button", { name: "Desconectar CRM" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Conectar servidor" })).toHaveCount(0);
  expect(calls.post).toBeUndefined();
});

test("MCP PERSONALIZADO: dueño agrega una conexión al negocio activo", async ({ page }) => {
  const calls = await mockApi(page, { hasActivePlan: true, businessCanManage: true, businessHasActivePlan: true });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Dónde usarlo").selectOption("business");
  await card.getByLabel("Nombre").fill("CRM del negocio");
  await card.getByLabel("URL del servidor").fill("https://crm.example.com/mcp");
  await card.getByRole("button", { name: "Conectar servidor" }).click();
  expect(calls.post).toMatchObject({ scope: "business", businessId: "biz-mcp", name: "CRM del negocio" });
});

test("MCP PERSONALIZADO: al cambiar de negocio recarga y limpia credenciales pendientes", async ({ page }) => {
  await mockApi(page, { hasActivePlan: true });
  await page.goto("/integraciones");
  const card = page.locator(".custom-mcp-card");
  await card.getByLabel("Dónde usarlo").selectOption("business");
  await card.getByLabel("Nombre").fill("Privado");
  await card.getByLabel("URL del servidor").fill("https://private.example.com/mcp");
  await card.getByLabel("Autenticación").selectOption("token");
  await card.getByLabel("Token de acceso").fill("secret-value");
  await page.getByRole("button", { name: /Espacio de Trabajo: Demo/ }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: "Second Demo" }).click();
  await expect(page.getByTestId("integrations-business")).toHaveText("Canales de Second Demo");
  await expect(card.getByLabel("Dónde usarlo")).toHaveValue("account");
  await expect(card.getByLabel("Nombre")).toHaveValue("");
  await expect(card.getByLabel("URL del servidor")).toHaveValue("");
  await expect(card.getByLabel("Token de acceso")).toHaveCount(0);
});
