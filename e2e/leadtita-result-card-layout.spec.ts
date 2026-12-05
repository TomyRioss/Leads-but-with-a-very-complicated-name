import { expect, test, type Page } from "@playwright/test";

// Tarjeta de resultado de búsqueda: layout móvil (360px) sin overflow horizontal y descargas en fila propia.
// Sesión y API simuladas en el navegador: ningún request toca PocketBase ni cobra créditos.
const user = { id: "result-layout-e2e", email: "result-layout@example.com", name: "Layout", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const batchId = "batch1";
const ids = ["aaaaaaaaaaaaaa1", "aaaaaaaaaaaaaa2", "aaaaaaaaaaaaaa3", "aaaaaaaaaaaaaa4", "aaaaaaaaaaaaaa5"];
const apiLeads = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, category: "Cafetería de especialidad", address: "Calle 1", location: "Calle 1", phone: "+541143129229", email: "", website: "", saved: false }));
const preview = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, phone: "+541143129229", whatsapp: "", email: "", socialProfiles: "" }));
const messages = [
  { id: 1, role: "user", content: "Buscame 5 cafeterías sin web", at: 1 },
  { id: 2, role: "assistant", content: "Listo.", at: 2, actions: [{ type: "batch_result", kind: "search_businesses", batchId, count: 5, charged: 10, tags: ["Sin web"], preview }] },
];

async function openCard(page: Page, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ user, messages }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Layout", updatedAt: Date.now(), messages }] }));
  }, { user, messages });
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (route.request().method() !== "GET") return json({ ok: true });
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/account/profile") return json({ profile: { serviceOffering: "saas de reservas" } });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/leads") return json({ leads: apiLeads });
    if (pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "Layout", updatedAt: 1 }] });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await expect(card.getByRole("heading", { name: "5 leads entregados" })).toBeVisible();
  await expect(card.getByText("Foco: saas de reservas")).toBeVisible();
  return card;
}

test("TARJETA DE RESULTADO MÓVIL 360px: título en una línea, créditos alineados, descargas en fila propia", async ({ page }) => {
  const card = await openCard(page, 360);
  const shot = process.env.RESULT_SHOT;
  if (shot) { await card.evaluate((el) => el.scrollIntoView({ block: "start" })); await page.screenshot({ path: `${shot}-mobile.png` }); }
  const title = (await card.getByRole("heading", { name: "5 leads entregados" }).boundingBox())!;
  const lineHeight = await card.locator("h3").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(title.height).toBeLessThanOrEqual(lineHeight + 1);
  const credits = (await card.getByText("10 créditos cobrados").boundingBox())!;
  // Los créditos van justo debajo del título, alineados con su borde izquierdo y en una sola línea.
  expect(credits.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  expect(Math.abs(credits.x - title.x)).toBeLessThanOrEqual(1);
  expect(credits.height).toBeLessThanOrEqual(20);
  const xlsx = (await card.getByRole("button", { name: "Descargar Excel" }).boundingBox())!;
  const csv = (await card.getByRole("button", { name: "Descargar CSV" }).boundingBox())!;
  // Descargas en fila propia debajo de los créditos, mismo top, sin solaparse y con área táctil >= 44px.
  expect(xlsx.y).toBeGreaterThanOrEqual(credits.y + credits.height);
  expect(Math.abs(xlsx.y - csv.y)).toBeLessThanOrEqual(1);
  expect(xlsx.x + xlsx.width).toBeLessThanOrEqual(csv.x);
  expect(xlsx.height).toBeGreaterThanOrEqual(44);
  expect(csv.height).toBeGreaterThanOrEqual(44);
  // Etiquetas en una línea (sin "Descargar / Excel" partido).
  expect(xlsx.height).toBeLessThan(52);
  // La fila de descargas llena el ancho de la tarjeta.
  const cardBox = (await card.boundingBox())!;
  expect(csv.x + csv.width).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("TARJETA DE RESULTADO ESCRITORIO: descargas junto al título y sin overflow", async ({ page }) => {
  const card = await openCard(page, 1440);
  const shot = process.env.RESULT_SHOT;
  if (shot) await card.screenshot({ path: `${shot}-desktop.png` });
  const heading = (await card.getByRole("heading", { name: "5 leads entregados" }).boundingBox())!;
  const xlsx = (await card.getByRole("button", { name: "Descargar Excel" }).boundingBox())!;
  expect(Math.abs(xlsx.y - heading.y)).toBeLessThan(40);
  expect(xlsx.x).toBeGreaterThan(heading.x + heading.width);
  expect(xlsx.height).toBeGreaterThanOrEqual(28);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
