import { expect, test, type Page } from "@playwright/test";

// REGENERAR PASO en /explorar: los 5 pasos muestran el botón "Regenerar" (solo desarrollo) y cada uno pide
// POST /api/explore/{paso} con regenerate:true. Todo /api/* se simula en el navegador: ningún request llega a
// PocketBase (producción), a la IA ni a Apify.

const STEPS = [
  { step: "research", nav: /Investigar tu empresa/, title: "Tu producto" },
  { step: "competitors", nav: /Explorar competidores/, title: "Tu producto y tus competidores" },
  { step: "campaigns", nav: /Definir campañas/, title: "Campañas" },
  { step: "leads", nav: /Buscar clientes potenciales/, title: "Clientes" },
  { step: "proposals", nav: /Armar propuestas/, title: "Propuestas" },
] as const;

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia" };
const competitors = { headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos"], buyerSearches: ["catálogo online"], competitors: [{ name: "Tiendanube", domain: "tiendanube.com", scope: "local" }] };
const campaign = { id: "c1", name: "Cafeterías", icon: "utensils", fit: 92, pitch: "Menú **digital**", pain: "Cartas viejas", criteria: ["Tiene Instagram"], examples: ["Cafés"], keywords: ["cafetería"] };
const lead = {
  id: "lead-1", name: "Café Armenia", category: "Cafetería", description: "Sirve desayunos.", address: "Av. San Martín 1234, Mendoza",
  country_code: "AR", city: "Mendoza", district: "Centro", phone: "+54 11 4444-5578", whatsapp: "5491144445578", email: "hola@cafearmenia.com",
  website: "https://www.cafearmenia.com/", maps_url: "", average_rating: "4.5", review_count: "1900",
};
const proposal = { leadId: "lead-1", channel: "whatsapp", to: "5491144445578", subject: "", body: "Hola Café Armenia, somos el equipo de Loruppa." };
const run = {
  token: "", input: { mode: "web", url: "https://loruppa.com" }, campaignId: "c1",
  product, competitors, campaigns: [campaign], leads: [lead], proposals: [proposal],
};
const OUTPUT: Record<string, unknown> = { research: product, competitors, campaigns: [campaign], leads: [lead], proposals: [proposal] };

/** GET /api/explore devuelve la corrida completa; un POST con regenerate:true responde el paso por NDJSON; el resto queda colgado. */
async function mockExplore(page: Page) {
  const posts: { step: string; body: Record<string, unknown> }[] = [];
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/explore") return route.fulfill({ json: run });
    if (pathname === "/api/explore/claim") return route.fulfill({ status: 401, json: { error: "unauthorized" } });
    if (pathname.startsWith("/api/explore/") && request.method() === "POST") {
      const step = pathname.replace("/api/explore/", "");
      const body = request.postDataJSON() as Record<string, unknown>;
      posts.push({ step, body });
      if (body.regenerate !== true) return new Promise<void>(() => {});
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ data: OUTPUT[step] })}\n` });
    }
    if (pathname === "/api/auth/me") return route.fulfill({ status: 401, json: { user: null } });
    return route.fulfill({ json: {} });
  });
  return posts;
}

for (const { step, nav } of STEPS) {
  test(`REGENERAR PASO: /explorar paso "${step}" muestra Regenerar y pide ${step} con regenerate:true`, async ({ page }) => {
    const posts = await mockExplore(page);
    await page.goto("/explorar");
    await page.getByRole("navigation").getByRole("button", { name: nav }).click();
    const regenerate = page.getByRole("button", { name: "Regenerar", exact: true });
    await expect(regenerate).toBeVisible();
    await regenerate.click();
    await expect.poll(() => posts.filter((post) => post.step === step && post.body.regenerate === true).length).toBe(1);
    // Una sola petición regenerada, solo del paso a la vista.
    expect(posts.filter((post) => post.body.regenerate === true).map((post) => post.step)).toEqual([step]);
  });
}
