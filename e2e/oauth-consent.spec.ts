import { expect, test, type Page } from "@playwright/test";

// Consentimiento OAuth del conector MCP: permisos opcionales apagados, URL de retorno completa y aviso de host no verificado.
// La API de autorización está mockeada: no emite códigos ni toca datos.
const user = { id: "u1", email: "test@example.com", role: "user", verified: true, credits: 0 };
const ALL_SCOPES = ["read", "write", "credits", "send"];

type Authorize = { clientName: string; redirectHost: string; redirectUri: string; verified: boolean };

async function mockConsent(page: Page, request: Authorize) {
  await page.routeWebSocket(/hmr/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => { if (!/"type":"(reloadPage|turbopack-message)"/.test(String(message))) ws.send(message); });
    ws.onMessage((message) => server.send(message));
  });
  await page.route("**/challenges.cloudflare.com/**", (route) => route.abort());
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  const posted: { scopes: string[]; decision: string }[] = [];
  await page.route(/\/api\/oauth\/authorize/, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ...request, scopes: ALL_SCOPES } });
    posted.push(route.request().postDataJSON());
    return route.fulfill({ json: { redirectTo: "/pricing" } });
  });
  return posted;
}

const verified: Authorize = { clientName: "Claude", redirectHost: "claude.ai", redirectUri: "https://claude.ai/api/mcp/auth_callback", verified: true };
const unverified: Authorize = { clientName: "Claude Oficial", redirectHost: "evil.example-app.com", redirectUri: "https://evil.example-app.com/cb?x=1", verified: false };

test("consent: enviar y créditos vienen apagados y solo viajan los permisos incluidos", async ({ page }) => {
  const posted = await mockConsent(page, verified);
  await page.goto("/oauth/authorize?client_id=x");
  await expect(page.locator("main h1").first()).toHaveText(/Claude quiere acceder/);
  const switches = page.getByRole("switch");
  await expect(switches).toHaveCount(2);
  for (const control of await switches.all()) await expect(control).not.toBeChecked();
  await expect(page.getByText("https://claude.ai/api/mcp/auth_callback")).toBeVisible();
  await expect(page.getByText("No verificada")).toHaveCount(0);
  await page.screenshot({ path: "test-results/oauth-consent-verified.png", fullPage: true });
  await page.getByRole("button", { name: "Permitir" }).click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0].decision).toBe("allow");
  expect(posted[0].scopes).toEqual(["read", "write"]);
});

test("consent: un permiso opcional solo se concede si se activa", async ({ page }) => {
  const posted = await mockConsent(page, verified);
  await page.goto("/oauth/authorize?client_id=x");
  await expect(page.getByRole("switch")).toHaveCount(2);
  await page.getByText("Buscar y analizar").click();
  await expect(page.getByRole("switch").first()).toBeChecked();
  await page.getByRole("button", { name: "Permitir" }).click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0].scopes).toEqual(["read", "write", "credits"]);
});

test("consent: host desconocido se marca no verificado y su nombre no es el título", async ({ page }) => {
  await mockConsent(page, unverified);
  await page.goto("/oauth/authorize?client_id=x");
  await expect(page.locator("main h1").first()).toHaveText(/evil\.example-app\.com quiere|app en evil\.example-app\.com/);
  await expect(page.locator("main h1").first()).not.toContainText("Claude Oficial");
  await expect(page.getByText("No verificada")).toBeVisible();
  await expect(page.getByText("https://evil.example-app.com/cb?x=1")).toBeVisible();
  await page.screenshot({ path: "test-results/oauth-consent-unverified.png", fullPage: true });
});
