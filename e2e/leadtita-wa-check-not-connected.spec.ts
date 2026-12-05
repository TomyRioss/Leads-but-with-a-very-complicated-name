import { expect, test, type Page } from "@playwright/test";

// Verificar números en la tarjeta de lotes de Leadtita: sin WhatsApp conectado la API responde 409 tipado (whatsapp_not_connected) y la UI
// pide conectarlo (con enlace a /integraciones, sin reintentos); 503 sigue siendo "no disponible, probá en un rato".
// Sesión y API simuladas en el navegador: ningún request toca PocketBase ni el worker.
const user = { id: "wa-check-e2e", email: "wa-check@example.com", name: "WA", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const batchId = "batch1";
const ids = ["aaaaaaaaaaaaaa1", "aaaaaaaaaaaaaa2"];
const apiLeads = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, category: "Cafetería", address: "Calle 1", location: "Calle 1", phone: "+541143129229", email: "", website: "", saved: false }));
const preview = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, phone: "+541143129229", whatsapp: "", email: "", socialProfiles: "" }));
const messages = [
  { id: 1, role: "user", content: "Buscame cafeterías", at: 1 },
  { id: 2, role: "assistant", content: "Listo.", at: 2, actions: [{ type: "batch_result", kind: "search", batchId, count: 2, charged: 0, tags: [], preview }] },
];

async function mockApi(page: Page, whatsapp: { status: number; body: unknown }) {
  const calls: string[] = [];
  await page.addInitScript(({ user, messages }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "WA", updatedAt: Date.now(), messages }] }));
  }, { user, messages });
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "POST") {
      if (pathname === "/api/lead-suite/leads/whatsapp") { calls.push(pathname); return json(whatsapp.body, whatsapp.status); }
      if (pathname.startsWith("/api/leadtita/conversations")) return json({ ok: true });
      return json({ error: "blocked_in_e2e" }, 403);
    }
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/leads") return json({ leads: apiLeads });
    if (pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "WA", updatedAt: 1 }] });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
  return calls;
}

async function verify(page: Page) {
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await card.locator(".ls-chat__result-actions").getByRole("button", { name: "Acciones" }).click();
  await page.getByRole("menu", { name: "Acciones" }).getByRole("menuitem", { name: "Verificar números" }).click();
  return card;
}

test("sin WhatsApp conectado (409): pide conectarlo con enlace y no ofrece reintentar", async ({ page }) => {
  const calls = await mockApi(page, { status: 409, body: { error: "whatsapp_not_connected" } });
  const card = await verify(page);
  const status = card.locator(".ls-chat__result-status");
  await expect(status).toContainText("Conectá WhatsApp para verificar números");
  await expect(status).not.toContainText("Prueba de nuevo");
  const link = status.getByRole("link", { name: "Conectar WhatsApp" });
  await expect(link).toHaveAttribute("href", /\/integraciones$/);
  await card.screenshot({ path: "C:/Users/Pc/AppData/Local/Temp/claude/s/569200292204/scratchpad/wa-check-not-connected.png" });
  // Sin reintentos inútiles: la acción queda deshabilitada y no hay otra llamada.
  await card.locator(".ls-chat__result-actions").getByRole("button", { name: "Acciones" }).click();
  await expect(page.getByRole("menu", { name: "Acciones" }).getByRole("menuitem", { name: "Verificar números" })).toBeDisabled();
  expect(calls).toHaveLength(1);
});

test("worker caído (503): sigue el aviso de 'no disponible' sin enlace de conexión", async ({ page }) => {
  await mockApi(page, { status: 503, body: { error: "whatsapp_check_unavailable" } });
  const card = await verify(page);
  const status = card.locator(".ls-chat__result-status");
  await expect(status).toContainText("La verificación de WhatsApp no está disponible ahora");
  await expect(status.getByRole("link")).toHaveCount(0);
});
