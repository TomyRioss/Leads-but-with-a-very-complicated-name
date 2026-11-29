import { expect, test, type Page } from "@playwright/test";

// /explorar al final del flujo (paso 4 elegir campaña, paso 5 enviar propuestas) con la API simulada en el navegador:
// ningún test toca /api/explore* ni /api/auth* reales (el server de e2e habla con PocketBase de producción),
// salvo el último, que solo prueba el bloqueo sin sesión.

type Call = { method: string; path: string; body: unknown };
type Mock = {
  run: Record<string, unknown>;
  leads?: unknown; // línea NDJSON que contesta POST /api/explore/leads
  claimStatus?: number;
  claimDelay?: number;
};

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para negocios.", location: "Colombia", country: "Colombia" };
const competitors = { headline: "Páginas para negocios", valueProps: ["a", "b", "c"], buyerSearches: ["x", "y", "z"], competitors: [{ name: "Wix", domain: "wix.com" }] };
const campaign = (id: string, name: string, fit: number) => ({
  id, name, icon: "store", fit, pitch: `Pitch **${name}**`, pain: "Dolor", criteria: ["c1", "c2", "c3"], examples: ["e1"], keywords: [name.toLowerCase()],
});
const campaigns = [campaign("restaurantes", "Restaurantes", 90), campaign("gimnasios", "Gimnasios", 60)];
const lead = (id: string, name: string) => ({
  id, name, category: "Restaurante", address: "Calle 1", phone: "+57 300 000 0000", whatsapp: "+573000000000", email: "", website: "", maps_url: "", average_rating: "4.5", review_count: "120",
});
const leads = [lead("lead-1", "Café Uno"), lead("lead-2", "Bar Dos")];
const proposals = [
  { leadId: "lead-1", channel: "whatsapp", to: "+573000000000", subject: "", body: "Hola Café Uno, propuesta original." },
  { leadId: "lead-2", channel: "gmail", to: "bar@dos.com", subject: "Propuesta", body: "Hola Bar Dos, propuesta original." },
];
const base = { token: "", input: { mode: "web", url: "https://loruppa.com" }, product, competitors, campaigns };
const atCampaigns = { ...base, campaignId: "", leads: null, proposals: null, linked: false };
const complete = (linked: boolean) => ({ ...base, campaignId: "restaurantes", leads, proposals, linked });

async function mockApi(page: Page, mock: Mock) {
  await page.addInitScript((config: Mock) => {
    const calls: Call[] = [];
    (window as unknown as { __calls: Call[] }).__calls = calls;
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, location.origin).pathname;
      if (!path.startsWith("/api/explore") && !path.startsWith("/api/auth")) return original(input, init);
      const method = (init?.method ?? "GET").toUpperCase();
      const raw = typeof init?.body === "string" ? init.body : "";
      calls.push({ method, path, body: raw ? JSON.parse(raw) : null });
      if (path === "/api/explore" && method === "GET") return json(config.run);
      if (path === "/api/explore" && method === "PATCH") return json({ ok: true });
      if (path === "/api/explore/leads") return new Response(`${JSON.stringify(config.leads ?? { error: "step_failed" })}\n`);
      if (path === "/api/explore/claim") {
        if (config.claimDelay) await new Promise((resolve) => setTimeout(resolve, config.claimDelay));
        return json({}, config.claimStatus ?? 401);
      }
      // Cualquier otra ruta de explore/auth: nunca al server real.
      return json({ error: "mocked" }, 401);
    };
  }, mock);
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);
const callsTo = async (page: Page, path: string, method = "POST") => (await calls(page)).filter((call) => call.path === path && call.method === method);
const card = (page: Page, name: string) => page.locator("main button[aria-pressed]").filter({ hasText: name });

test("EXPLORAR 5 PASOS: el paso 4 espera elegir campaña", async ({ page }) => {
  await mockApi(page, { run: atCampaigns, leads: { error: "no_leads" } });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Campañas recomendadas");
  const search = page.getByRole("button", { name: "Buscar clientes para Restaurantes" });
  await expect(search).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await callsTo(page, "/api/explore/leads")).toHaveLength(0);

  await card(page, "Gimnasios").click();
  await expect(card(page, "Gimnasios")).toHaveAttribute("aria-pressed", "true");
  const searchOther = page.getByRole("button", { name: "Buscar clientes para Gimnasios" });
  await expect(searchOther).toBeVisible();
  await searchOther.click();
  await expect.poll(async () => (await callsTo(page, "/api/explore/leads")).length).toBe(1);
  const [request] = await callsTo(page, "/api/explore/leads");
  expect(request.body).toMatchObject({ campaignId: "gimnasios" });
});

test("EXPLORAR 5 PASOS: sin clientes vuelve a elegir campaña", async ({ page }) => {
  await mockApi(page, { run: atCampaigns, leads: { error: "no_leads" } });
  await page.goto("/explorar");
  await page.getByRole("button", { name: "Buscar clientes para Restaurantes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No encontramos negocios con WhatsApp o email" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buscar clientes para Restaurantes" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Campañas recomendadas");
});

test("ENVIAR PROPUESTA: guarda ediciones y pide cuenta sin sesión", async ({ page }) => {
  await mockApi(page, { run: complete(false), claimStatus: 401 });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  const body = page.getByLabel("Mensaje");
  await expect(body).toHaveValue(proposals[0].body);
  const edited = "Hola Café Uno, texto editado en la prueba.";
  await body.fill(edited);
  await page.getByRole("button", { name: "Crear cuenta Gratis" }).click();

  await expect(page.getByRole("heading", { name: "Crea tu cuenta para enviar" })).toBeVisible();
  const [claimCall] = await callsTo(page, "/api/explore/claim");
  expect(claimCall.body).toEqual({ edits: { "lead-1": edited } });
  const patches = await callsTo(page, "/api/explore", "PATCH");
  expect(patches).toHaveLength(1);
  expect(patches[0].body).toEqual({ edits: { "lead-1": edited } });
});

test("ENVIAR PROPUESTA: error visible si falla", async ({ page }) => {
  await mockApi(page, { run: complete(false), claimStatus: 503 });
  await page.goto("/explorar");
  const send = page.getByRole("button", { name: "Crear cuenta Gratis" });
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: "No pudimos pasar las propuestas a tu cuenta. Probá de nuevo." })).toBeVisible();
  await expect(send).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Crea tu cuenta para enviar" })).toBeHidden();
});

test("ENVIAR PROPUESTA: con sesión muestra progreso y va a propuestas", async ({ page }) => {
  await mockApi(page, { run: complete(false), claimStatus: 200, claimDelay: 1500 });
  await page.goto("/explorar");
  await page.getByRole("button", { name: "Crear cuenta Gratis" }).click();
  // Mientras el reclamo está en curso los dos botones de enviar muestran el progreso y quedan deshabilitados.
  const pending = page.getByRole("button", { name: "Preparando tus propuestas…" });
  await expect(pending).toHaveCount(2);
  for (const button of await pending.all()) await expect(button).toBeDisabled();
  await page.waitForURL(/\/(propuestas|login)/);
});

test("PASAR LEADS DE EXPLORAR A LA CUENTA: corrida ligada se reclama al terminar", async ({ page }) => {
  await mockApi(page, { run: complete(true), claimStatus: 200 });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Propuestas listas para enviar");
  await expect.poll(async () => (await callsTo(page, "/api/explore/claim")).length).toBe(1);
  const [claimCall] = await callsTo(page, "/api/explore/claim");
  expect(claimCall.body).toEqual({ edits: {} });
  // Ligada: no navega sola ni pide cuenta.
  await expect(page).toHaveURL(/\/explorar/);
});

test("PASAR LEADS DE EXPLORAR A LA CUENTA: sin sesión el server bloquea reclamo y ediciones", async ({ request }) => {
  const claim = await request.post("/api/explore/claim", { data: { edits: {} } });
  expect(claim.status()).toBe(401);
  const patch = await request.patch("/api/explore", { data: { edits: { a: "b" } } });
  expect(patch.status()).toBe(404);
});
