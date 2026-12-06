import { expect, test } from "@playwright/test";

// Respuesta muy larga de Leadtita: se muestra completa y el siguiente mensaje la reenvía entera como historial
// (el servidor la acepta hasta MAX_CHAT_REPLY_CHARS = 1.000.000 de caracteres; antes rechazaba todo historial con una respuesta de más de 2000 caracteres).
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA.
const user = { id: "long-reply-e2e", email: "longreply@example.com", name: "Long", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const LONG_REPLY = `${"Tip comercial de prueba. ".repeat(39990)}FIN-LARGO`;

test("respuesta de 1M caracteres se muestra y vuelve completa en el historial", async ({ page }) => {
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/lead-suite/chat") {
      bodies.push(route.request().postDataJSON());
      const reply = bodies.length === 1 ? LONG_REPLY : "Listo";
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: complete\ndata: ${JSON.stringify({ reply, actions: [] })}\n\n` });
    }
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    if (path.startsWith("/api/leadtita/conversations")) return json({ ok: true });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  const input = page.getByRole("textbox", { name: "Mensaje" });
  await input.fill("Dame muchos tips");
  await input.press("Enter");
  await expect(page.getByText("FIN-LARGO")).toBeVisible();
  await input.fill("Gracias");
  await input.press("Enter");
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].messages.find((message) => message.role === "assistant")?.content).toBe(LONG_REPLY);
  await expect(page.getByText("No se pudo enviar el mensaje.")).toHaveCount(0);
});
