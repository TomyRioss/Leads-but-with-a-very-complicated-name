import { expect, test, type Page } from "@playwright/test";

// CRM: columnas por tablero (crm_lists.stages). Todo /api/* se simula en el navegador: ningún request escribe en PocketBase (e2e corre contra producción).
// CRM_SHOTS=<carpeta> guarda capturas de cada paso.
const user = { id: "crm-e2e", email: "crm@example.com", name: "CRM", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

type Column = { id: string; label: string; status?: string };
type Contact = { id: string; name: string; phone: string; category: string; stage: string; columnId: string; listId: string; lastActivityAt: string | null; lastChannel: string; lastStatus: string; activityCount: number; sellerId: string; sellerName: string };
const base = { category: "Cafetería", activityCount: 0, sellerId: "", sellerName: "", lastActivityAt: null, lastChannel: "", lastStatus: "" };
const NEW_BOARD = "board0000000new";
const OLD_BOARD = "board0000000old";
const defaults = (): Column[] => ["contacted", "replied", "meeting", "won"].map((status) => ({ id: status, label: "", status }));

async function mockBoards(page: Page) {
  const lists: { id: string; name: string; mine: boolean; columns: Column[] | null }[] = [
    { id: NEW_BOARD, name: "Super Leads", mine: true, columns: defaults() },
    { id: OLD_BOARD, name: "Viejo", mine: true, columns: null },
  ];
  // "Café Uno" está en una columna propia; "Café Dos" no tiene etapa (se agrupa en la primera); "Café Tres" ya respondió.
  const contacts: Contact[] = [
    { ...base, id: "lead00000000001", name: "Café Uno", phone: "+57 300 000 0001", stage: "contacted", columnId: "cdemo", listId: NEW_BOARD },
    { ...base, id: "lead00000000002", name: "Café Dos", phone: "+57 300 000 0002", stage: "not_contacted", columnId: "", listId: NEW_BOARD },
    { ...base, id: "lead00000000003", name: "Café Tres", phone: "+57 300 000 0003", stage: "replied", columnId: "", listId: NEW_BOARD },
    { ...base, id: "lead00000000004", name: "Ferretería Vieja", phone: "+57 300 000 0004", stage: "meeting", columnId: "", listId: OLD_BOARD },
  ];
  const patches: { id: string; body: Record<string, unknown> }[] = [];
  const stagePatches: { id: string; stages: Column[] }[] = [];
  let seq = 0;
  await page.addInitScript((email) => { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); localStorage.setItem("leadta.crmView", "kanban"); }, user.email);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: "b1" } }));
  await page.route(/\/api\/crm(\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/crm" && request.method() === "GET") {
      const list = url.searchParams.get("list") ?? "general";
      const board = lists.find((item) => item.id === list);
      const inList = contacts.filter((item) => (list === "general" ? !item.listId : item.listId === list));
      if (url.searchParams.get("board") === "1") {
        const keys = board?.columns ? board.columns.map((column) => column.id) : ["not_contacted", "contacted", "replied", "meeting", "won", "lost"];
        const columns = Object.fromEntries(keys.map((key, index) => {
          const items = inList.filter((item) => {
            if (!board?.columns) return item.stage === key;
            if (item.columnId) return item.columnId === key;
            const own = board.columns.find((column) => column.status === item.stage);
            return own ? own.id === key : index === 0 && item.stage !== "lost";
          });
          return [key, { items, page: 1, totalPages: 1, totalItems: items.length }];
        }));
        return route.fulfill({ json: { businessId: "b1", mode: "mine", canUnify: false, lists, columns } });
      }
      return route.fulfill({ json: { businessId: "b1", mode: "mine", canUnify: false, items: inList, page: 1, totalPages: 1, totalItems: inList.length, lists } });
    }
    const detail = path.match(/^\/api\/crm\/([a-z0-9]+)$/i);
    if (detail && request.method() === "PATCH") {
      patches.push({ id: detail[1], body: request.postDataJSON() as Record<string, unknown> });
      const contact = contacts.find((item) => item.id === detail[1]);
      const column = contact && typeof patches.at(-1)?.body.column === "string" ? lists.find((item) => item.id === contact.listId)?.columns?.find((item) => item.id === patches.at(-1)?.body.column) : undefined;
      if (contact && column) { contact.columnId = column.status ? "" : column.id; if (column.status) contact.stage = column.status; }
      return route.fulfill({ json: { ok: true } });
    }
    const listItem = path.match(/^\/api\/crm\/lists\/([a-z0-9]+)$/i);
    if (listItem && request.method() === "PATCH") {
      const board = lists.find((item) => item.id === listItem[1]);
      const { stages } = request.postDataJSON() as { stages: Column[] };
      if (!board?.columns) return route.fulfill({ status: 400, json: { error: "generic" } });
      stagePatches.push({ id: board.id, stages });
      // Igual que el servidor: no se quita una columna con contactos.
      for (const removed of board.columns.filter((column) => !stages.some((item) => item.id === column.id))) {
        if (contacts.some((item) => item.listId === board.id && (item.columnId === removed.id || (!item.columnId && item.stage === removed.status)))) return route.fulfill({ status: 409, json: { error: "generic", code: "not_empty" } });
      }
      board.columns = stages.map((item) => ({ id: item.id ?? `cnew${++seq}`, label: item.label, ...(item.status ? { status: item.status } : {}) }));
      return route.fulfill({ json: { list: board } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return { lists, contacts, patches, stagePatches };
}

const shot = async (page: Page, name: string) => { if (process.env.CRM_SHOTS) await page.screenshot({ path: `${process.env.CRM_SHOTS}/${name}.png` }); };
const headings = (page: Page) => page.locator("[data-stage-column] h3");

test.describe("CRM columnas por tablero", () => {
  test("un tablero nuevo muestra 4 columnas y el viejo sigue con las 6 fijas, sin gestionar columnas", async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
    await mockBoards(page);
    await page.goto("/crm");
    await page.getByRole("tab", { name: "Super Leads" }).click();
    await expect(headings(page)).toHaveText(["Contactado", "Respondido", "Seguimiento", "Ganado"]);
    // Sin etapa ("Nuevo") se agrupa en la primera columna solo para mostrar; el que ya respondió va en Respondido.
    await expect(page.locator('[data-stage-column="contacted"] [data-contact-id="lead00000000002"]')).toBeVisible();
    await expect(page.locator('[data-stage-column="replied"] [data-contact-id="lead00000000003"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Gestionar columnas" })).toBeVisible();
    await shot(page, "1-tablero-nuevo");
    await page.getByRole("tab", { name: "Viejo" }).click();
    await expect(headings(page)).toHaveText(["Nuevo", "Contactado", "Respondió", "Negociación", "Ganado", "Perdido"]);
    await expect(page.getByRole("button", { name: "Gestionar columnas" })).toHaveCount(0);
    await shot(page, "0-tablero-viejo");
    await page.getByRole("tab", { name: "General" }).click();
    await expect(headings(page)).toHaveCount(6);
    await expect(page.getByRole("button", { name: "Gestionar columnas" })).toHaveCount(0);
  });

  test("agregar, renombrar, reordenar y eliminar columnas (eliminar una con contactos se bloquea)", async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
    const { stagePatches } = await mockBoards(page);
    await page.goto("/crm");
    await page.getByRole("tab", { name: "Super Leads" }).click();
    await page.getByRole("button", { name: "Gestionar columnas" }).click();
    const drawer = page.locator("[data-crm-drawer]");
    await expect(drawer.getByRole("heading", { name: "Columnas del tablero" })).toBeVisible();
    await expect(drawer.locator("[data-manage-column]")).toHaveCount(4);

    // Agregar
    await drawer.getByRole("textbox", { name: "Nombre de la columna" }).fill("Demo agendada");
    await drawer.getByRole("button", { name: "Agregar columna" }).click();
    await expect(drawer.locator("[data-manage-column]")).toHaveCount(5);
    expect(stagePatches[0].stages.at(-1)).toEqual({ label: "Demo agendada" });
    expect(stagePatches[0].stages[0]).toEqual({ id: "contacted", label: "", status: "contacted" });
    await shot(page, "2-agregar-columna");

    // Renombrar
    await drawer.getByRole("button", { name: "Renombrar la columna Demo agendada" }).click();
    await drawer.getByRole("textbox", { name: "Nuevo nombre de Demo agendada" }).fill("Demo hecha");
    await drawer.getByRole("button", { name: "Guardar" }).click();
    await expect(drawer.getByText("Demo hecha")).toBeVisible();
    await shot(page, "3-renombrar-columna");

    // Reordenar: sube la nueva dos lugares
    await drawer.getByRole("button", { name: "Subir la columna Demo hecha" }).click();
    await expect(drawer.locator("[data-manage-column]").nth(3)).toContainText("Demo hecha");
    await drawer.getByRole("button", { name: "Subir la columna Demo hecha" }).click();
    await expect(drawer.locator("[data-manage-column]").nth(2)).toContainText("Demo hecha");
    await shot(page, "4-reordenar-columnas");
    await page.keyboard.press("Escape");
    await expect(headings(page)).toHaveText(["Contactado", "Respondido", "Demo hecha", "Seguimiento", "Ganado"]);

    // Eliminar una con contactos: bloqueado con mensaje claro
    await page.getByRole("button", { name: "Gestionar columnas" }).click();
    await drawer.getByRole("button", { name: "Eliminar la columna Respondido" }).click();
    await expect(drawer.locator("[data-columns-error]")).toContainText('No se puede eliminar "Respondido": tiene contactos');
    await expect(drawer.locator("[data-manage-column]")).toHaveCount(5);
    await shot(page, "5-eliminar-bloqueado");

    // Eliminar una vacía
    await drawer.getByRole("button", { name: "Eliminar la columna Demo hecha" }).click();
    await expect(drawer.locator("[data-manage-column]")).toHaveCount(4);
    await expect(drawer.locator("[data-columns-error]")).toHaveCount(0);
  });

  test("arrastrar a una columna propia manda { column } y a una con etapa también", async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 900 });
    const { patches, lists } = await mockBoards(page);
    lists[0].columns = [...defaults(), { id: "cdemo", label: "Demo" }];
    await page.goto("/crm");
    await page.getByRole("tab", { name: "Super Leads" }).click();
    await expect(headings(page)).toHaveText(["Contactado", "Respondido", "Seguimiento", "Ganado", "Demo"]);
    await expect(page.locator('[data-stage-column="cdemo"] [data-contact-id="lead00000000001"]')).toBeVisible();
    await page.locator('[data-stage-column="contacted"] [data-contact-id="lead00000000002"]').dragTo(page.locator('[data-stage-column="cdemo"]'));
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toEqual({ id: "lead00000000002", body: { column: "cdemo" } });
    await page.locator('[data-stage-column="replied"] [data-contact-id="lead00000000003"]').dragTo(page.locator('[data-stage-column="won"]'));
    await expect.poll(() => patches.length).toBe(2);
    expect(patches[1]).toEqual({ id: "lead00000000003", body: { column: "won" } });
    await shot(page, "6-kanban-columna-propia");
  });
});
