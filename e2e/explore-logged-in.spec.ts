import { expect, test, type Page, type Route } from "@playwright/test";

// /explorar paso 5 según la sesión: con sesión, sin banner de prueba y botón "Continuar →"; sin sesión, como siempre.
// Todo /api/* se simula en el navegador: nada llega al server real (PocketBase de producción) ni a la IA.

const user = { id: "exp-e2e", email: "exp@example.com", name: "Exp", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-03T03:00:00.000Z" };
const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para negocios.", location: "Colombia", country: "Colombia" };
const competitors = { headline: "Páginas para negocios", valueProps: ["a", "b", "c"], buyerSearches: ["x", "y", "z"], competitors: [{ name: "Wix", domain: "wix.com" }] };
const campaigns = [{ id: "restaurantes", name: "Restaurantes", icon: "store", fit: 90, pitch: "Pitch", pain: "Dolor", criteria: ["c1"], examples: ["e1"], keywords: ["restaurantes"] }];
const leads = [{ id: "lead-1", name: "Café Uno", category: "Restaurante", address: "Calle 1", phone: "+57 300 000 0000", whatsapp: "+573000000000", email: "", website: "", maps_url: "", average_rating: "4.5", review_count: "120" }];
const proposals = [{ leadId: "lead-1", channel: "whatsapp", to: "+573000000000", subject: "", body: "Hola Café Uno, propuesta." }];
const run = (linked: boolean) => ({ token: "", input: { mode: "web", url: "https://loruppa.com" }, product, competitors, campaigns, campaignId: "restaurantes", leads, proposals, linked });

const BANNER = /Probá Leadta \d+ días gratis/;

/** `signedIn`: sesión simulada en /api/auth/me (con demora opcional); el reclamo responde 200 con sesión y 401 sin ella. */
async function mockApi(page: Page, signedIn: boolean, options: { sessionDelay?: number; missing?: boolean } = {}) {
  const claims: string[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") {
      if (options.sessionDelay) await new Promise((resolve) => setTimeout(resolve, options.sessionDelay));
      return signedIn ? json(route, { user }) : json(route, { user: null }, 401);
    }
    if (pathname === "/api/explore") return options.missing ? json(route, { error: "not_found" }, 404) : json(route, run(signedIn));
    if (pathname === "/api/explore/claim") { claims.push(route.request().method()); return signedIn ? json(route, { ok: true }) : json(route, { error: "unauthorized" }, 401); }
    if (pathname.startsWith("/api/explore/")) return json(route, { error: "mocked" }, 404);
    return json(route, {});
  });
  return claims;
}

const continueButton = (page: Page) => page.locator("main").getByRole("button", { name: "Continuar", exact: true });

test("EXPLORAR 5 PASOS: con sesión el paso 5 no muestra la prueba y 'Continuar →' va a Mis propuestas", async ({ page }) => {
  await mockApi(page, true);
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  const button = continueButton(page);
  await expect(button).toBeVisible();
  // Flecha a la derecha del texto, sin candado.
  await expect(button.locator("svg.lucide-arrow-right")).toHaveCount(1);
  expect(await button.evaluate((element) => element.lastElementChild?.classList.contains("lucide-arrow-right"))).toBe(true);
  await expect(button.locator("svg.lucide-lock")).toHaveCount(0);
  await expect(page.getByText(BANNER)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Empezar gratis" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Crear cuenta Gratis" })).toHaveCount(0);
  await expect(page.getByText("Qué sigue", { exact: false })).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/\/propuestas$/);
  await expect(page.getByRole("dialog", { name: "Crea tu cuenta para enviar" })).toHaveCount(0);
});

test("EXPLORAR 5 PASOS: con sesión lenta el banner de prueba nunca aparece", async ({ page }) => {
  await mockApi(page, true, { sessionDelay: 2500 });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  // Mientras /api/auth/me no contestó, el banner no se muestra.
  await expect(page.getByText(BANNER)).toHaveCount(0);
  await expect(continueButton(page)).toBeVisible();
  await expect(page.getByText(BANNER)).toHaveCount(0);
});

test("EXPLORAR 5 PASOS: sin sesión el paso 5 muestra la prueba y 'Crear cuenta Gratis'", async ({ page }) => {
  await mockApi(page, false);
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  await expect(page.getByText(BANNER)).toBeVisible();
  await expect(page.getByRole("button", { name: "Empezar gratis" })).toBeVisible();
  const send = page.getByRole("button", { name: "Crear cuenta Gratis" });
  await expect(send).toBeVisible();
  await expect(send.locator("svg.lucide-lock")).toHaveCount(1);
  await expect(continueButton(page)).toHaveCount(0);
  await send.click();
  await expect(page.getByRole("heading", { name: "Crea tu cuenta para enviar" })).toBeVisible();
});

test("EXPLORAR 5 PASOS: con sesión en inglés el botón dice 'Continue'", async ({ page }) => {
  await mockApi(page, true);
  await page.goto("/en/explorar");
  const button = page.locator("main").getByRole("button", { name: "Continue", exact: true });
  await expect(button).toBeVisible();
  await expect(button.locator("svg.lucide-arrow-right")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Create free account" })).toHaveCount(0);
});

test("EXPLORAR 5 PASOS: con sesión el link 'Volver' lleva a /negocios", async ({ page }) => {
  await mockApi(page, true);
  await page.goto("/explorar");
  const back = page.locator("aside").getByRole("link", { name: "Volver", exact: true });
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", /\/negocios$/);
  await expect(back.locator("svg.lucide-arrow-left")).toHaveCount(1);
  await back.click();
  await expect(page).toHaveURL(/\/negocios/);
});

test("EXPLORAR 5 PASOS: sin sesión no hay link 'Volver'", async ({ page }) => {
  await mockApi(page, false);
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  await expect(page.getByText(BANNER)).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver", exact: true })).toHaveCount(0);
});

test("EXPLORAR 5 PASOS: sin exploración, con sesión el CTA lleva a /negocios?nuevo=1; sin sesión, al inicio", async ({ page, context }) => {
  await mockApi(page, true, { missing: true });
  await page.goto("/explorar");
  await expect(page.getByText("Creá un negocio en Mis negocios y armamos sus campañas, clientes y propuestas.")).toBeVisible();
  await expect(page.getByText(/en la página de inicio/)).toHaveCount(0);
  const cta = page.getByRole("link", { name: "Crear un negocio" });
  await expect(cta).toHaveAttribute("href", /\/negocios\?nuevo=1$/);

  const anon = await context.newPage();
  await mockApi(anon, false, { missing: true });
  await anon.goto("/explorar");
  await expect(anon.getByRole("heading", { name: "Todavía no empezaste una exploración" })).toBeVisible();
  await expect(anon.getByText("Cuéntanos qué vendes en la página de inicio y armamos tus campañas, clientes y propuestas.")).toBeVisible();
  await expect(anon.getByRole("link", { name: "Empezar desde el inicio" })).toHaveAttribute("href", "/");
});
