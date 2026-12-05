import { expect, test, type Page } from "@playwright/test";

// Diálogo "¿Qué servicio les quieres ofrecer?" del chat de Leadtita: compacto en móvil (bottom sheet), sin ocupar toda la altura.
// Sesión y API simuladas en el navegador: ningún request toca PocketBase ni cobra créditos.
const user = { id: "result-menu-e2e", email: "result-menu@example.com", name: "Menu", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const ADDRESS = "Avenida Siempre Viva 742";
const batchId = "batch1";
const ids = ["aaaaaaaaaaaaaa1", "aaaaaaaaaaaaaa2", "aaaaaaaaaaaaaa3"];
const apiLeads = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, category: "Cafetería de especialidad", address: ADDRESS, location: ADDRESS, phone: "+541143129229", email: "", website: "", saved: false }));
const preview = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, phone: "+541143129229", whatsapp: "", email: "", socialProfiles: "" }));
const messages = [
  { id: 1, role: "user", content: "Buscame cafeterías", at: 1 },
  { id: 2, role: "assistant", content: "Listo.", at: 2, actions: [{ type: "batch_result", kind: "search", batchId, count: 3, charged: 0, tags: [], preview }] },
];

async function mockApi(page: Page) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.addInitScript(({ user, messages }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Menu", updatedAt: Date.now(), messages }] }));
  }, { user, messages });
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "POST") {
      calls.push({ path: pathname, body: request.postDataJSON() ?? {} });
      if (pathname === "/api/lead-suite/leads/saved") return json({ savedIds: ids });
      if (pathname === "/api/lead-suite/leads/whatsapp") return json({ statuses: {}, verified: 0, none: 0, unknown: 3 });
      if (pathname === "/api/analysis") return json({ error: "blocked_in_e2e" }, 400);
      if (pathname.startsWith("/api/leadtita/conversations")) return json({ ok: true });
      return json({ error: "blocked_in_e2e" }, 403);
    }
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/leads") return json({ leads: apiLeads });
    if (pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "Menu", updatedAt: 1 }] });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
  return calls;
}


const SHOT = process.env.FOCUS_SHOT_PREFIX;

async function openFocusDialog(page: Page) {
  await mockApi(page);
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await card.getByRole("button", { name: "Acciones" }).click();
  await page.getByRole("menuitem", { name: "Analizar dolores del lote" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Qué servicio les quieres ofrecer?" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("móvil: el diálogo de servicio es un bottom sheet compacto y usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openFocusDialog(page);
  if (SHOT) await page.screenshot({ path: `${SHOT}-mobile.png` });
  const input = dialog.getByRole("textbox");
  const submit = dialog.getByRole("button", { name: "Analizar" });
  const cancel = dialog.getByRole("button", { name: "Cancelar" });
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeLessThan(844 * 0.6);
  expect(box!.width).toBeLessThanOrEqual(390);
  // Anclado abajo (bottom sheet) y sin desborde horizontal.
  expect(Math.abs(box!.y + box!.height - 844)).toBeLessThanOrEqual(1);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Título completo (sin recorte) y controles táctiles.
  expect(await dialog.getByRole("heading").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  for (const control of [input, submit, cancel]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Jerarquía: Analizar primario lime, Cancelar secundario con borde.
  expect(await submit.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(201, 233, 79)");
  expect(await cancel.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  // Teclado virtual: con --ls-kb (alto del teclado) la hoja sube y sigue dentro del viewport visible.
  await dialog.evaluate((el) => el.style.setProperty("--ls-kb", "300px"));
  const lifted = (await dialog.boundingBox())!;
  expect(Math.abs(lifted.y + lifted.height - (844 - 300))).toBeLessThanOrEqual(1);
  await dialog.evaluate((el) => el.style.removeProperty("--ls-kb"));
  // Enter envía con el servicio escrito.
  const request = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/analysis");
  await input.fill("saas de reservas");
  await input.press("Enter");
  expect((await request).postDataJSON()).toMatchObject({ batchId });
});

test("escritorio: el diálogo de servicio sigue centrado y compacto", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const dialog = await openFocusDialog(page);
  const box = (await dialog.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(440);
  expect(box.height).toBeLessThan(800 * 0.5);
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height / 2 - 400)).toBeLessThanOrEqual(1);
  if (SHOT) await page.screenshot({ path: `${SHOT}-desktop.png` });
});

test("escribir en el input no re-renderiza el chat: tiempo por tecla bajo", async ({ page, browserName }) => {
  void browserName;
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openFocusDialog(page);
  const input = dialog.getByRole("textbox");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  // Teclas reales (eventos discretos de React): mide el tiempo total de 60 pulsaciones.
  const text = "saas de reservas para restaurantes y bares ".repeat(2).slice(0, 60);
  const start = Date.now();
  await input.pressSequentially(text, { delay: 0 });
  const perKey = (Date.now() - start) / text.length;
  console.log(`MS_POR_TECLA=${perKey.toFixed(1)}`);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await expect(input).toHaveValue(text.slice(0, 60));
  expect(perKey).toBeLessThan(60);
});
