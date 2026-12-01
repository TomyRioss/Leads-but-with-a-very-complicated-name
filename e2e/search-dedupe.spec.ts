import { expect, test, type Page } from "@playwright/test";

// "Buscar más leads" (/campanas): cuando el server omitió leads que el usuario ya tenía (skippedOwned), se avisa.
// Todo /api/* se simula en el navegador: ninguna búsqueda real, ningún crédito cobrado, nada llega a PocketBase.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const user = { id: "dd-e2e", email: "dd@example.com", name: "DD", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = {
  id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia",
  headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z",
};
const campaign = {
  id: "c1", businessId: "b1", name: "Cafeterías", icon: "store", fit: 90, pitch: "Pitch", pain: "Dolor", criteria: [], examples: [],
  keywords: ["cafeterías"], batchIds: [], leadCount: 0, proposalCount: 0, created: "2026-11-20T10:00:00.000Z",
};

async function mockApi(page: Page, search: { created: number; skippedOwned?: number }) {
  const searches: string[] = [];
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/subscriptions") return route.fulfill({ json: { subscription: null } });
    if (pathname === "/api/businesses") return route.fulfill({ json: { businesses: [business], activeId: "b1" } });
    if (pathname === "/api/sales-campaigns") return route.fulfill({ json: { campaigns: [campaign] } });
    if (pathname === "/api/sales-campaigns/c1/leads") return route.fulfill({ json: { leads: [] } });
    if (pathname === "/api/sales-campaigns/c1/search" && route.request().method() === "POST") {
      searches.push(pathname);
      return route.fulfill({ json: { batchId: "bx", credits: 100, ...search } });
    }
    if (pathname === "/api/proposals") return route.fulfill({ json: { proposals: [] } });
    return route.fulfill({ status: 404, json: { error: "mocked" } });
  });
  return searches;
}

test("BUSCAR MÁS LEADS: avisa los leads repetidos que se omitieron y no se cobraron", async ({ page }) => {
  const searches = await mockApi(page, { created: 39, skippedOwned: 11 });
  await page.goto("/campanas");
  await page.getByRole("button", { name: "Buscar más leads" }).click();
  const status = page.getByRole("status").filter({ hasText: "Agregamos 39 leads nuevos." });
  await expect(status).toBeVisible();
  await expect(status).toContainText("Se omitieron 11 leads que ya tenías de búsquedas anteriores (no se cobraron).");
  expect(searches).toHaveLength(1);
  if (process.env.DEDUPE_SHOTS) {
    const dir = process.env.DEDUPE_SHOTS;
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await status.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${dir}/dedupe-aviso-${width}.png` });
    }
  }
});

test("BUSCAR MÁS LEADS: sin repetidos no muestra el aviso", async ({ page }) => {
  await mockApi(page, { created: 5 });
  await page.goto("/campanas");
  await page.getByRole("button", { name: "Buscar más leads" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Agregamos 5 leads nuevos." })).toBeVisible();
  await expect(page.getByText(/ya tenías de búsquedas anteriores/)).toHaveCount(0);
});
