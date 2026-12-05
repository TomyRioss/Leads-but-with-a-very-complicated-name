import { expect, test, type Page, type Route } from "@playwright/test";

// MODELOS DE MENSAJE PREDEFINIDOS: Leadtita > Lead Suite > pestaña "Mensajes" lista siempre los modelos del sistema (constante en código)
// junto a los del usuario. Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA; solo se acepta el POST de "Duplicar".

const user = { id: "preset-e2e", email: "preset@example.com", name: "Preset", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const A = "bizAAAAAAAAAAAA";
const business = { id: A, name: "Alfa", domain: "alfa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const OWN = { id: "ownModelAAAAAAA", name: "Mi propio modelo", text: "Hola, te escribo por tu local.", isDefault: false };

async function mockApi(page: Page, models: unknown[]) {
  const posts: unknown[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "1");
  }, user);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/lead-suite/chat/message-models" && request.method() === "POST") {
      const body = request.postDataJSON() as { name: string; text: string; isDefault?: boolean };
      posts.push(body);
      return json(route, { item: { id: `dupModel${posts.length}AAAAAA`.slice(0, 15), name: body.name, text: body.text, isDefault: body.isDefault === true } });
    }
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: A });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/lead-suite/leads") return json(route, { items: [] });
    if (pathname === "/api/lead-suite/chat/message-models") return json(route, { items: models });
    if (pathname === "/api/leadtita/conversations") return json(route, { conversations: [] });
    return json(route, {}, 404);
  });
  return posts;
}

const openMessages = async (page: Page, path = "/leadtita", tab = "Mensajes") => {
  await page.goto(path);
  await page.getByRole("tab", { name: tab }).click();
};

test("MODELOS PREDEFINIDOS: las 3 plantillas (Desarrollo Web, SaaS, Agencias) aparecen sin modelos propios, en es y en en", async ({ page }) => {
  await mockApi(page, []);
  await openMessages(page);
  const presets = page.locator("li[data-preset]");
  await expect(presets).toHaveCount(3);
  for (const name of ["Desarrollo Web", "SaaS", "Agencias"]) {
    const card = presets.filter({ has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Predefinido")).toBeVisible();
    await expect(card.getByRole("button", { name: "Duplicar y editar" })).toBeVisible();
  }
  await expect(presets.nth(2).getByText("Marketing, desarrollo web y más")).toBeVisible();
  await expect(presets.nth(1).getByRole("button", { name: /Leer el mensaje completo: SaaS/ })).toContainText("{mi_negocio}");
  await expect(presets.nth(2).getByRole("button", { name: /Leer el mensaje completo: Agencias/ })).toContainText("{mi_negocio}");
  // Sin reseñas ni Maps en lo nuevo.
  await expect(presets.nth(1)).not.toContainText(/reseñas|Maps/i);
  await expect(presets.nth(2)).not.toContainText(/reseñas|Maps/i);
  // "+ Crear modelo" queda arriba de la lista, visible sin scroll.
  const add = page.getByRole("button", { name: "Crear modelo" });
  await expect(add).toBeVisible();
  const [addBox, firstBox] = [await add.boundingBox(), await presets.first().boundingBox()];
  expect(addBox!.y).toBeLessThan(firstBox!.y);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "test-results/presets-three-es.png" });

  await page.goto("/en/leadtita");
  await page.getByRole("tab", { name: "Messages" }).click();
  await expect(page.locator("li[data-preset]")).toHaveCount(3);
  for (const name of ["Web Development", "SaaS", "Agencies"]) await expect(page.locator("li[data-preset] strong", { hasText: new RegExp(`^${name}$`) })).toBeVisible();
  await expect(page.locator("li[data-preset]").nth(2).getByText("Marketing, web development and more")).toBeVisible();
});

test("MODELOS PREDEFINIDOS: sin modelos propios igual aparece 'Desarrollo Web' con badge, contexto y sin editar/borrar", async ({ page }) => {
  await mockApi(page, []);
  await openMessages(page);
  const preset = page.locator("li[data-preset]").filter({ has: page.locator("strong", { hasText: /^Desarrollo Web$/ }) });
  await expect(preset).toBeVisible();
  await expect(preset.getByText("Predefinido")).toBeVisible();
  await expect(preset.getByRole("button", { name: /Leer el mensaje completo: Desarrollo Web/ })).toContainText("Hola, ¿qué tal? Soy [nombre], de {mi_negocio} ([ciudad])");
  await expect(page.getByText("Aún no guardaste modelos de mensaje.")).toHaveCount(0);
  await expect(preset.getByRole("button", { name: "Eliminar" })).toHaveCount(0);
  await expect(preset.getByRole("button", { name: "Cambiar nombre" })).toHaveCount(0);
  await expect(preset.getByRole("button", { name: "Usar por defecto" })).toHaveCount(0);

  // Contexto de uso desplegable.
  await preset.getByText("Cómo usarlo").click();
  await expect(preset.getByText("Sin precio y con una sola pregunta al final.")).toBeVisible();
  await page.screenshot({ path: "test-results/presets-messages-tab.png" });

  // Diálogo con el mensaje completo y el contexto.
  await preset.getByRole("button", { name: /Leer el mensaje completo/ }).click();
  const dialog = page.getByRole("dialog", { name: "Desarrollo Web" });
  await expect(dialog).toContainText("¿Quién se encarga de la comunicación de {nombre_lead}?");
  await expect(dialog).toContainText("Cómo usarlo");
  await expect(dialog).toContainText("lo verifiqué en Google Maps");
});

test("MODELOS PREDEFINIDOS: conviven con los del usuario (que siguen editables) y 'Duplicar y editar' crea uno propio", async ({ page }) => {
  const posts = await mockApi(page, [OWN]);
  await openMessages(page);
  const own = page.locator("li", { hasText: "Mi propio modelo" });
  await expect(own.getByRole("button", { name: "Eliminar" })).toBeVisible();
  await expect(own.getByText("Predefinido")).toHaveCount(0);
  const preset = page.locator("li[data-preset]").filter({ has: page.locator("strong", { hasText: /^Desarrollo Web$/ }) });
  await expect(preset).toBeVisible();

  await preset.getByRole("button", { name: "Duplicar y editar" }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ name: "Desarrollo Web", text: expect.stringContaining("{nombre_lead}") });
  // La copia es propia: editable y borrable; el predefinido sigue ahí.
  const copy = page.locator("li:not([data-preset])", { hasText: "Desarrollo Web" });
  await expect(copy.getByRole("button", { name: "Eliminar" })).toBeVisible();
  await expect(preset).toBeVisible();
});

const presetCard = (page: Page, name: string) => page.locator("li[data-preset]").filter({ has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });

test("TARJETA DE MODELO: {variables} como chips que se completan solas, [huecos] como chips a mano, con leyenda", async ({ page }) => {
  await mockApi(page, []);
  await openMessages(page);
  const card = presetCard(page, "Desarrollo Web");
  await expect(card.locator("mark", { hasText: "{mi_negocio}" })).toBeVisible();
  await expect(card.locator("mark", { hasText: "{nombre_lead}" }).first()).toBeAttached();
  await expect(card.locator("span.border-dashed", { hasText: "[nombre]" })).toBeVisible();
  await expect(card.locator("span.border-dashed", { hasText: "[ciudad]" })).toBeVisible();
  const legend = page.locator("#leads-sidebar-panel-messages");
  await expect(legend.getByText("se completa sola")).toBeVisible();
  await expect(legend.getByText("complétalo tú")).toBeVisible();
  // El diálogo del mensaje completo también resalta los chips.
  await card.getByRole("button", { name: /Leer el mensaje completo/ }).click();
  const dialog = page.getByRole("dialog", { name: "Desarrollo Web" });
  await expect(dialog.locator("mark", { hasText: "{nombre_lead}" }).first()).toBeVisible();
  await expect(dialog.locator("span.border-dashed", { hasText: "[nombre]" })).toBeVisible();
});

test("TARJETA DE MODELO: 'Usar este modelo' es la acción principal (copia propia por defecto) y pasa a 'En uso'; 'Duplicar y editar' queda secundaria", async ({ page }) => {
  const posts = await mockApi(page, []);
  await openMessages(page);
  const card = presetCard(page, "Desarrollo Web");
  const use = card.getByRole("button", { name: "Usar este modelo" });
  await expect(use).toBeVisible();
  await expect(use).toBeEnabled();
  // Jerarquía: la principal es más ancha y alta que la secundaria.
  const [useBox, dupBox] = [await use.boundingBox(), await card.getByRole("button", { name: "Duplicar y editar" }).boundingBox()];
  expect(useBox!.width).toBeGreaterThan(dupBox!.width * 1.5);
  expect(useBox!.height).toBeGreaterThanOrEqual(40);
  await expect(card.getByText("Reemplaza tu modelo por defecto actual.")).toHaveCount(0);

  await use.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ name: "Desarrollo Web", isDefault: true, text: expect.stringContaining("{nombre_lead}") });
  const inUse = card.getByRole("button", { name: "En uso" });
  await expect(inUse).toBeDisabled();
  await expect(card.getByRole("status")).toContainText("es ahora tu modelo en uso");
  // La copia propia aparece como modelo del usuario y otro predefinido avisa que reemplaza el actual.
  await expect(page.locator("li:not([data-preset])", { hasText: "Desarrollo Web" })).toBeVisible();
  await expect(presetCard(page, "SaaS").getByText("Reemplaza tu modelo por defecto actual.")).toBeVisible();
  await page.screenshot({ path: "test-results/preset-card-in-use.png" });
});

test("TARJETA DE MODELO: 'Cómo usarlo' siempre visible con el texto recortado y se expande/colapsa; foco de teclado llega a la acción principal", async ({ page }) => {
  await mockApi(page, []);
  await openMessages(page);
  const card = presetCard(page, "Desarrollo Web");
  const toggle = card.getByRole("button", { name: /Cómo usarlo/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("Lo que lo hace funcionar");
  const collapsed = (await toggle.boundingBox())!.height;
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await toggle.boundingBox())!.height).toBeGreaterThan(collapsed);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await card.getByRole("button", { name: "Usar este modelo" }).focus();
  await expect(card.getByRole("button", { name: "Usar este modelo" })).toBeFocused();
});

for (const [label, width, height] of [["mobile-390", 390, 844], ["desktop-1280", 1280, 900]] as const) {
  test(`TARJETA DE MODELO: ${label} sin desbordes horizontales y con captura`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mockApi(page, [OWN]);
    await openMessages(page);
    const card = presetCard(page, "Agencias");
    await card.scrollIntoViewIfNeeded();
    const overflow = await page.locator("#leads-sidebar-panel-messages").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(card.getByRole("button", { name: "Usar este modelo" })).toBeVisible();
    await page.screenshot({ path: `test-results/preset-card-${label}.png` });
  });
}
