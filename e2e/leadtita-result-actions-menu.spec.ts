import { expect, test, type Page } from "@playwright/test";

// Resultado de búsqueda en el chat de Leadtita: sin dirección y acciones del lote agrupadas en el menú "Acciones".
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

const ITEMS = ["Guardar todos (3)", "Analizar dolores del lote", "Enriquecer lote", "Verificar números"];

test("resultado del chat: sin dirección y con menú Acciones con los 4 ítems", async ({ page }) => {
  await mockApi(page);
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await expect(card.locator(".ls-chat__result-name small").first()).toHaveText("Cafetería de especialidad");
  await expect(card).not.toContainText(ADDRESS);
  const actions = card.locator(".ls-chat__result-actions");
  await expect(actions.getByRole("button", { name: "Ver más" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Guardar todos (3)" })).toHaveCount(0);
  const trigger = actions.getByRole("button", { name: "Acciones" });
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Acciones" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(ITEMS);
  await expect(actions.getByRole("button", { name: "Ver más" })).toBeVisible();
  // Esc cierra y devuelve el foco al disparador.
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  // Clic afuera cierra.
  await trigger.click();
  await expect(menu).toBeVisible();
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await expect(menu).toBeHidden();
  // Teclado: ArrowDown abre con el primer ítem enfocado.
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
});

test("cada ítem del menú Acciones dispara la misma acción que antes", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/leadtita");
  const actions = page.locator(".ls-chat__result .ls-chat__result-actions").first();
  const menu = page.getByRole("menu", { name: "Acciones" });
  const open = async () => { await actions.getByRole("button", { name: "Acciones" }).click(); await expect(menu).toBeVisible(); };

  await open();
  await menu.getByRole("menuitem", { name: "Verificar números" }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/lead-suite/leads/whatsapp" && call.body.action === "check" && call.body.batchId === batchId)).toBe(true);
  await expect(menu).toBeHidden();

  await open();
  await menu.getByRole("menuitem", { name: "Enriquecer lote" }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/analysis" && call.body.action === "enrichment" && call.body.batchId === batchId)).toBe(true);

  await open();
  await menu.getByRole("menuitem", { name: "Analizar dolores del lote" }).click();
  const dialog = page.locator("dialog.ls-chat__focus-dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator("#ls-chat-focus-input").fill("Diseño de páginas web");
  await dialog.locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect.poll(() => calls.some((call) => call.path === "/api/analysis" && typeof call.body.action === "string" && call.body.action.startsWith("pain") && call.body.batchId === batchId)).toBe(true);

  await open();
  await menu.getByRole("menuitem", { name: "Guardar todos (3)" }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/lead-suite/leads/saved" && call.body.batchId === batchId && call.body.saved === true)).toBe(true);
});

test("móvil 390px: el menú Acciones no desborda", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto("/leadtita");
  const actions = page.locator(".ls-chat__result .ls-chat__result-actions").first();
  await actions.getByRole("button", { name: "Acciones" }).click();
  const menu = page.getByRole("menu", { name: "Acciones" });
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});
