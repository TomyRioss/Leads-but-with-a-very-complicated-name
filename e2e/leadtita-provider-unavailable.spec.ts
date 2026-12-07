import { expect, test } from "@playwright/test";

// Producción 2026-12-07: la key de OpenRouter llegó a su límite (403) y el chat mostraba "No se pudo enviar el mensaje." genérico.
// El servidor ahora responde failure "ai_unavailable" y el chat muestra un aviso claro del servicio de IA.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA.
const user = { id: "provider-down-e2e", email: "providerdown@example.com", name: "Proveedor", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

test("proveedor de IA rechazado (ai_unavailable) muestra aviso de servicio y no el error genérico", async ({ page }) => {
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/lead-suite/chat") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: failure
data: ${JSON.stringify({ code: "ai_unavailable" })}

` });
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
  await input.fill("Respondé solamente OK");
  await input.press("Enter");
  await expect(page.getByText("El servicio de IA no está disponible en este momento. Prueba más tarde.").first()).toBeVisible();
  await expect(page.getByText("No se pudo enviar el mensaje.")).toHaveCount(0);
});
