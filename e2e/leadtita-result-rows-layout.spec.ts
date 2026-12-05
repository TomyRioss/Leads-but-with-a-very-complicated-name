import { expect, test, type Locator, type Page } from "@playwright/test";

// Filas de leads del resultado de búsqueda (modal "Ver más" y tarjeta): acciones agrupadas y alineadas en escritorio,
// tarjeta apilada con barra de acciones táctil en móvil. Sesión y API simuladas: nada toca PocketBase ni cobra créditos.
const user = { id: "result-rows-e2e", email: "result-rows@example.com", name: "Rows", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const batchId = "batch1";
const ids = ["aaaaaaaaaaaaaa1", "aaaaaaaaaaaaaa2", "aaaaaaaaaaaaaa3", "aaaaaaaaaaaaaa4"];
const base = { category: "", address: "", location: "", phone: "", whatsapp: "", email: "", website: "", social_profiles: "" };
const apiLeads = [
  { ...base, id: ids[0], name: "Distribuidora ARGENTINA", category: "Distribuidora de alimentos", phone: "+541130553064" },
  { ...base, id: ids[1], name: "Panificadora y Confitería Los Hermanos Rodríguez e Hijos Sociedad Anónima Sucursal Centro", category: "Panadería", phone: "+541143129229", email: "administracion.comercial@panificadoraloshermanos.com.ar", website: "https://panificadoraloshermanos.com.ar", enrichment: "ok", pain_points: "Sin web;Pocas fotos", saved_at: "2026-12-01T10:00:00Z" },
  { ...base, id: ids[2], name: "Kiosco 24", category: "Kiosco", enrichment: "ok" },
  { ...base, id: ids[3], name: "Ferretería Norte", category: "Ferretería", phone: "+541155550000", whatsapp_status: "verified" },
];
const preview = apiLeads.map(({ id, name, phone, whatsapp, email, social_profiles }) => ({ id, name, phone, whatsapp, email, socialProfiles: social_profiles }));
const messages = [
  { id: 1, role: "user", content: "Buscame distribuidoras", at: 1 },
  { id: 2, role: "assistant", content: "Listo.", at: 2, actions: [{ type: "batch_result", kind: "search_businesses", batchId, count: 4, charged: 8, tags: [], preview }] },
];

async function mockApi(page: Page, options: { leadsFail?: boolean } = {}) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.addInitScript(({ user, messages }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Rows", updatedAt: Date.now(), messages }] }));
  }, { user, messages });
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "POST") {
      calls.push({ path: pathname, body: request.postDataJSON() ?? {} });
      if (pathname === "/api/lead-suite/leads/saved") return json({ savedIds: [ids[0]] });
      if (pathname === "/api/analysis") return json({ leads: apiLeads.map((lead) => (lead.id === ids[0] ? { ...lead, enrichment: "ok" } : lead)), analyzedCount: 1 });
      if (pathname.startsWith("/api/leadtita/conversations")) return json({ ok: true });
      return json({ error: "blocked_in_e2e" }, 403);
    }
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/account/profile") return json({ profile: { serviceOffering: "saas de reservas" } });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/leads") return options.leadsFail ? json({ error: "x" }, 500) : json({ leads: apiLeads });
    if (pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "Rows", updatedAt: 1 }] });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
  return calls;
}

async function openModal(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await expect(card.getByRole("heading", { name: "4 leads entregados" })).toBeVisible();
  await card.getByRole("button", { name: "Ver más" }).click();
  const dialog = page.locator("dialog.ls-chat__batch-dialog[open]").first();
  await expect(dialog.getByText("Distribuidora ARGENTINA")).toBeVisible();
  await expect(dialog.locator(".ls-chat__result-rows > li").first()).toBeVisible();
  return dialog;
}

const rowOf = (dialog: Locator, name: string) => dialog.locator(".ls-chat__result-rows > li").filter({ hasText: name }).first();
const shot = (page: Page, name: string) => (process.env.ROWS_SHOT ? page.screenshot({ path: `${process.env.ROWS_SHOT}-${name}.png` }) : Promise.resolve(null));
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("FILAS DE LEADS ESCRITORIO 1280: acciones agrupadas a la derecha, alineadas entre filas, sin overflow", async ({ page }) => {
  await mockApi(page);
  const dialog = await openModal(page, 1280, 900);
  await shot(page, "desktop");
  const first = rowOf(dialog, "Distribuidora ARGENTINA");
  const second = rowOf(dialog, "Panificadora");
  const name = (await first.locator("strong").first().boundingBox())!;
  const enrich = (await first.getByRole("button", { name: /Buscar correo y redes de/ }).boundingBox())!;
  const analyze = (await first.getByRole("button", { name: /Analizar dolores de/ }).boundingBox())!;
  const save = (await first.getByRole("button", { name: /Guardar Distribuidora/ }).boundingBox())!;
  // Acciones juntas: enriquecer, analizar y guardar en una sola fila, en ese orden, a la derecha del nombre, sin solaparse.
  expect(enrich.x).toBeGreaterThan(name.x + name.width - 1);
  expect(enrich.x + enrich.width).toBeLessThanOrEqual(analyze.x + 1);
  expect(analyze.x + analyze.width).toBeLessThanOrEqual(save.x + 1);
  expect(Math.abs(enrich.y - analyze.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(analyze.y - save.y)).toBeLessThanOrEqual(1);
  expect(save.x - (enrich.x + enrich.width)).toBeLessThanOrEqual(200);
  // Columna fija: el botón de guardar queda en la misma x en todas las filas, también cuando falta "Enriquecer".
  const saves = await dialog.locator(".ls-chat__result-rows > li").getByRole("button", { name: /(Guardar|Quitar) .* (de guardados)?/ }).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)));
  expect(saves.length).toBe(4);
  expect(new Set(saves).size).toBe(1);
  const analyzeXs = await dialog.locator(".ls-chat__result-rows > li").evaluateAll((rows) => rows.map((row) => {
    const el = row.querySelector<HTMLElement>("[data-slot=analyze]");
    return el ? Math.round(el.getBoundingClientRect().left) : 0;
  }));
  expect(new Set(analyzeXs).size).toBe(1);
  // Nombre largo: se parte en líneas dentro de su columna, sin invadir las acciones.
  const longName = (await second.locator("strong").first().boundingBox())!;
  const longSave = (await second.getByRole("button", { name: /Quitar/ }).boundingBox())!;
  expect(longName.x + longName.width).toBeLessThanOrEqual(longSave.x);
  // Filas densas.
  expect((await first.boundingBox())!.height).toBeLessThan(110);
  expect(await noOverflow(page)).toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Foco visible por teclado: Tab desde el teléfono llega a "Enriquecer" con contorno.
  await first.locator(".whatsapp-contact-trigger").focus();
  await page.keyboard.press("Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveAccessibleName(/Buscar correo y redes de/);
  expect(await focused.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
});

test("FILAS DE LEADS MÓVIL 390: tarjeta apilada, barra de acciones a ancho completo con botones >= 44px", async ({ page }) => {
  await mockApi(page);
  const dialog = await openModal(page, 390, 844);
  await shot(page, "mobile");
  const first = rowOf(dialog, "Distribuidora ARGENTINA");
  const card = (await first.boundingBox())!;
  const name = (await first.locator("strong").first().boundingBox())!;
  const enrich = (await first.getByRole("button", { name: /Buscar correo y redes de/ }).boundingBox())!;
  const analyze = (await first.getByRole("button", { name: /Analizar dolores de/ }).boundingBox())!;
  const save = (await first.getByRole("button", { name: /Guardar Distribuidora/ }).boundingBox())!;
  for (const box of [enrich, analyze, save]) {
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    // Barra bajo el nombre y dentro de la tarjeta.
    expect(box.y).toBeGreaterThan(name.y + name.height);
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1);
  }
  // Una sola fila, a ancho completo: el último botón llega al borde derecho de la tarjeta (menos el padding).
  expect(Math.abs(enrich.y - analyze.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(analyze.y - save.y)).toBeLessThanOrEqual(1);
  expect(save.x + save.width).toBeGreaterThanOrEqual(card.x + card.width - 20);
  expect(save.x + save.width).toBeLessThanOrEqual(card.x + card.width - 10);
  expect(enrich.x).toBeLessThanOrEqual(card.x + 20);
  // Nada flotante: nombre pegado al borde izquierdo de la tarjeta y sin overflow horizontal.
  expect(name.x - card.x).toBeLessThanOrEqual(20);
  expect(await noOverflow(page)).toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const rowOverflow = await dialog.locator(".ls-chat__result-rows > li").evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth));
  expect(rowOverflow).toBe(true);
});

test("FILAS DE LEADS: sin datos de web (vista previa) y handlers de enriquecer, analizar y guardar siguen funcionando", async ({ page }) => {
  const calls = await mockApi(page, { leadsFail: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  const first = card.locator(".ls-chat__result-rows > li").filter({ hasText: "Distribuidora ARGENTINA" }).first();
  await expect(first).toContainText("+541130553064");
  await expect(first).toContainText("Web: sin datos");
  await card.screenshot({ path: process.env.ROWS_SHOT ? `${process.env.ROWS_SHOT}-preview.png` : undefined });
  // Enriquecer llama a /api/analysis (acción enrichment) para ese lead.
  await first.getByRole("button", { name: /Buscar correo y redes de/ }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/analysis" && call.body.action === "enrichment" && call.body.leadId === ids[0])).toBe(true);
  // Analizar abre el modal de foco.
  await first.getByRole("button", { name: /Analizar dolores de/ }).click();
  await expect(page.locator("dialog.ls-chat__focus-dialog[open]")).toBeVisible();
  await page.keyboard.press("Escape");
  // Guardar llama a /api/lead-suite/leads/saved con el lead.
  await first.getByRole("button", { name: /Guardar Distribuidora/ }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/lead-suite/leads/saved" && call.body.leadId === ids[0] && call.body.saved === true)).toBe(true);
});

test("FILAS DE LEADS en la tarjeta del chat: mismas acciones agrupadas a 1280 y apiladas a 390", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await expect(card.getByText("Distribuidora ARGENTINA")).toBeVisible();
  const row = card.locator(".ls-chat__result-rows > li").first();
  const analyze = (await row.getByRole("button", { name: /Analizar dolores de/ }).boundingBox())!;
  const save = (await row.getByRole("button", { name: /Guardar Distribuidora/ }).boundingBox())!;
  expect(Math.abs(analyze.y - save.y)).toBeLessThanOrEqual(1);
  await card.screenshot({ path: process.env.ROWS_SHOT ? `${process.env.ROWS_SHOT}-card-desktop.png` : undefined });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByRole("button", { name: /Analizar dolores de/ })).toBeVisible();
  const mobile = (await row.getByRole("button", { name: /Analizar dolores de/ }).boundingBox())!;
  expect(mobile.height).toBeGreaterThanOrEqual(44);
  // El panel lateral de leads (fuera de pantalla) puede tardar un instante en acomodarse tras el resize.
  await expect.poll(() => noOverflow(page)).toBe(true);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await card.screenshot({ path: process.env.ROWS_SHOT ? `${process.env.ROWS_SHOT}-card-mobile.png` : undefined });
});
