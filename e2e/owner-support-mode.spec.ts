import { expect, test } from "@playwright/test";

// MODO APOYO (OWNER): ninguna prueba inicia una sesión real ni escribe datos. Solo se comprueba el bloqueo sin sesión owner
// y los bloqueos de acciones peligrosas con la cookie de apoyo (que el servidor trata por presencia).
const fakeSupportCookie = { cookie: "leadta_support_owner=not-a-real-token; leadta_support_flag=1" };

test("INICIAR MODO APOYO exige sesión owner", async ({ request }) => {
  const response = await request.post("/api/owner/support/start", { data: { userId: "abcdefghijklmno" } });
  expect(response.status()).toBe(401);
});

test("INICIAR MODO APOYO no acepta un usuario común como owner", async ({ request }) => {
  const response = await request.post("/api/owner/support/start", { data: { userId: "abcdefghijklmno" }, headers: { cookie: "leadta_session=not-a-real-token" } });
  expect([401, 403]).toContain(response.status());
});

test("SALIR DEL MODO APOYO sin cookie de apoyo da 401", async ({ request }) => {
  const response = await request.post("/api/auth/support/exit");
  expect(response.status()).toBe(401);
});

test("SALIR DEL MODO APOYO con una cookie falsa no restaura nada", async ({ request }) => {
  const response = await request.post("/api/auth/support/exit", { headers: fakeSupportCookie });
  expect(response.status()).toBe(401);
  expect(response.headers()["set-cookie"] ?? "").not.toMatch(/leadta_session=[^;]+;/);
});

for (const [feature, method, path] of [
  ["PAGOS Y SUSCRIPCIÓN", "POST", "/api/subscriptions"],
  ["CANCELAR SUSCRIPCIÓN", "DELETE", "/api/subscriptions"],
  ["CONFIRMAR SUSCRIPCIÓN", "GET", "/api/subscriptions/confirm?preapproval_id=abc"],
  ["CAMBIO DE CONTRASEÑA", "POST", "/api/auth/password-reset"],
  ["CONFIRMAR CONTRASEÑA", "POST", "/api/auth/password-reset/confirm"],
  ["CAMBIO DE SESIÓN (LOGIN)", "POST", "/api/auth/login"],
  ["CAMBIO DE SESIÓN (REGISTRO)", "POST", "/api/auth/register"],
  ["EMITIR TOKEN MCP (AUTORIZAR)", "POST", "/api/oauth/authorize"],
  ["REVOCAR APP MCP", "DELETE", "/api/oauth/grants"],
  ["CONECTAR GOOGLE", "GET", "/api/integrations/google/connect"],
  ["DESCONECTAR GOOGLE", "POST", "/api/integrations/google/disconnect"],
  ["CONECTAR WHATSAPP", "POST", "/api/integrations/whatsapp/connect"],
  ["DESCONECTAR WHATSAPP", "POST", "/api/integrations/whatsapp/disconnect"],
] as const) {
  test(`MODO APOYO bloquea ${feature}`, async ({ request }) => {
    const response = await request.fetch(path, { method, data: method === "GET" ? undefined : {}, headers: fakeSupportCookie, maxRedirects: 0 });
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe("support_mode_blocked");
  });
}

test("SERVIDOR MCP: un token inválido sigue siendo 401 (503 solo si PocketBase falla)", async ({ request }) => {
  const response = await request.post("/api/mcp", { data: {}, headers: { authorization: "Bearer not-a-token" } });
  expect(response.status()).toBe(401);
});

test("BANNER DE MODO APOYO no aparece sin cookie-bandera", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("complementary", { name: "Modo Apoyo" })).toHaveCount(0);
});

// UI con sesión y API simuladas en el navegador (page.route): ningún request de UI toca PocketBase.
const owner = { id: "u0", email: "owner@leadta.test", name: "Owner", credits: 999, role: "owner", access: "ok", trialEndsAt: "" };
const target = { id: "u1", email: "cliente@empresa.test", name: "Cliente", credits: 10, created: new Date().toISOString(), phone: "", lastActivity: "", role: "user", ownerContacted: false, subscription: null };

test("BOTÓN MODO APOYO en /owner pide iniciar al servidor y entra a la cuenta", async ({ page }) => {
  const posts: { path: string; body: unknown }[] = [];
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: owner } }));
  await page.route("**/api/owner/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/owner/me") return route.fulfill({ json: { ok: true } });
    if (pathname === "/api/owner/users") return route.fulfill({ json: { items: [target, { ...target, id: "u9", email: "otro-owner@leadta.test", role: "owner" }], page: 1, totalPages: 1, totalItems: 2 } });
    if (pathname === "/api/owner/support/start") {
      posts.push({ path: pathname, body: request.postDataJSON() });
      return route.fulfill({ json: { ok: true, user: { email: target.email, name: target.name } } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("/owner?s=usuarios");
  await expect(page.getByRole("button", { name: /Modo Apoyo/ })).toHaveCount(1); // no se ofrece sobre cuentas owner
  await page.getByRole("button", { name: "Entrar a la cuenta de cliente@empresa.test en Modo Apoyo" }).click();
  await expect.poll(() => posts).toEqual([{ path: "/api/owner/support/start", body: { userId: "u1" } }]);
  await page.waitForURL(/\/leadtita/);
});

test("BANNER DE MODO APOYO muestra la cuenta y SALIR vuelve a /owner", async ({ page, context, baseURL }) => {
  let exited = false;
  await context.addCookies([{ name: "leadta_support_flag", value: "1", url: baseURL! }]);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({
    json: exited
      ? { user: owner }
      : { user: { ...target, access: "ok", trialEndsAt: "" }, support: { expiresAt: new Date(Date.now() + 42 * 60_000).toISOString(), ownerEmail: owner.email } },
  }));
  await page.route("**/api/auth/support/exit", (route) => { exited = true; return route.fulfill({ json: { ok: true } }); });
  await page.goto("/pricing");
  const banner = page.getByRole("complementary", { name: "Modo Apoyo" });
  await expect(banner).toContainText("Modo Apoyo: estás en la cuenta de Cliente");
  await expect(banner).toContainText(/Quedan 4[12] minutos/);
  await banner.getByRole("button", { name: "Salir del Modo Apoyo" }).click();
  await page.waitForURL(/\/owner/);
  expect(exited).toBe(true);
});
