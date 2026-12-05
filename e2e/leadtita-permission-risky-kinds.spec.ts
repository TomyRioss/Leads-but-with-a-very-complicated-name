import { expect, test, type Page, type Route } from "@playwright/test";

// "Omitir" corre solo las acciones de bajo riesgo: borrados, importaciones, filtros, perfil y top-ups siempre piden tarjeta.
// Una tarjeta marcada autoAllowed:false (turno con contenido no confiable) tampoco corre sola, ni en "Peligro".
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni a la IA.

const user = { id: "risky-e2e", email: "risky@example.com", name: "Riesgo", credits: 500, role: "user", access: "ok", trialEndsAt: "" };
const card = (token: string, kind: string, leadName: string, extra: Record<string, unknown> = {}, autoAllowed?: false) => ({ type: "pending_change", token, change: { kind, leadName, data: { status: "replied" }, extra, ...(autoAllowed === false ? { autoAllowed } : {}) } });

async function openChat(page: Page, permission: "skip" | "danger", actions: unknown[], confirm: (body: Record<string, unknown>, route: Route) => Promise<void>) {
  const confirmed: Record<string, unknown>[] = [];
  await page.addInitScript(({ userId, permission }) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-permission", permission);
    localStorage.setItem("leadta:leadtita-danger-ack", "1");
  }, { userId: user.id, permission });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify({ reply: "Preparé los cambios.", actions })}\n\n` });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      confirmed.push(body);
      return confirm(body, route);
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "risky@example.com", files: [], features: { drive: true, gmail: true } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  if (permission === "danger") {
    await page.getByRole("button", { name: /^Permisos:/ }).click();
    await page.getByRole("menuitem", { name: /Peligro/ }).click();
  }
  await page.getByRole("textbox", { name: "Mensaje" }).fill("Hacé los cambios");
  await page.getByRole("textbox", { name: "Mensaje" }).press("Enter");
  return confirmed;
}

const ok = (_body: Record<string, unknown>, route: Route) => route.fulfill({ status: 200, json: { result: { leadName: "Lead", summary: {} } } });

test("OMITIR: el cambio de estado corre solo y los borrados/importaciones/filtros/top-ups piden tarjeta", async ({ page }) => {
  const risky = ["delete_contact", "unsave_saved_leads", "update_commercial_profile", "filter_batch", "import_leads", "topup_batch"];
  const actions = [card("tok-safe", "update_status", "Café Central"), ...risky.map((kind) => card(`tok-${kind}`, kind, `Lead ${kind}`))];
  const confirmed = await openChat(page, "skip", actions, ok);
  await expect.poll(() => confirmed.length).toBeGreaterThan(0);
  await page.waitForTimeout(800);
  expect(confirmed.map((body) => body.token)).toEqual(["tok-safe"]);
  expect(confirmed[0].auto).toBe("skip");
  // Cada tarjeta riesgosa sigue esperando su "Confirmar".
  await expect(page.locator("button.ls-chat__action-primary")).toHaveCount(risky.length);
  await page.screenshot({ path: "test-results/leadtita-permission-risky-kinds.png" });
});

test("PELIGRO: una tarjeta con autoAllowed:false vuelve a la tarjeta Sí/No cuando el servidor lo exige", async ({ page }) => {
  const actions = [card("tok-tainted", "update_status", "Café Central", {}, false)];
  const confirmed = await openChat(page, "danger", actions, (body, route) => route.fulfill({ status: 409, json: { code: "needs_confirmation" } }));
  await page.waitForTimeout(800);
  // Si el cliente la intenta correr sola, el servidor responde 409 needs_confirmation y la tarjeta queda para confirmar a mano.
  expect(confirmed.every((body) => body.auto === "danger")).toBe(true);
  await expect(page.locator("button.ls-chat__action-primary")).toBeVisible();
});
