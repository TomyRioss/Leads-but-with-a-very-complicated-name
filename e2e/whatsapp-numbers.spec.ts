import { expect, test, type Page, type Route } from "@playwright/test";

// Varios números de WhatsApp. Sin sesión se prueba el bloqueo de cada endpoint nuevo (nada se escribe);
// con sesión, todo /api/* se simula en el navegador: nada llega a PocketBase ni al worker de producción.

const user = { id: "num-e2e", email: "num@example.com", name: "Num", credits: 50, role: "user", access: "trial", trialEndsAt: "2026-12-03T03:00:00.000Z" };
const SHOTS = "playwright-report/whatsapp-numbers";

type Item = { id: string; kind: "personal" | "business"; label: string; phone: string; status: string; sentThisMonth: number; queued: number; canManage: boolean; usable: boolean; isDefault: boolean };
const item = (over: Partial<Item> & Pick<Item, "id" | "kind">): Item => ({ label: "", phone: "", status: "disconnected", sentThisMonth: 0, queued: 0, canManage: true, usable: true, isDefault: false, ...over });

const OWNER_NUMBERS: Item[] = [
  item({ id: "nb1", kind: "business", phone: "5491155550001", status: "connected", sentThisMonth: 12, isDefault: true }),
  item({ id: "nb2", kind: "business", phone: "5491155550002", status: "connected" }),
  item({ id: "np1", kind: "personal", phone: "5491155550003", status: "connected" }),
  item({ id: "np2", kind: "personal", status: "disconnected" }),
];
const SELLER_NUMBERS: Item[] = [
  item({ id: "nb1", kind: "business", phone: "•••• 0001", status: "connected", canManage: false, usable: false }),
  item({ id: "sp1", kind: "personal", phone: "5491155550009", status: "connected", isDefault: true }),
];

/** Mock de /api/*: `numbers` = lo que devuelve la lista; `calls` registra cada POST a /numbers. */
async function mockApi(page: Page, numbers: Item[], flags: { canAddBusiness: boolean; role: string }) {
  const calls: { path: string; body: unknown }[] = [];
  let current = numbers.map((entry) => ({ ...entry }));
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/oauth/grants") return json(route, { items: [] });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/integrations/whatsapp/numbers" && request.method() === "GET") {
      return json(route, { configured: true, persisted: true, role: flags.role, numbers: current, canAddBusiness: flags.canAddBusiness, canAddPersonal: true, limits: { business: 5, personal: 3 } });
    }
    if (pathname === "/api/integrations/whatsapp/numbers" && request.method() === "POST") {
      const body = request.postDataJSON() as { kind: "personal" | "business" };
      calls.push({ path: pathname, body });
      current = [...current, item({ id: "nnew", kind: body.kind })];
      return json(route, { id: "nnew", kind: body.kind, label: "" }, 201);
    }
    const action = pathname.match(/^\/api\/integrations\/whatsapp\/numbers\/([^/]+)\/([^/]+)$/);
    if (action) {
      calls.push({ path: pathname, body: request.method() === "POST" ? request.postData() : null });
      if (action[2] === "status") return json(route, { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
      if (action[2] === "default") current = current.map((entry) => ({ ...entry, isDefault: entry.id === action[1] }));
      if (action[2] === "disconnect") current = current.map((entry) => (entry.id === action[1] ? { ...entry, status: "disconnected", phone: "" } : entry));
      return json(route, action[2] === "default" ? { ok: true, defaultId: action[1] } : { status: "disconnected" });
    }
    return json(route, { error: "not_found" }, 404);
  });
  return calls;
}

test.describe("sin sesión", () => {
  test("VARIOS NÚMEROS DE WHATSAPP: GET y POST /numbers responden 401", async ({ request }) => {
    expect((await request.get("/api/integrations/whatsapp/numbers")).status()).toBe(401);
    expect((await request.post("/api/integrations/whatsapp/numbers", { data: { kind: "personal" } })).status()).toBe(401);
  });

  test("VARIOS NÚMEROS DE WHATSAPP: estado y acciones de un número responden 401", async ({ request }) => {
    expect((await request.get("/api/integrations/whatsapp/numbers/abc123/status")).status()).toBe(401);
    for (const action of ["connect", "pairing-code", "default", "disconnect", "remove"]) {
      const response = await request.post(`/api/integrations/whatsapp/numbers/abc123/${action}`, { data: { phone: "5491155550000" } });
      expect(response.status(), action).toBe(401);
    }
  });

  test("VARIOS NÚMEROS DE WHATSAPP: una acción inexistente responde 404", async ({ request }) => {
    expect((await request.post("/api/integrations/whatsapp/numbers/abc123/explotar")).status()).toBe(404);
  });
});

test("VARIOS NÚMEROS DE WHATSAPP: dueño ve personales y de negocio con tipo, estado y predeterminado", async ({ page }) => {
  await mockApi(page, OWNER_NUMBERS, { canAddBusiness: true, role: "owner" });
  await page.goto("/integraciones");
  const card = page.getByTestId("wa-numbers");
  await expect(card.getByRole("heading", { name: "Números de WhatsApp" })).toBeVisible();
  await expect(card.getByTestId("wa-number-list").getByRole("listitem")).toHaveCount(4);
  const first = card.getByTestId("wa-number-nb1");
  await expect(first).toContainText("Negocio");
  await expect(first).toContainText("Conectado");
  await expect(first).toContainText("Predeterminado");
  await expect(card.getByTestId("wa-number-np1")).toContainText("Personal");
  await expect(card.getByTestId("wa-number-np2")).toContainText("Sin vincular");
  await card.screenshot({ path: `${SHOTS}/owner-list.png` });
});

test("VARIOS NÚMEROS DE WHATSAPP: marcar como predeterminado cambia el número de envío", async ({ page }) => {
  const calls = await mockApi(page, OWNER_NUMBERS, { canAddBusiness: true, role: "owner" });
  await page.goto("/integraciones");
  const card = page.getByTestId("wa-numbers");
  await expect(card.getByTestId("wa-default-nb1")).toHaveCount(0); // el predeterminado no ofrece el botón
  await card.getByTestId("wa-default-np1").click();
  await expect(card.getByTestId("wa-number-np1")).toHaveAttribute("data-default", "true");
  await expect(card.getByTestId("wa-number-nb1")).toHaveAttribute("data-default", "false");
  expect(calls.some((call) => call.path.endsWith("/numbers/np1/default"))).toBe(true);
  await card.screenshot({ path: `${SHOTS}/default-changed.png` });
});

test("VARIOS NÚMEROS DE WHATSAPP: agregar número de negocio crea el registro y abre la vinculación", async ({ page }) => {
  const calls = await mockApi(page, OWNER_NUMBERS, { canAddBusiness: true, role: "owner" });
  await page.goto("/integraciones");
  const card = page.getByTestId("wa-numbers");
  await card.getByTestId("wa-add").click();
  await expect(card.getByTestId("wa-add-personal")).toBeVisible();
  await card.screenshot({ path: `${SHOTS}/add-choice.png` });
  await card.getByTestId("wa-add-business").click();
  await expect(card.getByTestId("wa-number-nnew")).toBeVisible();
  expect(calls.find((call) => call.path === "/api/integrations/whatsapp/numbers")?.body).toEqual({ kind: "business" });
  // El flujo de vinculación existente (QR / código) queda abierto para el número nuevo.
  await expect(card.getByTestId("wa-number-nnew").getByRole("button", { name: /Conectar WhatsApp|Obtener código/ })).toBeVisible();
  await card.screenshot({ path: `${SHOTS}/add-linking.png` });
});

test("VARIOS NÚMEROS DE WHATSAPP: desconectar pide confirmación y deja el número sin vincular", async ({ page }) => {
  const calls = await mockApi(page, OWNER_NUMBERS, { canAddBusiness: true, role: "owner" });
  await page.goto("/integraciones");
  const card = page.getByTestId("wa-numbers");
  await card.getByTestId("wa-disconnect-np1").click();
  await expect(card.getByRole("button", { name: "Sí, desconectar" })).toBeVisible();
  expect(calls.some((call) => call.path.endsWith("/disconnect"))).toBe(false);
  await card.screenshot({ path: `${SHOTS}/disconnect-confirm.png` });
  await card.getByRole("button", { name: "Sí, desconectar" }).click();
  await expect(card.getByTestId("wa-number-np1")).toContainText("Sin vincular");
  expect(calls.some((call) => call.path.endsWith("/numbers/np1/disconnect"))).toBe(true);
});

test("VARIOS NÚMEROS DE WHATSAPP: el vendedor no agrega ni administra números del negocio", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, SELLER_NUMBERS, { canAddBusiness: false, role: "seller" });
  await page.goto("/integraciones");
  const card = page.getByTestId("wa-numbers");
  await expect(card.getByTestId("wa-number-nb1")).toContainText("•••• 0001");
  await expect(card.getByTestId("wa-number-nb1")).toContainText("El dueño no habilitó este número para vendedores.");
  await expect(card.getByTestId("wa-disconnect-nb1")).toHaveCount(0);
  await expect(card.getByTestId("wa-default-nb1")).toHaveCount(0);
  await expect(card.getByTestId("wa-disconnect-sp1")).toBeVisible();
  await card.getByTestId("wa-add").click();
  await expect(card.getByTestId("wa-add-personal")).toBeVisible();
  await expect(card.getByTestId("wa-add-business")).toHaveCount(0);
  await card.screenshot({ path: `${SHOTS}/seller-mobile.png` });
});

test("VARIOS NÚMEROS DE WHATSAPP: si la lista no carga queda la tarjeta de un solo número", async ({ page }) => {
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/integrations/whatsapp/status") return route.fulfill({ json: { configured: true, status: "disconnected", qrDataUrl: null, phone: null, sentThisMonth: 0, monthlyLimit: 100, queued: 0 } });
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  await page.goto("/integraciones");
  await expect(page.locator("section.wa-card")).toBeVisible();
});
