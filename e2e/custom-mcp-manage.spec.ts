import { expect, test, type Page } from "@playwright/test";

// /conectores: administrar un MCP personalizado como en Claude (renombrar, logo, desconectar, cambiar de cuenta, habilitar, eliminar).
// Todo /api está simulado: nada toca PocketBase ni un proveedor real.
const user = { id: "mg-e2e", email: "mg@example.com", name: "MG", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "biz-mg", name: "Demo", domain: "", summary: "Demo", location: "BA", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z", markets: [], businessTypes: [], channels: [], onboardingStep: "done" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGNQmODwHxkzkC4AAAn4HvEQ5tmgAAAAAElFTkSuQmCC", "base64");

type Conn = { id: string; name: string; url: string; authMode: "none" | "token" | "oauth"; scope: "account" | "business"; canManage: boolean; enabled: boolean; status?: "active" | "pending" | "expired" | "disconnected"; account?: string; updated?: string };
const loruppa = (over: Partial<Conn> = {}): Conn => ({ id: "loruppa", name: "Loruppa", url: "https://loruppa.vercel.app/mcp", authMode: "oauth", scope: "account", canManage: true, enabled: true, status: "active", account: "ana@loruppa.test", updated: "v1", ...over });

async function setup(page: Page, connections: Conn[] = [loruppa()]) {
  const state = { connections, patches: [] as { id: string; body: Record<string, unknown> }[], disconnects: [] as string[], reconnects: [] as { id: string; body: Record<string, unknown> }[], deletes: [] as string[], iconRequests: [] as string[], patchError: "" };
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id } }));
  await page.route("**/api/oauth/grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/integrations/custom-mcp", (route) => route.fulfill({ json: { hasActivePlan: true, connections: state.connections, business: { id: business.id, name: business.name, canManage: true, hasActivePlan: true } } }));
  // Logo: solo "with-logo" tiene uno (PNG); el resto responde 404 como el servidor cuando el host no tiene favicon.
  await page.route(/\/api\/integrations\/custom-mcp\/[\w-]+\/icon/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
    state.iconRequests.push(new URL(route.request().url()).pathname.split("/").slice(-2).join("/") + new URL(route.request().url()).search);
    return id === "with-logo" ? route.fulfill({ status: 200, contentType: "image/png", body: PNG }) : route.fulfill({ status: 404, json: { error: "no_icon" } });
  });
  await page.route(/\/api\/integrations\/custom-mcp\/[\w-]+\/disconnect$/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
    state.disconnects.push(id);
    state.connections = state.connections.map((item) => item.id === id ? { ...item, status: "disconnected", account: undefined } : item);
    return route.fulfill({ json: { status: "disconnected" } });
  });
  await page.route(/\/api\/integrations\/custom-mcp\/[\w-]+\/reconnect$/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
    state.reconnects.push({ id, body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({ json: { authorizationUrl: "https://auth.example.test/authorize?prompt=login" } });
  });
  await page.route(/\/api\/integrations\/custom-mcp\/[\w-]+$/, (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split("/").at(-1) ?? "";
    if (request.method() === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.patches.push({ id, body });
      if (state.patchError) return route.fulfill({ status: 503, json: { error: state.patchError } });
      state.connections = state.connections.map((item) => item.id === id ? { ...item, ...(typeof body.name === "string" ? { name: body.name } : {}), ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}), updated: `v${state.patches.length + 1}` } : item);
      const saved = state.connections.find((item) => item.id === id);
      return route.fulfill({ json: { name: saved?.name, enabled: saved?.enabled, updated: saved?.updated } });
    }
    if (request.method() === "DELETE") {
      state.deletes.push(id);
      state.connections = state.connections.filter((item) => item.id !== id);
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ status: 405, json: {} });
  });
  await page.route("https://auth.example.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>consent</title><h1>Consentimiento del proveedor</h1>" }));
  return state;
}

const shot = (page: Page, name: string) => process.env.CONN_SHOT ? page.screenshot({ path: process.env.CONN_SHOT.replace(".png", `-${name}.png`), fullPage: true }) : Promise.resolve(undefined);
const menu = async (page: Page, name = "Loruppa") => {
  await page.getByRole("button", { name: `Más acciones para ${name}` }).click();
  return page.getByRole("menu", { name: `Más acciones para ${name}` });
};

test.describe("administrar MCP personalizado", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("MCP ADMIN MENÚ: lista renombrar, logo, cambiar de cuenta, desconectar, deshabilitar y eliminar", async ({ page }) => {
    await setup(page);
    await page.goto("/conectores");
    const row = page.getByTestId("custom-mcp-loruppa");
    await expect(row.getByText("loruppa.vercel.app · OAuth")).toBeVisible();
    await expect(row.getByText("Cuenta: ana@loruppa.test")).toBeVisible();
    const items = await menu(page);
    for (const name of ["Renombrar", "Cambiar logo", "Cambiar de cuenta", "Desconectar", "Deshabilitar", "Eliminar"]) await expect(items.getByRole("menuitem", { name })).toBeVisible();
    await shot(page, "menu");
  });

  test("MCP ADMIN RENOMBRAR: guarda el nombre nuevo y lo muestra", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Renombrar" }).click();
    const form = page.getByRole("form", { name: "Renombrar" });
    await expect(form.getByLabel("Nombre")).toHaveValue("Loruppa");
    await expect(form.getByRole("button", { name: "Guardar nombre" })).toBeDisabled();
    await form.getByLabel("Nombre").fill("Loruppa CRM");
    await shot(page, "rename");
    await form.getByRole("button", { name: "Guardar nombre" }).click();
    await expect(page.getByTestId("custom-mcp-loruppa").getByText("Loruppa CRM", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Nombre actualizado." })).toBeVisible();
    expect(state.patches).toEqual([{ id: "loruppa", body: { name: "Loruppa CRM" } }]);
  });

  test("MCP ADMIN LOGO: favicon del sitio si existe, enchufe si no, y se puede subir, poner URL o volver al sitio", async ({ page }) => {
    const state = await setup(page, [loruppa(), loruppa({ id: "with-logo", name: "Con logo", url: "https://logo.example.com/mcp" })]);
    await page.goto("/conectores");
    const plain = page.getByTestId("custom-mcp-loruppa").getByTestId("connector-icon");
    const withLogo = page.getByTestId("custom-mcp-with-logo").getByTestId("connector-icon");
    await expect(withLogo).toHaveAttribute("data-icon", "image");
    await expect(plain).toHaveAttribute("data-icon", "fallback");
    await expect(withLogo.locator("img")).toHaveAttribute("src", /\/api\/integrations\/custom-mcp\/with-logo\/icon\?v=v1$/);
    expect(state.iconRequests).toEqual(expect.arrayContaining(["loruppa/icon?v=v1", "with-logo/icon?v=v1"]));
    await shot(page, "logo-fallback");

    await (await menu(page)).getByRole("menuitem", { name: "Cambiar logo" }).click();
    const group = page.getByRole("group", { name: "Logo de Loruppa" });
    await expect(group.getByText("Sin logo propio, mostramos el del sitio")).toBeVisible();
    await shot(page, "logo-form");
    // URL https propia
    await group.getByLabel("URL de la imagen (https)").fill("https://cdn.example.com/logo.png");
    await group.getByRole("button", { name: "Usar esta URL" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Logo actualizado." })).toBeVisible();
    expect(state.patches.at(-1)).toEqual({ id: "loruppa", body: { icon: "https://cdn.example.com/logo.png" } });
    // El logo se pide de nuevo con la versión nueva (el mock sigue sin logo para este id, por eso queda el enchufe).
    await expect.poll(() => state.iconRequests).toContain("loruppa/icon?v=v2");
    // Subir imagen: se reduce en el navegador a un data URL chico
    await (await menu(page)).getByRole("menuitem", { name: "Cambiar logo" }).click();
    await page.getByTestId("logo-file").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("status").filter({ hasText: "Logo actualizado." })).toBeVisible();
    const upload = state.patches.at(-1)?.body.icon;
    expect(typeof upload === "string" && /^data:image\/(webp|png);base64,/.test(upload) && upload.length < 19_000).toBe(true);
    // Volver al logo del sitio
    await (await menu(page)).getByRole("menuitem", { name: "Cambiar logo" }).click();
    await page.getByRole("button", { name: "Usar el logo del sitio" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Volvimos al logo del sitio." })).toBeVisible();
    expect(state.patches.at(-1)).toEqual({ id: "loruppa", body: { icon: null } });
  });

  test("MCP ADMIN LOGO: un archivo que no es imagen se rechaza sin llamar al servidor y un error del servidor se informa", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Cambiar logo" }).click();
    await page.getByTestId("logo-file").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("no soy una imagen") });
    await expect(page.getByRole("alert").filter({ hasText: "No pudimos usar esa imagen" })).toBeVisible();
    expect(state.patches).toHaveLength(0);
    state.patchError = "icon_unavailable";
    await page.getByLabel("URL de la imagen (https)").fill("https://cdn.example.com/logo.png");
    await page.getByRole("button", { name: "Usar esta URL" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Cambiar el logo todavía no está disponible" })).toBeVisible();
  });

  test("MCP ADMIN DESCONECTAR: cierra la sesión pero la conexión sigue en la lista como desconectada", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Desconectar" }).click();
    const row = page.getByTestId("custom-mcp-loruppa");
    await expect(row).toHaveAttribute("data-health", "disconnected");
    await expect(row.getByText("Desconectado", { exact: true })).toBeVisible();
    await expect(row.getByText("Cuenta: ana@loruppa.test")).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Conectar Loruppa" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Loruppa quedó desconectado" })).toBeVisible();
    expect(state.disconnects).toEqual(["loruppa"]);
    expect(state.deletes).toEqual([]);
    const items = await menu(page);
    await expect(items.getByRole("menuitem", { name: "Volver a iniciar sesión" })).toBeVisible();
    await expect(items.getByRole("menuitem", { name: "Desconectar" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await shot(page, "disconnected");
  });

  test("MCP ADMIN CAMBIAR DE CUENTA: reinicia el OAuth de la misma conexión pidiendo otra cuenta", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Cambiar de cuenta" }).click();
    await expect(page.getByRole("heading", { name: "Consentimiento del proveedor" })).toBeVisible();
    expect(state.reconnects).toEqual([{ id: "loruppa", body: { switchAccount: true, returnTo: "conectores" } }]);
    expect(state.deletes).toEqual([]);
  });

  test("MCP ADMIN VOLVER A INICIAR SESIÓN: desde desconectada, el botón relanza el OAuth sin pedir otra cuenta", async ({ page }) => {
    const state = await setup(page, [loruppa({ status: "disconnected", account: undefined })]);
    await page.goto("/conectores");
    await page.getByTestId("custom-mcp-loruppa").getByRole("button", { name: "Conectar Loruppa" }).click();
    await expect(page.getByRole("heading", { name: "Consentimiento del proveedor" })).toBeVisible();
    expect(state.reconnects).toEqual([{ id: "loruppa", body: { switchAccount: false, returnTo: "conectores" } }]);
  });

  test("MCP ADMIN HABILITAR: deshabilitar y habilitar alternan el estado y el menú", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Deshabilitar" }).click();
    const row = page.getByTestId("custom-mcp-loruppa");
    await expect(row).toHaveAttribute("data-enabled", "false");
    await expect(row.getByText("Deshabilitado", { exact: true })).toBeVisible();
    expect(state.patches).toEqual([{ id: "loruppa", body: { enabled: false } }]);
    await shot(page, "disabled");
    await (await menu(page)).getByRole("menuitem", { name: "Habilitar" }).click();
    await expect(row).toHaveAttribute("data-enabled", "true");
    await expect(row.getByText("Deshabilitado", { exact: true })).toHaveCount(0);
    expect(state.patches.at(-1)).toEqual({ id: "loruppa", body: { enabled: true } });
  });

  test("MCP ADMIN ELIMINAR: pide confirmación; cancelar no borra y confirmar elimina la conexión", async ({ page }) => {
    const state = await setup(page);
    await page.goto("/conectores");
    await (await menu(page)).getByRole("menuitem", { name: "Eliminar" }).click();
    const confirm = page.getByRole("group", { name: "Eliminar Loruppa" });
    await expect(confirm.getByText("Se borra la conexión y sus credenciales.")).toBeVisible();
    await shot(page, "delete-confirm");
    await confirm.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirm).toHaveCount(0);
    expect(state.deletes).toEqual([]);
    await (await menu(page)).getByRole("menuitem", { name: "Eliminar" }).click();
    await page.getByRole("group", { name: "Eliminar Loruppa" }).getByRole("button", { name: "Sí, eliminar" }).click();
    await expect(page.getByTestId("custom-mcp-loruppa")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Servidor eliminado." })).toBeVisible();
    expect(state.deletes).toEqual(["loruppa"]);
  });

  test("MCP ADMIN PERMISOS: quien no administra la conexión no ve el menú", async ({ page }) => {
    await setup(page, [loruppa({ canManage: false })]);
    await page.goto("/conectores");
    const row = page.getByTestId("custom-mcp-loruppa");
    await expect(row.getByText("Loruppa", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Más acciones para Loruppa" })).toHaveCount(0);
  });

  test("MCP ADMIN SIN OAUTH: una conexión con token no ofrece desconectar ni cambiar de cuenta", async ({ page }) => {
    await setup(page, [loruppa({ authMode: "token", account: undefined })]);
    await page.goto("/conectores");
    const items = await menu(page);
    await expect(items.getByRole("menuitem", { name: "Renombrar" })).toBeVisible();
    await expect(items.getByRole("menuitem", { name: "Eliminar" })).toBeVisible();
    await expect(items.getByRole("menuitem", { name: "Desconectar" })).toHaveCount(0);
    await expect(items.getByRole("menuitem", { name: "Cambiar de cuenta" })).toHaveCount(0);
  });
});

// Contrato de seguridad real (sin mock): sin sesión ninguna ruta de administración actúa y se rechazan orígenes ajenos.
test("MCP ADMIN API: las rutas de administración exigen origen y sesión", async ({ request }) => {
  const id = "abcdefghij12345";
  const base = "/api/integrations/custom-mcp";
  for (const [method, path, data] of [["patch", `${base}/${id}`, { name: "x" }], ["post", `${base}/${id}/disconnect`, {}], ["post", `${base}/${id}/reconnect`, {}], ["delete", `${base}/${id}`, undefined]] as const) {
    const foreign = await request[method](path, { ...(data ? { data } : {}), headers: { Origin: "https://evil.example" } });
    expect(foreign.status(), `${method} ${path} con origen ajeno`).toBe(403);
    const anonymous = await request[method](path, data ? { data } : {});
    expect([401, 403], `${method} ${path} sin sesión`).toContain(anonymous.status());
  }
  const icon = await request.get(`${base}/${id}/icon`);
  expect(icon.status()).toBe(401);
});
