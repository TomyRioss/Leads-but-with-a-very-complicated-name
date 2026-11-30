import { expect, test, type Page, type Route } from "@playwright/test";

// /onboarding?new=1: botón "Volver" a la pantalla de origen (o /leadtita si no hay historial de la app).
// Todo /api/* se simula en el navegador: ningún test crea negocios ni toca PocketBase de producción.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const user = { id: "back-e2e", email: "back@example.com", name: "Back", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = {
  id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital.", location: "Colombia", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z",
  markets: [{ country: "Colombia", region: "" }], businessTypes: ["Cafés"], channels: ["whatsapp"], onboardingStep: "done",
};

async function mockApi(page: Page) {
  const posts: unknown[] = [];
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* storage bloqueado */ } }, user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route: Route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses" && method === "GET") return json({ businesses: [business], activeId: "b1" });
    if (pathname === "/api/onboarding/pending") return json({ businessId: "" });
    if (pathname === "/api/onboarding" && method === "POST") {
      posts.push(request.postDataJSON());
      return json({ business: { ...business, id: "biznew0000000001", name: "Nuevo", onboardingStep: "company" } });
    }
    if (pathname === "/api/sales-campaigns") return json({ campaigns: [] });
    if (pathname === "/api/proposals") return json({ proposals: [], items: [], totalItems: 0, nextCursor: null });
    return json({ error: "not_found" }, 404);
  });
  return posts;
}

const backButton = (page: Page) => page.getByRole("button", { name: "Volver", exact: true });

test("CREAR NEGOCIO: desde una página de la app, Volver regresa a esa página", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite");
  await page.goto("/onboarding?new=1");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await backButton(page).click();
  await expect(page).toHaveURL(/\/lead-suite$/);
});

test("CREAR NEGOCIO: navegación interna (link Nuevo negocio de /negocios) y Volver con teclado", async ({ page }) => {
  await mockApi(page);
  await page.goto("/negocios");
  await page.locator("main").locator('a[href$="/onboarding?new=1"]').first().click();
  await expect(page).toHaveURL(/\/onboarding\?new=1$/);
  await backButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/negocios$/);
});

test("CREAR NEGOCIO: entrando directo, Volver lleva a /leadtita", async ({ page }) => {
  await mockApi(page);
  await page.goto("/onboarding?new=1");
  await backButton(page).click();
  await expect(page).toHaveURL(/\/leadtita$/);
});

test("CREAR NEGOCIO: Volver sigue tras crear el negocio (URL ?business=)", async ({ page }) => {
  const posts = await mockApi(page);
  await page.goto("/lead-suite");
  await page.goto("/onboarding?new=1");
  await page.getByRole("textbox", { name: "Tu sitio web" }).fill("loruppa.com");
  await page.getByRole("button", { name: "Analizar mi negocio" }).click();
  await expect(page).toHaveURL(/\/onboarding\?business=biznew0000000001$/);
  expect(posts).toHaveLength(1);
  await backButton(page).click();
  await expect(page).toHaveURL(/\/lead-suite$/);
});

test("ONBOARDING sin ?new=1 (primer negocio / desde /explorar): sin botón Volver", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite");
  await page.goto("/onboarding");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(backButton(page)).toHaveCount(0);
});
