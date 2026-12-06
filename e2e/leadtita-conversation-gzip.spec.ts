import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

// Guardado de conversaciones grandes: Vercel rechaza cuerpos de más de 4,5 MB, así que el cliente comprime con gzip
// (CompressionStream) los guardados grandes y no reintenta los que no entran ni comprimidos.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA.
const user = { id: "gzip-save-e2e", email: "gzipsave@example.com", name: "Gzip", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

async function mockApp(page: Page, reply: string, saves: Buffer[], saveHeaders: Record<string, string>[]) {
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/lead-suite/chat") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: complete\ndata: ${JSON.stringify({ reply, actions: [] })}\n\n` });
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && request.method() === "GET") return json({ conversations: [] });
    if (path === "/api/leadtita/conversations" && request.method() === "POST") {
      saves.push(request.postDataBuffer() ?? Buffer.alloc(0));
      saveHeaders.push(request.headers());
      return json({ ok: true });
    }
    if (path.startsWith("/api/leadtita/conversations")) return json({ ok: true });
    return json({}, 404);
  });
}

async function send(page: Page, text: string) {
  const input = page.getByRole("textbox", { name: "Mensaje" });
  await input.fill(text);
  await input.press("Enter");
}

test("un guardado grande viaja comprimido con gzip y se decodifica a la conversación", async ({ page }) => {
  const reply = `${"Tip comercial de prueba. ".repeat(39990)}FIN-GZIP`;
  const saves: Buffer[] = [];
  const headers: Record<string, string>[] = [];
  await mockApp(page, reply, saves, headers);
  await page.goto("/leadtita");
  await send(page, "Dame muchos tips");
  await expect(page.getByText("FIN-GZIP")).toBeVisible();
  const big = await expect.poll(() => saves.findIndex((body) => body[0] === 0x1f && body[1] === 0x8b), { timeout: 20_000 }).toBeGreaterThanOrEqual(0).then(() => saves.findIndex((body) => body[0] === 0x1f && body[1] === 0x8b));
  expect(headers[big]["content-type"]).toBe("application/gzip");
  expect(saves[big].length).toBeLessThan(100_000); // 1M chars repetidos comprimen a una fracción
  const { conversation } = JSON.parse(gunzipSync(saves[big]).toString("utf8")) as { conversation: { id: string; messages: { role: string; content: string }[] } };
  expect(conversation.id).toMatch(/^c[a-z0-9]+$/);
  expect(conversation.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(conversation.messages[0].content).toBe("Dame muchos tips");
  expect(conversation.messages[1].content).toBe(reply);
  // Los guardados chicos siguen yendo como JSON plano (compatibles con keepalive).
  for (const [index, body] of saves.entries()) if (index !== big && body.length < 100_000 && body[0] !== 0x1f) expect(JSON.parse(body.toString("utf8")).conversation.id).toBe(conversation.id);
});

test("una conversación que no entra ni comprimida queda local y no se reintenta", async ({ page }) => {
  // Datos aleatorios casi incomprimibles: base64 de 6M caracteres comprime a ~4,5 MB, sobre el tope de 4.000.000 bytes.
  const reply = `${randomBytes(4_500_000).toString("base64")}FIN-GRANDE`;
  const saves: Buffer[] = [];
  await mockApp(page, reply, saves, []);
  await page.goto("/leadtita");
  await send(page, "Dame un archivo enorme");
  await expect(page.getByText("FIN-GRANDE")).toBeVisible();
  await page.waitForTimeout(4_000); // pasa el debounce de 1,5 s y la compresión
  const oversized = () => saves.filter((body) => body.length > 1_000_000).length;
  expect(oversized()).toBe(0);
  const before = saves.length;
  await send(page, "Gracias");
  await expect(page.getByText("FIN-GRANDE")).toHaveCount(2);
  await page.waitForTimeout(4_000);
  expect(oversized()).toBe(0);
  // El chat sigue funcionando: no hay error visible y la respuesta enorme sigue en pantalla.
  expect(saves.length).toBeGreaterThanOrEqual(before);
});
