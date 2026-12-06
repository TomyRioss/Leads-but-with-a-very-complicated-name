import { expect, test, type Locator, type Page } from "@playwright/test";

// CRM (/crm). Todo /api/* con sesión se simula en el navegador: ningún request escribe en PocketBase (e2e corre contra producción).
// Los tests de bloqueo sin sesión sí pegan al server real, pero solo leen el 401.
const user = { id: "crm-e2e", email: "crm@example.com", name: "CRM", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

type Contact = { id: string; name: string; phone: string; category: string; stage: string; listId: string; lastActivityAt: string | null; lastChannel: string; lastStatus: string; activityCount: number; sellerId: string; sellerName: string };
const base = { category: "Cafetería", listId: "", activityCount: 0, sellerId: "", sellerName: "" };
const seed = (): Contact[] => [
  { ...base, id: "lead00000000001", name: "Café Uno", phone: "+57 300 000 0001", stage: "not_contacted", lastActivityAt: null, lastChannel: "", lastStatus: "" },
  { ...base, id: "lead00000000002", name: "Café Dos", phone: "+57 300 000 0002", stage: "contacted", lastActivityAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), lastChannel: "whatsapp", lastStatus: "contacted", activityCount: 1 },
  { ...base, id: "lead00000000003", name: "Ferretería Tres", phone: "+57 300 000 0003", stage: "meeting", lastActivityAt: new Date(Date.now() - 86_400_000).toISOString(), lastChannel: "phone", lastStatus: "meeting", activityCount: 2 },
  // Único contacto de la lista VIP: no aparece en General.
  { ...base, id: "lead00000000004", name: "Boutique VIP", phone: "+57 300 000 0004", stage: "contacted", listId: "list0000000001a", lastActivityAt: null, lastChannel: "", lastStatus: "" },
];

async function mockCrm(page: Page, { canUnify = false }: { canUnify?: boolean } = {}) {
  const contacts = seed();
  // Demora de la respuesta por lista (id de lista o "general"), modificable durante el test.
  const delays: Record<string, number> = {};
  const lists = [{ id: "list0000000001a", name: "VIP", mine: true }, { id: "list0000000002b", name: "Fríos", mine: true }];
  const patches: { id: string; body: Record<string, unknown> }[] = [];
  const listCalls: { method: string; id: string; body: Record<string, unknown> | null }[] = [];
  const moves: { ids: string[]; list: string }[] = [];
  const modes: string[] = [];
  // Pedidos GET a /api/crm (querystring) y a la ficha, en orden: miden cuántos viajes hace la pantalla.
  const calls: string[] = [];
  const detailCalls: string[] = [];
  await page.addInitScript((email) => { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); localStorage.removeItem("leadta.crmView"); }, user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: "b1" } }));
  await page.route(/\/api\/crm(\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/crm" && request.method() === "GET") {
      const mode = url.searchParams.get("mode") ?? "mine";
      modes.push(mode);
      calls.push(url.search);
      if (url.searchParams.get("meta") === "1") return route.fulfill({ json: { businessId: "b1", mode, canUnify, lists } });
      const stage = url.searchParams.get("stage");
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const list = url.searchParams.get("list");
      const delay = delays[list ?? "general"] ?? 0;
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (url.searchParams.get("board") === "1") {
        const inList = contacts
          .filter((item) => !q || `${item.name} ${item.phone}`.toLowerCase().includes(q))
          .filter((item) => !list || (list === "general" ? !item.listId : item.listId === list))
          .map((item) => (mode === "unified" ? { ...item, sellerName: "Vendedor Uno" } : item));
        const column = (name: string) => { const items = inList.filter((item) => item.stage === name); return { items, page: 1, totalPages: 1, totalItems: items.length }; };
        return route.fulfill({ json: { businessId: "b1", mode, canUnify, lists, columns: Object.fromEntries(["not_contacted", "contacted", "replied", "meeting", "won", "lost"].map((name) => [name, column(name)])) } });
      }
      const items = contacts
        .filter((item) => (!stage || item.stage === stage) && (!q || `${item.name} ${item.phone}`.toLowerCase().includes(q)))
        .filter((item) => !list || (list === "general" ? !item.listId : item.listId === list))
        .map((item) => (mode === "unified" ? { ...item, sellerName: "Vendedor Uno" } : item));
      return route.fulfill({ json: { businessId: "b1", mode, canUnify, items, page: 1, totalPages: 1, totalItems: items.length, lists } });
    }
    const detail = path.match(/^\/api\/crm\/([a-z0-9]+)$/i);
    if (detail && request.method() === "GET") {
      detailCalls.push(detail[1]);
      const contact = contacts.find((item) => item.id === detail[1]);
      if (!contact) return route.fulfill({ status: 404, json: { error: "not_found" } });
      return route.fulfill({ json: {
        contact: { ...contact, email: "hola@cafe.test", website: "https://cafe.test", address: "Calle 1", fields: [], created: "2026-11-20T10:00:00.000Z", updated: "2026-11-21T10:00:00.000Z" },
        notes: [], activity: contact.lastChannel ? [{ id: "c1", leadId: contact.id, leadName: contact.name, channel: contact.lastChannel, message: "Hola, ¿cómo están?", status: contact.lastStatus, notes: "", contactedAt: new Date().toISOString(), created: new Date().toISOString() }] : [],
        counters: { activity: contact.activityCount, messages: 1, calls: 0, notes: 0 },
      } });
    }
    if (detail && request.method() === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      patches.push({ id: detail[1], body });
      const contact = contacts.find((item) => item.id === detail[1]);
      if (contact && typeof body.stage === "string") contact.stage = body.stage;
      if (contact && typeof body.list === "string") contact.listId = body.list === "general" ? "" : body.list;
      return route.fulfill({ json: { ok: true } });
    }
    const listItem = path.match(/^\/api\/crm\/lists\/([a-z0-9]+)$/i);
    if (listItem && (request.method() === "PATCH" || request.method() === "DELETE")) {
      const body = request.method() === "PATCH" ? request.postDataJSON() as { name: string } : null;
      listCalls.push({ method: request.method(), id: listItem[1], body });
      const index = lists.findIndex((item) => item.id === listItem[1]);
      if (index < 0) return route.fulfill({ status: 404, json: { error: "not_found" } });
      if (body) {
        if (lists.some((item) => item.id !== listItem[1] && item.name.toLowerCase() === body.name.toLowerCase())) return route.fulfill({ status: 400, json: { error: "generic" } });
        lists[index].name = body.name;
        return route.fulfill({ json: { list: lists[index] } });
      }
      for (const contact of contacts) if (contact.listId === listItem[1]) contact.listId = "";
      lists.splice(index, 1);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/crm/move" && request.method() === "POST") {
      const body = request.postDataJSON() as { ids: string[]; list: string };
      moves.push(body);
      for (const contact of contacts) if (body.ids.includes(contact.id)) contact.listId = body.list === "general" ? "" : body.list;
      return route.fulfill({ json: { moved: body.ids.length } });
    }
    if (path === "/api/crm/lists" && request.method() === "POST") {
      const { name } = request.postDataJSON() as { name: string };
      if (name === "Falla") return route.fulfill({ status: 502, json: { error: "generic" } });
      const list = { id: `list${lists.length + 1}`.padEnd(15, "x"), name, mine: true };
      lists.push(list);
      return route.fulfill({ status: 201, json: { list } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return { patches, modes, delays, listCalls, moves, calls, detailCalls };
}

const VIP = "list0000000001a";

// Muestrea mientras `pending` siga visible: en ningún momento puede verse un contacto de `forbidden`.
async function expectNoLeakWhile(page: Page, pending: Locator, forbidden: Locator) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && !(await pending.isVisible())) {
    expect(await forbidden.count()).toBe(0);
    await page.waitForTimeout(40);
  }
}

test.describe("CRM sin sesión", () => {
  test("las rutas de datos responden 401", async ({ request }) => {
    expect((await request.get("/api/crm")).status()).toBe(401);
    expect((await request.get("/api/crm?mode=unified")).status()).toBe(401);
    expect((await request.get("/api/crm/abcdefghijklmno")).status()).toBe(401);
    expect((await request.patch("/api/crm/abcdefghijklmno", { data: { stage: "won" } })).status()).toBe(401);
    expect((await request.post("/api/crm/abcdefghijklmno/notes", { data: { body: "hola" } })).status()).toBe(401);
    expect((await request.delete("/api/crm/notes/abcdefghijklmno")).status()).toBe(401);
    expect((await request.post("/api/crm/lists", { data: { name: "VIP" } })).status()).toBe(401);
    expect((await request.patch("/api/crm/lists/abcdefghijklmno", { data: { name: "VIP" } })).status()).toBe(401);
    expect((await request.patch("/api/crm/lists/abcdefghijklmno", { data: { stages: [{ label: "Demo" }] } })).status()).toBe(401);
    expect((await request.patch("/api/crm/abcdefghijklmno", { data: { column: "cdemo" } })).status()).toBe(401);
    expect((await request.delete("/api/crm/lists/abcdefghijklmno")).status()).toBe(401);
    expect((await request.post("/api/crm/move", { data: { ids: ["abcdefghijklmno"], list: "general" } })).status()).toBe(401);
  });

  test("/crm sin sesión vuelve a la landing", async ({ page }) => {
    await page.goto("/crm");
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("CRM con sesión simulada", () => {
  test("el sidebar muestra CRM justo debajo de Lead Suite", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    const items = page.locator(".side-nav-list a");
    await expect(page.getByRole("link", { name: "CRM", exact: true })).toHaveAttribute("aria-current", "page");
    const hrefs = await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
    expect(hrefs.indexOf("/crm")).toBe(hrefs.indexOf("/lead-suite") + 1);
  });

  test("lista: tabla, buscador, listas y estados activos en verde lima", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    await expect(page.getByRole("heading", { name: "CRM" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Teléfono / nombre" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Actividad", exact: true })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Última actividad" })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Filtrar" })).toBeVisible();
    // Sin acceso al CRM unificado (vendedor): no hay selector de alcance.
    await expect(page.getByRole("button", { name: "CRM unificado" })).toHaveCount(0);
    // Pestañas de listas: General activa en lima (no negro) y "+" para crear.
    const general = page.getByRole("tab", { name: "General" });
    await expect(general).toHaveAttribute("aria-selected", "true");
    await expect(general).toHaveCSS("background-color", "rgb(201, 233, 79)");
    await expect(page.getByRole("button", { name: "Lista", exact: true })).toHaveCSS("background-color", "rgb(201, 233, 79)");
    await expect(page.getByRole("tab", { name: "VIP" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nueva lista" })).toBeVisible();
    await page.getByRole("searchbox", { name: "Buscar contactos" }).fill("ferret");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("button", { name: "Filtrar" }).click();
    await page.getByRole("button", { name: "Ganado" }).click();
    await expect(page.getByText("Ningún contacto coincide")).toBeVisible();
  });

  test("crear lista: nombre válido la crea y un fallo del servidor no se muestra como nombre inválido", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Nueva lista" }).click();
    await page.getByRole("textbox", { name: "Nombre de la lista" }).fill("Falla");
    await page.getByRole("button", { name: "Crear" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No pudimos guardar la lista" })).toBeVisible();
    await expect(page.getByText("Elegí un nombre distinto")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Nombre de la lista" }).fill("Super Leads");
    await page.getByRole("button", { name: "Crear" }).click();
    await expect(page.getByRole("tab", { name: "Super Leads" })).toHaveAttribute("aria-selected", "true");
  });

  test("ficha lateral: etapa, acciones, pestañas e ID copiable", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { patches } = await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: /\+57 300 000 0002/ }).click();
    const panel = page.locator("[data-crm-panel]");
    await expect(panel.getByRole("heading", { name: "Café Dos" })).toBeVisible();
    await expect(panel.getByRole("link", { name: "Llamar" })).toHaveAttribute("href", "tel:+573000000002");
    await expect(panel.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/573000000002");
    await expect(panel.getByRole("tab", { name: "Información" })).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByRole("button", { name: "Agregar campo" })).toBeVisible();
    await expect(panel.getByText("Creado")).toBeVisible();
    await panel.getByRole("tab", { name: "Actividad" }).click();
    await expect(panel.getByText("Hola, ¿cómo están?")).toBeVisible();
    await panel.getByRole("tab", { name: "Notas" }).click();
    await expect(panel.getByText("Todavía no hay notas.")).toBeVisible();
    await panel.getByRole("button", { name: "Copiar ID" }).click();
    await expect(panel.getByRole("button", { name: "Copiado" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("lead00000000002");
    await panel.getByLabel("Etapa").selectOption("won");
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toEqual({ id: "lead00000000002", body: { stage: "won" } });
  });

  test("listas: las pestañas son solo el nombre (sin ⋯ ni espacio reservado) y 'Administrar listas' abre el cajón", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    const tab = page.getByRole("tab", { name: "VIP" });
    await tab.hover();
    await expect(page.locator("[data-list-menu]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Opciones de la lista/ })).toHaveCount(0);
    // Padding simétrico: el texto queda centrado en la pestaña.
    const pads = await tab.evaluate((el) => { const css = getComputedStyle(el); return [css.paddingLeft, css.paddingRight]; });
    expect(pads[0]).toBe(pads[1]);
    // El doble clic ya no renombra.
    await tab.dblclick();
    await expect(page.getByRole("textbox", { name: /Nuevo nombre/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Administrar listas" }).click();
    const drawer = page.getByRole("dialog", { name: "Administrar listas" });
    await expect(drawer).toBeVisible();
    // General fija: sin acciones. Las propias: renombrar y eliminar.
    const general = drawer.getByRole("listitem").filter({ hasText: "General" });
    await expect(general.getByText("Fija")).toBeVisible();
    await expect(general.getByRole("button")).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "Renombrar la lista VIP" })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Eliminar la lista Fríos" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  test("listas: renombrar desde el cajón (lápiz > campo, Enter guarda, Esc cancela), con validación", async ({ page }) => {
    const { listCalls } = await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Administrar listas" }).click();
    const drawer = page.getByRole("dialog", { name: "Administrar listas" });
    await drawer.getByRole("button", { name: "Renombrar la lista VIP" }).click();
    const input = drawer.getByRole("textbox", { name: "Nuevo nombre de la lista VIP" });
    await expect(input).toBeFocused();
    // Vacío, repetido ("Fríos" ya existe, sin importar mayúsculas) y "General" no llegan al servidor.
    await input.fill("   ");
    await drawer.getByRole("button", { name: "Guardar nombre" }).click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Escribí un nombre" })).toBeVisible();
    await input.fill("fríos");
    await drawer.getByRole("button", { name: "Guardar nombre" }).click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Ya tenés una lista con ese nombre" })).toBeVisible();
    await input.fill("General");
    await drawer.getByRole("button", { name: "Guardar nombre" }).click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Elegí un nombre distinto" })).toBeVisible();
    await input.fill("x".repeat(41));
    expect(await input.inputValue()).toHaveLength(40);
    expect(listCalls).toHaveLength(0);
    // Escape cancela la edición (el cajón sigue abierto, sin cambios); Enter guarda.
    await input.press("Escape");
    await expect(drawer).toBeVisible();
    await expect(input).toHaveCount(0);
    await expect(drawer.getByText("VIP", { exact: true })).toBeVisible();
    await drawer.getByRole("button", { name: "Renombrar la lista VIP" }).click();
    await input.fill("Super Leads");
    await input.press("Enter");
    await expect(drawer.getByText("Super Leads", { exact: true })).toBeVisible();
    expect(listCalls).toEqual([{ method: "PATCH", id: "list0000000001a", body: { name: "Super Leads" } }]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tab", { name: "Super Leads" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "VIP", exact: true })).toHaveCount(0);
  });

  test("listas: crear desde el cajón", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Administrar listas" }).click();
    const drawer = page.getByRole("dialog", { name: "Administrar listas" });
    await drawer.getByRole("textbox", { name: "Nueva lista" }).fill("Mayoristas");
    await drawer.getByRole("button", { name: "Crear" }).click();
    await expect(drawer.getByText("Mayoristas", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tab", { name: "Mayoristas" })).toBeVisible();
  });

  test("listas: eliminar pide confirmación en la fila del cajón y los contactos vuelven a General", async ({ page }) => {
    const { listCalls } = await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("tab", { name: "VIP" }).click();
    await expect(page.locator("tbody tr", { hasText: "Boutique VIP" })).toHaveCount(1);
    await page.getByRole("button", { name: "Administrar listas" }).click();
    const drawer = page.getByRole("dialog", { name: "Administrar listas" });
    await drawer.getByRole("button", { name: "Eliminar la lista VIP" }).click();
    const row = drawer.locator('[data-manage-list="list0000000001a"]');
    await expect(row.getByText('¿Eliminar la lista "VIP"?')).toBeVisible();
    await expect(row.getByText("vuelven a General")).toBeVisible();
    await row.getByRole("button", { name: "Cancelar" }).click();
    await expect(row.getByText("vuelven a General")).toHaveCount(0);
    expect(listCalls).toHaveLength(0);
    await drawer.getByRole("button", { name: "Eliminar la lista VIP" }).click();
    await row.getByRole("button", { name: "Eliminar lista" }).click();
    await expect(drawer.locator('[data-manage-list="list0000000001a"]')).toHaveCount(0);
    expect(listCalls).toEqual([{ method: "DELETE", id: "list0000000001a", body: null }]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tab", { name: "VIP" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("tbody tr", { hasText: "Boutique VIP" })).toHaveCount(1);
  });

  test("mover contactos: selección masiva > Mover a lista… y selector de lista en la ficha", async ({ page }) => {
    const { moves, patches } = await mockCrm(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("checkbox", { name: "Seleccionar Café Uno" }).check();
    await page.getByRole("checkbox", { name: "Seleccionar Café Dos" }).check();
    await expect(page.getByRole("status").filter({ hasText: "2 seleccionados" })).toBeVisible();
    await page.getByRole("button", { name: "Mover a lista…" }).click();
    await expect(page.getByRole("menuitem", { name: "General" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "Fríos" }).click();
    await expect(page.locator("[data-move-info]")).toHaveText("Moviste 2 contactos a Fríos.");
    expect(moves).toEqual([{ ids: ["lead00000000001", "lead00000000002"], list: "list0000000002b" }]);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("tab", { name: "Fríos" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(2);
    // Desde la ficha: el selector de lista mueve el contacto a General.
    await page.locator("tbody tr", { hasText: "Café Uno" }).click();
    const panel = page.locator("[data-crm-panel]");
    await panel.getByLabel("Lista").selectOption("general");
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toEqual({ id: "lead00000000001", body: { list: "general" } });
    await panel.getByRole("button", { name: "Cerrar ficha" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });

  test("ficha como cajón lateral: clic en la fila (no en el checkbox), Enter, Esc, clic afuera y X", async ({ page }) => {
    await mockCrm(page);
    await page.goto("/crm");
    const row = page.locator("tbody tr", { hasText: "Café Dos" });
    const drawer = page.locator("[data-crm-drawer]");
    await expect(row).toHaveCSS("cursor", "pointer");
    // El checkbox no abre la ficha.
    await row.getByRole("checkbox").check();
    await expect(drawer).toHaveCount(0);
    await row.getByRole("checkbox").uncheck();
    // Clic en cualquier celda (acá "Última actividad") abre el cajón a la derecha.
    await row.locator("td").last().click();
    await expect(drawer).toBeVisible();
    const box = await drawer.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.x + box!.width).toBeCloseTo(viewport.width, 0);
    expect(box!.width).toBeGreaterThanOrEqual(420);
    expect(box!.width).toBeLessThanOrEqual(480);
    await expect(drawer.getByRole("heading", { name: "Café Dos" })).toBeVisible();
    await page.screenshot({ path: "test-results/crm-drawer-open.png" });
    // Foco atrapado: Tab nunca sale del cajón.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-crm-drawer]")))).toBe(true);
    }
    // Esc cierra y el foco vuelve a la fila.
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(row).toBeFocused();
    // Enter sobre la fila enfocada abre; clic en el fondo cierra.
    await page.keyboard.press("Enter");
    await expect(drawer).toBeVisible();
    await page.mouse.click(40, 300);
    await expect(drawer).toHaveCount(0);
    await expect(row).toBeFocused();
    // La X cierra.
    await row.click();
    await drawer.getByRole("button", { name: "Cerrar ficha" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test("ficha como cajón: la tarjeta del kanban lo abre y en móvil ocupa toda la pantalla", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Kanban" }).click();
    const card = page.locator('[data-contact-id="lead00000000001"]');
    await card.click();
    const drawer = page.locator("[data-crm-drawer]");
    await expect(drawer).toBeVisible();
    expect((await drawer.boundingBox())!.width).toBeCloseTo(390, 0);
    await page.screenshot({ path: "test-results/crm-drawer-mobile.png" });
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(card).toBeFocused();
  });

  test("kanban: columnas por etapa y arrastrar cambia la etapa", async ({ page }) => {
    // Viewport ancho: con una columna fuera de pantalla Playwright desplaza el tablero a mitad del arrastre y el navegador no inicia el drag.
    await page.setViewportSize({ width: 2000, height: 900 });
    const { patches } = await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Kanban" }).click();
    for (const stage of ["Nuevo", "Contactado", "Respondió", "Negociación", "Ganado", "Perdido"]) await expect(page.getByRole("heading", { name: stage })).toBeVisible();
    await expect(page.getByRole("button", { name: "Kanban" })).toHaveCSS("background-color", "rgb(201, 233, 79)");
    const card = page.locator('[data-stage-column="not_contacted"] [data-contact-id]');
    await expect(card).toHaveCount(1);
    await card.dragTo(page.locator('[data-stage-column="won"]'));
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toEqual({ id: "lead00000000001", body: { stage: "won" } });
    await expect(page.locator('[data-stage-column="won"] [data-contact-id="lead00000000001"]')).toBeVisible();
  });

  test("dueño/admin alterna Mi CRM y CRM unificado", async ({ page }) => {
    const { modes } = await mockCrm(page, { canUnify: true });
    await page.goto("/crm");
    const mine = page.getByRole("button", { name: "Mi CRM" });
    const unified = page.getByRole("button", { name: "CRM unificado" });
    await expect(mine).toHaveCSS("background-color", "rgb(201, 233, 79)");
    await unified.click();
    await expect(unified).toHaveCSS("background-color", "rgb(201, 233, 79)");
    await expect(page.getByRole("columnheader", { name: "Vendedor" })).toBeVisible();
    await expect(page.getByText("Vendedor Uno").first()).toBeVisible();
    expect(modes).toContain("unified");
  });

  test("lista: al cambiar de lista nunca se ven contactos de la anterior mientras llega la respuesta", async ({ page }) => {
    const { delays } = await mockCrm(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr")).toHaveCount(3);
    const vipRow = page.locator("tbody tr", { hasText: "Boutique VIP" });
    const generalRow = page.locator("tbody tr", { hasText: "Café Uno" });
    // General -> VIP lenta: no deben verse los de General.
    delays[VIP] = 700;
    await page.getByRole("tab", { name: "VIP" }).click();
    await expectNoLeakWhile(page, vipRow, generalRow);
    await expect(vipRow).toHaveCount(1);
    await expect(generalRow).toHaveCount(0);
    // VIP -> General lenta (sin caché de General vigente en la ficha): no deben verse los de VIP.
    delays.general = 700;
    delays[VIP] = 0;
    await page.getByRole("tab", { name: "General" }).click();
    await expectNoLeakWhile(page, generalRow, vipRow);
    await expect(page.locator("tbody tr")).toHaveCount(3);
    await expect(vipRow).toHaveCount(0);
  });

  test("lista: una respuesta tardía de la lista anterior no pisa la actual", async ({ page }) => {
    const { delays } = await mockCrm(page);
    await page.goto("/crm");
    await expect(page.locator("tbody tr")).toHaveCount(3);
    delays.general = 900;
    delays[VIP] = 100;
    await page.getByRole("tab", { name: "VIP" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("tab", { name: "General" }).click();
    await page.getByRole("tab", { name: "VIP" }).click();
    await expect(page.locator("tbody tr", { hasText: "Boutique VIP" })).toHaveCount(1);
    await page.waitForTimeout(1300);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr", { hasText: "Café Uno" })).toHaveCount(0);
  });

  test("kanban: al cambiar de lista nunca se ven tarjetas de la anterior y las respuestas tardías no pisan", async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 900 });
    const { delays } = await mockCrm(page);
    await page.goto("/crm");
    await page.getByRole("button", { name: "Kanban" }).click();
    const vipCard = page.locator('[data-contact-id="lead00000000004"]');
    const generalCard = page.locator('[data-contact-id="lead00000000001"]');
    await expect(generalCard).toHaveCount(1);
    delays[VIP] = 700;
    await page.getByRole("tab", { name: "VIP" }).click();
    await expectNoLeakWhile(page, vipCard, generalCard);
    await expect(vipCard).toHaveCount(1);
    await expect(generalCard).toHaveCount(0);
    delays.general = 700;
    delays[VIP] = 0;
    await page.getByRole("tab", { name: "General" }).click();
    await expectNoLeakWhile(page, generalCard, vipCard);
    await expect(generalCard).toHaveCount(1);
    await expect(vipCard).toHaveCount(0);
    // General (lenta) y de inmediato VIP (rápida): la respuesta tardía de General no pisa a VIP.
    delays.general = 900;
    await page.getByRole("tab", { name: "VIP" }).click();
    await page.getByRole("tab", { name: "General" }).click();
    await page.getByRole("tab", { name: "VIP" }).click();
    await expect(vipCard).toHaveCount(1);
    await page.waitForTimeout(1300);
    await expect(vipCard).toHaveCount(1);
    await expect(generalCard).toHaveCount(0);
  });
});
