import { expect, test, type Page, type Route } from "@playwright/test";

// Crear negocio unificado en /explorar (ORQ-1-0216): sidebar, Mis negocios, redirects de /onboarding y "Volver" en /explorar.
// Todo /api/* se simula en el navegador: nada llega al server real (PocketBase de producción) ni a la IA.

const user = { id: "biz-e2e", email: "biz@example.com", name: "Biz", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = {
  id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z",
};
const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para negocios.", location: "Colombia", country: "Colombia" };
const run = { token: "", input: { mode: "web", url: "https://loruppa.com" }, product, competitors: null, campaigns: null, campaignId: "", leads: null, proposals: null, linked: true };

type Options = { signedIn?: boolean; businesses?: unknown[]; explore?: "run" | "missing" };

async function mockApi(page: Page, { signedIn = true, businesses = [business], explore = "run" }: Options = {}) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return signedIn ? json(route, { user }) : json(route, { user: null }, 401);
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses, activeId: (businesses[0] as { id?: string } | undefined)?.id ?? "" });
    if (pathname === "/api/sales-campaigns") return json(route, { campaigns: [] });
    if (pathname === "/api/proposals") return json(route, { proposals: [] });
    if (pathname === "/api/explore") return explore === "run" ? json(route, run) : json(route, { error: "not_found" }, 404);
    return json(route, { error: "mocked" }, 404);
  });
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });

test("CREAR NEGOCIO: el '+ Nuevo negocio' del selector lleva a /negocios?nuevo=1 con el input abierto", async ({ page }) => {
  await mockApi(page);
  await page.goto("/campanas");
  await nav(page).getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
  await page.getByRole("menu", { name: "Tus negocios" }).getByRole("menuitem", { name: "Nuevo negocio" }).click();
  await expect(page).toHaveURL(/\/negocios\?nuevo=1$/);
  const box = page.locator("#explore-business");
  await expect(box.getByRole("group", { name: "Tipo de entrada" })).toBeVisible();
  await expect(box.getByRole("textbox")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Nuevo negocio" })).toHaveAttribute("aria-expanded", "true");
});

test("CREAR NEGOCIO: el selector no muestra el chip 'Completar'", async ({ page }) => {
  await mockApi(page, { businesses: [{ ...business, onboardingStep: "customers" }] });
  await page.goto("/negocios");
  await nav(page).getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Tus negocios" });
  await expect(menu.getByRole("menuitem", { name: "Nuevo negocio" })).toHaveAttribute("href", "/negocios?nuevo=1");
  await expect(menu.getByRole("menuitem", { name: /Completar/ })).toHaveCount(0);
});

test("CREAR NEGOCIO: sin negocios, 'Crear negocio' del sidebar lleva a /negocios?nuevo=1", async ({ page }) => {
  await mockApi(page, { businesses: [] });
  await page.goto("/campanas");
  const create = nav(page).getByRole("link", { name: "Crear negocio" });
  await expect(create).toHaveAttribute("href", "/negocios?nuevo=1");
  await create.click();
  await expect(page).toHaveURL(/\/negocios\?nuevo=1$/);
  await expect(page.getByRole("main").getByRole("group", { name: "Tipo de entrada" })).toBeVisible();
});

test("CREAR NEGOCIO: en /negocios el botón 'Nuevo negocio' abre y cierra el input", async ({ page }) => {
  await mockApi(page);
  await page.goto("/negocios");
  await expect(page.getByRole("article", { name: "Loruppa" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Explorar un negocio" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link", { name: "Nuevo negocio" })).toHaveCount(0);
  const toggle = page.getByRole("main").getByRole("button", { name: "Nuevo negocio" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#explore-business")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#explore-business").getByRole("textbox")).toBeVisible();
  await toggle.click();
  await expect(page.locator("#explore-business")).toHaveCount(0);
});

test("CREAR NEGOCIO: /onboarding redirige a Mis negocios o a propuestas", async ({ page }) => {
  await mockApi(page);
  await page.goto("/onboarding?new=1");
  await expect(page).toHaveURL(/\/negocios\?nuevo=1$/);
  await page.goto("/onboarding?business=abc");
  await expect(page).toHaveURL(/\/propuestas\?business=abc$/);
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/negocios$/);
});

test("CREAR NEGOCIO: /explorar con sesión muestra 'Volver' a Mis negocios", async ({ page }) => {
  await mockApi(page);
  await page.goto("/explorar");
  await expect(page.getByRole("link", { name: "Volver" })).toHaveAttribute("href", /\/negocios$/);
});

test("CREAR NEGOCIO: /explorar sin sesión no muestra 'Volver'", async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.goto("/explorar");
  await expect(page.getByRole("link", { name: "Leadta", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver" })).toHaveCount(0);
});

test("CREAR NEGOCIO: /explorar sin exploración, con sesión, lleva a /negocios?nuevo=1", async ({ page }) => {
  await mockApi(page, { explore: "missing" });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { name: "Todavía no empezaste una exploración" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link")).toHaveAttribute("href", /\/negocios\?nuevo=1$/);
});
