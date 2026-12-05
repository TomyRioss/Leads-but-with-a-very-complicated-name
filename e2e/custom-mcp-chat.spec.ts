import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

const user = { id: "custom-chat-e2e", email: "custom-chat@example.com", name: "MCP", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const proposalId = "a12345678901234";
const remoteAction = {
  type: "custom_mcp_proposal",
  proposalId,
  serverName: "Demo MCP",
  operation: "send_notice",
  arguments: { email: "hello@example.com", message: "Hi from Leadta" },
};

/** Used operations show as a collapsed row; open it to read the data sent and the server's answer. */
async function expandUsage(card: Locator) {
  const toggle = card.getByRole("button", { expanded: false });
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(card.getByRole("button", { expanded: true })).toHaveCount(1);
}

async function mockChat(page: Page, confirmReply: (route: Route) => Promise<void>, permission = "ask", action: Record<string, unknown> = remoteAction) {
  const calls: Record<string, unknown>[] = [];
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
      calls.push(request.postDataJSON() as Record<string, unknown>);
      const toolName = "mcp_ez36rqbn3xup5qe_get_qr_e9d6e700";
      const progress = calls.length === 1 ? ["tool_started", "tool_succeeded"].map((type) => `event: progress
data: ${JSON.stringify({ type, id: "call1", name: toolName, label: "Operación externa «Obtener QR»…", detail: "Requiere tu confirmación" })}

`).join("") : "";
      const body = `${progress}event: complete\ndata: ${JSON.stringify(calls.length === 1 ? { reply: "Revisa la operación antes de enviarla.", actions: [action] } : { reply: "Demo MCP confirmó el aviso. Link: https://loruppa.com/argentina." })}\n\n`;
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body });
    }
    if (pathname === "/api/lead-suite/chat/custom-mcp/confirm" && method === "POST") return confirmReply(route);
    if (pathname.startsWith("/api/leadtita/conversations")) return json(method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "custom-chat@example.com", files: [], features: { drive: true, gmail: true } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  // "Peligro" is never restored from storage: pick it in the menu (the ack key skips its warning).
  if (permission === "danger") {
    await page.getByRole("button", { name: /^Permisos:/ }).click();
    await page.getByRole("menuitem", { name: /Peligro/ }).click();
  }
  await page.getByRole("textbox", { name: "Mensaje" }).fill("Usa el servidor Demo MCP para enviar un aviso");
  await page.getByRole("textbox", { name: "Mensaje" }).press("Enter");
  await expect.poll(() => calls.length).toBe(1);
  const card = page.getByRole("article", { name: "Operación de servidor externo" });
  await expect(card).toBeVisible();
  await expect(card.getByText("Demo MCP")).toBeVisible();
  if (action.operation === "send_notice") {
    await expect(card.getByText("Enviar notice")).toBeVisible();
    await expect(card.getByText("send_notice")).toHaveCount(0);
    // Auto-run modes may already show the collapsed row; the sent data is only inline while pending.
    if (permission === "ask") await expect(card.getByText("hello@example.com")).toBeVisible();
  }
  await expect(card.locator("pre")).toHaveCount(0);
  return { calls, card };
}

test("Omitir ejecuta solo un MCP no sensible y Leadtita sigue con el resultado", async ({ page }) => {
  let confirmCount = 0;
  const { calls } = await mockChat(page, async (route) => {
    confirmCount += 1;
    return route.fulfill({ status: 200, json: { result: "ok https://loruppa.com/demo", isError: false } });
  }, "skip", { ...remoteAction, sensitive: false });
  await expect.poll(() => confirmCount).toBe(1);
  await expect.poll(() => calls.length).toBe(2);
});

test("Peligro ejecuta solo incluso un MCP sensible", async ({ page }) => {
  let confirmCount = 0;
  await mockChat(page, async (route) => {
    confirmCount += 1;
    return route.fulfill({ status: 200, json: { result: "ok", isError: false } });
  }, "danger", { ...remoteAction, sensitive: true });
  await expect.poll(() => confirmCount).toBe(1);
});

test("Leadtita muestra URLs sueltas como links clickeables", async ({ page }) => {
  await mockChat(page, async (route) => route.fulfill({ status: 200, json: { result: "ok", isError: false } }));
  await page.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(page.getByRole("link", { name: "https://loruppa.com/argentina" })).toHaveAttribute("href", "https://loruppa.com/argentina");
});

test("MCP externo siempre pide confirmación y muestra la respuesta como texto plano", async ({ page }) => {
  let confirmCount = 0;
  let confirmedBody: Record<string, unknown> | undefined;
  const { card, calls } = await mockChat(page, async (route) => {
    confirmCount += 1;
    confirmedBody = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 200, json: { result: "<img src=x onerror=alert(1)> completed", isError: false } });
  });
  expect(confirmCount).toBe(0);
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect.poll(() => confirmCount).toBe(1);
  expect(confirmedBody).toEqual({ proposalId, conversationId: calls[0].conversationId });
  expect(confirmedBody).not.toHaveProperty("arguments");
  await expandUsage(card);
  await expect(card.getByText("El servidor respondió")).toBeVisible();
  await expect(card.getByText("<img src=x onerror=alert(1)> completed")).toBeVisible();
  await expect(card.locator("img")).toHaveCount(0);
  // Leadtita continues on its own with the result, sent as a hidden user turn.
  await expect.poll(() => calls.length).toBe(2);
  const sent = calls[1].messages as { role: string; content: string }[];
  expect(sent.at(-1)?.role).toBe("user");
  expect(sent.at(-1)?.content).toContain("[Resultado de Demo MCP.send_notice]");
  expect(sent.at(-1)?.content).toContain("completed");
  await expect(page.getByText("Demo MCP confirmó el aviso.", { exact: false })).toBeVisible();
  await expect(page.getByText("[Resultado de Demo MCP.send_notice]")).toHaveCount(0);
});

test("Omitir muestra la tarjeta en un MCP sensible y cancelar no lo ejecuta", async ({ page }) => {
  let confirmCount = 0;
  const { card } = await mockChat(page, async (route) => {
    confirmCount += 1;
    return route.fulfill({ status: 200, json: { result: "should not run", isError: false } });
  }, "skip", { ...remoteAction, sensitive: true });
  await card.getByRole("button", { name: "No ejecutar" }).click();
  await expect(card.getByText("No se ejecutó la operación.")).toBeVisible();
  expect(confirmCount).toBe(0);
});

test("respuesta MCP marcada como error se muestra como error y no se reintenta", async ({ page }) => {
  let confirmCount = 0;
  const { card } = await mockChat(page, async (route) => {
    confirmCount += 1;
    return route.fulfill({ status: 200, json: { result: "Remote validation failed", isError: true } });
  });
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect.poll(() => confirmCount).toBe(1);
  await expandUsage(card);
  await expect(card.getByText("El servidor rechazó la operación")).toBeVisible();
  await expect(card.getByRole("button", { name: "Enviar y ejecutar" })).toHaveCount(0);
  await expect(card.getByText("Remote validation failed")).toBeVisible();
});

test("MCP externo con esquema inválido muestra el error con el nombre del MCP", async ({ page }) => {
  await page.addInitScript((userId) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
  }, user.id);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: failure\ndata: ${JSON.stringify({ code: "mcp_schema", servers: "Loruppa" })}\n\n` });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return route.fulfill({ json: method === "GET" ? { conversations: [] } : { ok: true } });
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/businesses") return route.fulfill({ json: { businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: method === "GET" ? 404 : 403, json: {} });
  });
  await page.goto("/leadtita");
  await page.getByRole("textbox", { name: "Mensaje" }).fill("Creá el catálogo en Loruppa");
  await page.getByRole("textbox", { name: "Mensaje" }).press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Un MCP externo (Loruppa) envió herramientas inválidas" })).toBeVisible();
});

test("MCP externo muestra datos y respuesta en lenguaje natural, sin JSON ni nombres técnicos", async ({ page }) => {
  const toolName = "mcp_ez36rqbn3xup5qe_get_qr_e9d6e700";
  const { card } = await mockChat(page, async (route) => route.fulfill({ status: 200, json: { result: JSON.stringify({ url: "https://loruppa.com/qr.png", mimeType: "image/png" }), isError: false } }), "ask", {
    ...remoteAction,
    operation: "get_qr",
    arguments: { target: { userId: "abcdefghijklmnop1234567890" } },
  });
  await expect(card.getByText("Obtener QR")).toBeVisible();
  await expect(card.getByText("get_qr")).toHaveCount(0);
  await expect(card.getByText("Usuario", { exact: true })).toBeVisible();
  await expect(card.getByText("abcdef…7890")).toBeVisible();
  await expect(card.getByText(/[{}"]/)).toHaveCount(0);
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expandUsage(card);
  await expect(card.getByText("El servidor respondió")).toBeVisible();
  await expect(card.getByRole("link", { name: "https://loruppa.com/qr.png" })).toHaveAttribute("href", "https://loruppa.com/qr.png");
  await expect(card.getByRole("img", { name: "Imagen enviada por el servidor" })).toHaveAttribute("src", "https://loruppa.com/qr.png");
  await expect(card.getByText("mimeType")).toHaveCount(0);
  await expect(card.getByText(/[{}"]/)).toHaveCount(0);
  await expect(page.getByText(toolName)).toHaveCount(0);
  await expect(page.getByText("Operación externa «Obtener QR»: listo.")).toBeVisible();
});

test("la respuesta de un MCP externo queda colapsada por defecto y se despliega con el botón", async ({ page }) => {
  const { card } = await mockChat(page, async (route) => route.fulfill({ status: 200, json: { result: "Respuesta larga del servidor con 40 campos", isError: false } }));
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  const toggle = card.getByRole("button", { name: /Demo MCP/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("Demo MCP");
  await expect(toggle).toContainText("Enviar notice");
  await expect(card.getByText("Respuesta larga del servidor con 40 campos")).toHaveCount(0);
  await expect(card.getByText("Datos que se enviarán")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Enviar y ejecutar" })).toHaveCount(0);
  // Keyboard: Enter opens, Space closes.
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(card.getByText("Respuesta larga del servidor con 40 campos")).toBeVisible();
  await expect(card.getByText("Datos que se enviarán")).toBeVisible();
  await expect(card.getByText("hello@example.com")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByText("Respuesta larga del servidor con 40 campos")).toHaveCount(0);
});

test("una propuesta pendiente de confirmar no se colapsa", async ({ page }) => {
  const { card } = await mockChat(page, async (route) => route.fulfill({ status: 200, json: { result: "ok", isError: false } }));
  await expect(card.getByText("Datos que se enviarán")).toBeVisible();
  await expect(card.getByText("hello@example.com")).toBeVisible();
  await expect(card.getByRole("button", { name: "Enviar y ejecutar" })).toBeVisible();
  await expect(card.getByRole("button", { expanded: false })).toHaveCount(0);
});
