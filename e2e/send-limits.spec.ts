import { expect, test, type Page, type Route } from "@playwright/test";

// Topes de envío (dueño): "/teams" > Miembros > "Topes de envío". Todo /api/* de la pantalla se simula: nada llega al PocketBase de producción.
// Las rutas reales se prueban solo por su bloqueo sin sesión (401), sin escribir datos.

const user = { id: "own-1", email: "owner@example.com", name: "Dueña", credits: 900, role: "user", kind: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const members = [
  { id: "m0", userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", monthlyCap: 0, spentThisMonth: 0, active: true },
  { id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", monthlyCap: 0, spentThisMonth: 0, active: true },
];
const overview = {
  accounts: { gmail: { dailyCap: 0, sentToday: 3 }, whatsapp: { dailyCap: 25, sentToday: 12 } },
  sellers: [{ id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", active: true, caps: { gmail: { daily: 0, monthly: 0 }, whatsapp: { daily: 10, monthly: 100 } }, usage: { gmail: { today: 1, month: 5 }, whatsapp: { today: 4, month: 40 } } }],
};

async function mockApi(page: Page, role: "owner" | "admin") {
  const patches: unknown[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/auth/me") return json(route, { user, memberships: [] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: "b1" });
    if (pathname === "/api/teams" && request.method() === "GET") return json(route, { business: { id: "b1", name: "Loruppa" }, role, actorId: "own-1", members, invites: [], sellerChannels: { gmail: false, whatsapp: false } });
    if (pathname === "/api/teams/send-limits" && request.method() === "GET") return json(route, overview);
    if (pathname === "/api/teams/send-limits" && request.method() === "PATCH") { patches.push(JSON.parse(request.postData() ?? "{}")); return json(route, { ok: true }); }
    return json(route, {});
  });
  return patches;
}

test("CONFIGURAR TOPES DE ENVÍO POR NÚMERO / CUENTA: el dueño fija el máximo diario de un número", async ({ page }) => {
  const patches = await mockApi(page, "owner");
  await page.goto("/teams");
  const panel = page.getByRole("region", { name: "Topes de envío" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("12 enviados hoy en total");
  const whatsapp = panel.locator("form").filter({ hasText: "WhatsApp del negocio" });
  const cap = whatsapp.getByLabel("Máximo por día");
  await expect(cap).toHaveValue("25");
  await cap.fill("40");
  await whatsapp.getByRole("button", { name: "Guardar" }).click();
  await expect.poll(() => patches).toEqual([{ account: { whatsapp: 40 } }]);
});

test("CONFIGURAR TOPES DE ENVÍO POR VENDEDOR: el dueño fija tope diario y mensual de un vendedor", async ({ page }) => {
  const patches = await mockApi(page, "owner");
  await page.goto("/teams");
  const panel = page.getByRole("region", { name: "Topes de envío" });
  const ana = panel.getByRole("listitem", { name: "Ana Pérez" });
  await expect(ana).toContainText("Hoy 4 · Este mes 40");
  const gmail = ana.getByRole("group", { name: "Gmail" });
  await gmail.getByLabel("Por día").fill("5");
  await gmail.getByLabel("Por mes").fill("50");
  await ana.getByRole("button", { name: "Guardar" }).click();
  await expect.poll(() => patches).toEqual([{ member: { id: "m1", gmail: { daily: 5, monthly: 50 }, whatsapp: { daily: 10, monthly: 100 } } }]);
});

test("TOPES DE ENVÍO: un admin no ve el panel de topes (solo el dueño los configura)", async ({ page }) => {
  await mockApi(page, "admin");
  await page.goto("/teams");
  await expect(page.getByRole("heading", { name: "Cuentas de envío de vendedores" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Topes de envío" })).toHaveCount(0);
});

test("TOPES DE ENVÍO: la API de topes exige sesión", async ({ request }) => {
  expect((await request.get("/api/teams/send-limits")).status()).toBe(401);
  const patch = await request.patch("/api/teams/send-limits", { data: { account: { gmail: 1 } } });
  expect(patch.status()).toBe(401);
});
