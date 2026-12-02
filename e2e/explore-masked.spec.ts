import { expect, test, type Page } from "@playwright/test";
import { maskRun, visitorMessage, type StepMessage } from "../lib/explore/mask";

// /explorar sin sesión: el servidor manda negocios y propuestas con el nombre y los datos de contacto enmascarados.
// El server de e2e habla con PocketBase de producción y el paso 4 gasta Apify: no se crea ninguna corrida real. La respuesta
// de GET /api/explore se simula en la red del navegador con la MISMA función que usa la ruta (lib/explore/mask.ts) y se
// verifica la vista; los pedidos reales sin cookie se prueban al final (404, sin datos).

const SECRETS = ["Café Armenia", "CAFÉ ARMENIA", "cafearmenia", "hola@cafearmenia.com", "4444-5578", "5491144445578", "San Martín 1234", "google.com/maps"];
// Regla: el 50% final de los caracteres de nombre y contacto va en asteriscos (lib/explore/mask.ts).
const MASKED_NAME = "Café A******";
const MASKED_WHATSAPP = "5491144******";
const MASKED_EMAIL = "hola@cafea**********";

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para negocios.", location: "Argentina", country: "Argentina" };
const competitors = { headline: "Páginas para negocios", valueProps: ["a", "b", "c"], buyerSearches: ["x", "y", "z"], competitors: [{ name: "Wix", domain: "wix.com" }] };
const campaign = { id: "cafeterias", name: "Cafeterías", icon: "store", fit: 90, pitch: "Pitch **Cafeterías**", pain: "Dolor", criteria: ["c1", "c2", "c3"], examples: ["e1"], keywords: ["cafeterias"] };
const lead = {
  id: "lead-1", name: "Café Armenia", category: "Cafetería", description: "Café Armenia sirve desayunos; escribinos a hola@cafearmenia.com.", address: "Av. San Martín 1234, Mendoza",
  country_code: "AR", city: "Mendoza", district: "Centro", phone: "+54 11 4444-5578", whatsapp: "5491144445578", email: "hola@cafearmenia.com",
  website: "https://www.cafearmenia.com/", maps_url: "https://www.google.com/maps/place/Caf%C3%A9+Armenia", average_rating: "4.5", review_count: "1900",
};
const proposals = [
  { leadId: "lead-1", channel: "whatsapp", to: "5491144445578", subject: "", body: "Hola Café Armenia, somos el equipo de Loruppa. Escribinos a https://loruppa.com" },
];
const raw = { token: "", input: { mode: "web", url: "https://loruppa.com" }, product, competitors, campaigns: [campaign], campaignId: "cafeterias", leads: [lead], proposals, linked: false };
// Tipos del contrato sin importar types.ts: la función solo lee leads y propuestas.
const visitorRun = maskRun(raw as unknown as Parameters<typeof maskRun>[0]);
const user = { id: "u1", email: "ana@example.com", credits: 0, name: "Ana" };

/** Todo /api/explore* y /api/auth/* queda en la red simulada: nada llega al server real. Devuelve lo que recibió el navegador. */
async function mockApi(page: Page, options: { signedIn: boolean; runs: unknown[]; steps?: Record<string, string> }) {
  const seen: string[] = [];
  let reads = 0;
  await page.route(/\/api\/(explore|auth)(\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me") return route.fulfill(options.signedIn ? { json: { user } } : { status: 401, json: { user: null } });
    if (url.pathname === "/api/explore" && route.request().method() === "GET") {
      const body = JSON.stringify(options.runs[Math.min(reads++, options.runs.length - 1)]);
      seen.push(body);
      return route.fulfill({ status: 200, contentType: "application/json", body });
    }
    const step = url.pathname.replace("/api/explore/", "");
    if (route.request().method() === "POST" && options.steps?.[step] !== undefined) {
      seen.push(options.steps[step]);
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: options.steps[step] });
    }
    return route.fulfill({ status: 401, json: { error: "mocked" } });
  });
  return seen;
}

const expectNoSecrets = (text: string) => {
  for (const secret of SECRETS) expect(text, `se filtró "${secret}"`).not.toContain(secret);
};

test("EXPLORAR SIN SESIÓN OCULTA DATOS: la respuesta enmascarada no trae datos reales", () => {
  expectNoSecrets(JSON.stringify(visitorRun));
  expect(visitorRun.masked).toBe(true);
  expect(visitorRun.leads?.[0].name).toBe(MASKED_NAME);
  expect(visitorRun.leads?.[0].phone).toBe("+54 11 44**-****");
  expect(visitorRun.leads?.[0].whatsapp).toBe(MASKED_WHATSAPP);
  expect(visitorRun.leads?.[0].email).toBe(MASKED_EMAIL);
  expect(visitorRun.leads?.[0].website).toBe("ca****.com");
  expect(visitorRun.leads?.[0].maps_url).toBe("");
  expect(visitorRun.proposals?.[0].body).toContain("https://loruppa.com");
});

test("EXPLORAR SIN SESIÓN OCULTA DATOS: tabla de clientes enmascarada y las acciones piden crear cuenta", async ({ page }) => {
  const seen = await mockApi(page, { signedIn: false, runs: [visitorRun] });
  const faviconRequests: string[] = [];
  page.on("request", (request) => { if (request.url().includes("gstatic.com")) faviconRequests.push(request.url()); });
  await page.goto("/explorar");
  await page.getByRole("button", { name: /Buscar clientes potenciales/ }).click();

  const table = page.getByRole("table");
  await expect(table.getByRole("button", { name: MASKED_NAME, exact: true })).toBeVisible();
  await expect(page.getByText("Los nombres y datos de contacto están ocultos")).toBeVisible();
  await expect(table).toContainText(MASKED_WHATSAPP);
  await expect(table).toContainText(MASKED_EMAIL);
  await expect(table).toContainText("ca****.com");

  // Ningún dato real en la respuesta, en el HTML ni en los links.
  seen.forEach(expectNoSecrets);
  expectNoSecrets(await page.content());
  expectNoSecrets(await page.locator("body").innerText());
  await expect(page.locator('a[href^="mailto:"], a[href*="google.com/maps"], a[href*="cafearmenia"]')).toHaveCount(0);
  expect(faviconRequests.filter((url) => /armenia|ca%2A/i.test(url))).toEqual([]);

  // El nombre, la web y el email piden crear la cuenta; no navegan ni abren nada.
  const dialog = page.getByRole("dialog");
  for (const trigger of [table.getByRole("button", { name: MASKED_NAME, exact: true }), table.getByRole("button", { name: "ca****.com" }), table.getByRole("button", { name: MASKED_EMAIL })]) {
    await trigger.click();
    await expect(dialog.getByRole("heading", { name: "Crea tu cuenta para ver los datos" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  expect(new URL(page.url()).pathname).toBe("/explorar");
  await page.getByRole("button", { name: "Crear cuenta Gratis" }).first().click();
  await expect(dialog).toBeVisible();
});

test("EXPLORAR SIN SESIÓN OCULTA DATOS: 50% final de nombre y contacto en asteriscos, también tras recargar", async ({ page }) => {
  const seen = await mockApi(page, { signedIn: false, runs: [visitorRun] });
  const bodies: string[] = [];
  page.on("response", async (response) => { if (response.url().includes("/api/")) bodies.push(await response.text().catch(() => "")); });
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    else await page.goto("/explorar");
    await page.getByRole("button", { name: /Buscar clientes potenciales/ }).click();
    const table = page.getByRole("table");
    await expect(table.getByRole("button", { name: MASKED_NAME, exact: true })).toBeVisible();
    const text = await table.innerText();
    for (const secret of ["Café Armenia", "5491144445578", "hola@cafearmenia.com"]) expect(text).not.toContain(secret);
    // Mitad inicial visible, mitad final con asteriscos.
    expect(MASKED_NAME.replace(/\*/g, "")).toBe("Café A");
    expect(MASKED_NAME.length - MASKED_NAME.replace(/\*/g, "").length).toBe(MASKED_NAME.length / 2);
    await expect(table).toContainText(MASKED_WHATSAPP);
    await expect(table).toContainText(MASKED_EMAIL);
  }
  seen.forEach(expectNoSecrets);
  bodies.forEach(expectNoSecrets);
  expectNoSecrets(await page.content());
});

test("EXPLORAR SIN SESIÓN OCULTA DATOS: propuestas con destinatario y nombre enmascarados", async ({ page }) => {
  const seen = await mockApi(page, { signedIn: false, runs: [visitorRun] });
  await page.goto("/explorar");
  await expect(page.getByRole("heading", { name: MASKED_NAME })).toBeVisible();
  await expect(page.getByRole("list", { name: "Lista de propuestas" })).toContainText(MASKED_WHATSAPP);
  const body = page.getByRole("textbox", { name: "Mensaje" });
  await expect(body).toHaveValue(/Hola Café A\*{6}, somos el equipo de Loruppa\. Escribinos a https:\/\/loruppa\.com/);
  expectNoSecrets(await body.inputValue());
  seen.forEach(expectNoSecrets);
  expectNoSecrets(await page.content());
});

test("EXPLORAR SIN SESIÓN OCULTA DATOS: el stream NDJSON del paso propuestas no trae datos reales", async ({ page }) => {
  // Lo que el modelo emitiría en crudo: deltas de texto con nombre y cuerpo, un reset, la propuesta lista y el resultado.
  const text = JSON.stringify({ subject: "", body: proposals[0].body });
  const rawMessages = [{ t: text.slice(0, 30) }, { t: text.slice(30) }, { reset: true as const }, { item: proposals[0] as StepMessage["item"] }, { data: proposals }] satisfies StepMessage[];
  const ndjson = rawMessages.flatMap((message) => {
    const out = visitorMessage("proposals", message, [lead] as Parameters<typeof visitorMessage>[2]);
    return out ? [`${JSON.stringify(out)}
`] : [];
  }).join("");
  expectNoSecrets(ndjson);
  expect(ndjson).not.toContain('"t"');
  expect(ndjson).not.toContain('"reset"');
  expect(ndjson).toContain(MASKED_NAME);

  const hidden = { ...visitorRun, proposals: null };
  const seen = await mockApi(page, { signedIn: false, runs: [hidden], steps: { proposals: ndjson } });
  await page.goto("/explorar");
  // En desarrollo (avance manual) el paso espera "Continuar"; en producción arranca solo.
  const next = page.getByRole("button", { name: "Continuar", exact: true });
  await next.click({ timeout: 5000 }).catch(() => {});
  await expect(page.getByRole("heading", { name: MASKED_NAME })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Mensaje" })).toHaveValue(/Hola Café A\*{6}/);
  seen.forEach(expectNoSecrets);
  expectNoSecrets(await page.content());
});

test("EXPLORAR CON SESIÓN: negocios completos, sin cambios", async ({ page }) => {
  await mockApi(page, { signedIn: true, runs: [raw] });
  await page.goto("/explorar");
  await page.getByRole("button", { name: /Buscar clientes potenciales/ }).click();
  const table = page.getByRole("table");
  await expect(table.getByRole("link", { name: "Café Armenia" })).toHaveAttribute("href", /google\.com\/maps/);
  await expect(table.getByRole("link", { name: /hola@cafearmenia\.com/ })).toHaveAttribute("href", "mailto:hola@cafearmenia.com");
  await expect(table).toContainText("5491144445578");
  await expect(page.getByText("Los nombres y datos de contacto están ocultos")).toHaveCount(0);
  await expect(table.getByRole("button")).toHaveCount(0);
});

test("EXPLORAR CON SESIÓN: si la corrida llegó enmascarada se vuelve a pedir completa", async ({ page }) => {
  await mockApi(page, { signedIn: true, runs: [visitorRun, raw] });
  await page.goto("/explorar");
  await page.getByRole("button", { name: /Buscar clientes potenciales/ }).click();
  await expect(page.getByRole("table").getByRole("link", { name: "Café Armenia" })).toBeVisible();
  await expect(page.getByText("Los nombres y datos de contacto están ocultos")).toHaveCount(0);
});

test("EXPLORAR SIN COOKIE: la API no devuelve negocios ni propuestas", async ({ request }) => {
  const run = await request.get("/api/explore");
  expect(run.status()).toBe(404);
  expect(await run.text()).not.toContain("leads");
  for (const step of ["leads", "proposals"]) {
    const response = await request.post(`/api/explore/${step}`, { data: { campaignId: "cafeterias" } });
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toMatch(/"name"|"phone"|"email"|"to"/);
  }
});
