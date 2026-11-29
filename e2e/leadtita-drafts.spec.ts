import { expect, test, type Page, type Route } from "@playwright/test";

// Leadtita guarda las tarjetas de envío como propuestas: el payload trae proposalId (send_email → change.extra.proposalId;
// lotes → change.review[i].proposalId). La tarjeta del cliente debe seguir igual: revisar, confirmar y mostrar el resultado.
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni a la IA. Escrituras no simuladas: 403.

const user = { id: "drafts-e2e", email: "drafts@example.com", name: "Drafts", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const BATCH_TOKEN = "batch-token-e2e";
const SINGLE_TOKEN = "single-token-e2e";
const review = [
  { leadId: "lead1", leadName: "Pizzería Don Ugo", to: "hola@donugo.com", subject: "Más pedidos online", text: "Hola Don Ugo, te escribo por los pedidos.", proposalId: "prop-batch-1" },
  { leadId: "lead2", leadName: "Heladería Polar", to: "info@polar.com", subject: "Delivery en verano", text: "Hola Polar, vi sus reseñas de delivery.", proposalId: "prop-batch-2" },
];
const actions = [
  { type: "pending_change", token: BATCH_TOKEN, change: { kind: "send_email_batch", leadName: "", data: {}, extra: { count: 2, skipped: 0, preview: review.map((row) => `${row.leadName} · ${row.subject}`).join("\n") }, review } },
  { type: "pending_change", token: SINGLE_TOKEN, change: { kind: "send_email", leadName: "Café Central", data: {}, extra: { to: "contacto@cafecentral.com", subject: "Propuesta para Café Central", body: "Hola, les propongo una mejora.", proposalId: "prop-single-1" } } },
];

/** Simula /api/*; devuelve los cuerpos recibidos por /api/lead-suite/chat y /api/lead-suite/chat/confirm. */
async function mockApi(page: Page) {
  const calls = { chat: [] as Record<string, unknown>[], confirm: [] as Record<string, unknown>[] };
  await page.addInitScript((id) => {
    localStorage.setItem("leadta:leadtita-history-owner", id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-permission", "ask");
  }, user.id);
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      calls.chat.push(request.postDataJSON());
      const body = `event: complete\ndata: ${JSON.stringify({ reply: "Revisá y confirmá los envíos.", actions })}\n\n`;
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      calls.confirm.push(payload);
      const summary = payload.token === BATCH_TOKEN ? { delivered: 2, failed: 0, skipped: 0, charged: 0 } : { delivered: 1, charged: 0 };
      return json(route, { result: { leadName: payload.token === BATCH_TOKEN ? "" : "Café Central", summary } });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(route, method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "drafts@example.com", files: [], fullAccess: false, features: { drive: true, gmail: true, calendar: true } });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json(route, { items: [] });
    return json(route, {}, 404);
  });
  return calls;
}

test("PROPUESTAS DE LEADTITA: las tarjetas de envío con proposalId se revisan, confirman y muestran el resultado", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/leadtita");
  await page.getByLabel("Mensaje", { exact: true }).fill("Mandales un correo a mis leads");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect.poll(() => calls.chat.length).toBe(1);

  // Lote: los destinatarios de review (con proposalId) se dibujan igual que antes.
  const batch = page.getByRole("article", { name: "Enviar 2 correos" });
  await expect(batch).toBeVisible();
  await expect(batch.getByText("2 de 2 destinatarios")).toBeVisible();
  for (const row of review) {
    await expect(batch.getByText(row.leadName, { exact: true })).toBeVisible();
    await expect(batch.getByText(row.to, { exact: true })).toBeVisible();
    await expect(batch.getByRole("checkbox", { name: `Incluir a ${row.leadName} en el envío` })).toBeChecked();
  }
  await batch.getByRole("button", { name: "Enviar 2 mensajes" }).click();
  await expect(batch.getByText("Confirmado")).toBeVisible();
  await expect(page.getByText("Listo: envié 2 correos.", { exact: false })).toBeVisible();
  expect(calls.confirm[0]).toMatchObject({
    token: BATCH_TOKEN,
    review: review.map(({ leadId, subject, text }) => ({ leadId, subject, body: text })),
  });

  // Correo único: extra.proposalId no cambia los campos editables ni la confirmación.
  const single = page.getByRole("article", { name: "Enviar correo a Café Central" });
  await expect(single.getByLabel("Para")).toHaveValue("contacto@cafecentral.com");
  await expect(single.getByLabel("Asunto")).toHaveValue("Propuesta para Café Central");
  await single.getByRole("button", { name: "Confirmar" }).click();
  await expect(single.getByText("Confirmado")).toBeVisible();
  await expect(page.getByText("desde tu Gmail y lo registré en Lead Suite", { exact: false })).toBeVisible();
  expect(calls.confirm[1]).toMatchObject({
    token: SINGLE_TOKEN,
    edits: { to: "contacto@cafecentral.com", subject: "Propuesta para Café Central", body: "Hola, les propongo una mejora." },
  });
  expect(calls.confirm).toHaveLength(2);
});
