import { expect, test, type Page, type Route } from "@playwright/test";

// MCP externo y tarjetas en el chat de Leadtita: autoAllowed:false, varias propuestas auto en serie con un solo seguimiento,
// tope de cadena, errores de confirmación (unknown_outcome / forbidden / rate_limited) y estado que no pisa mensajes nuevos.
// Todo /api/* se simula en el navegador: nada llega a PocketBase de producción ni a la IA.

const user = { id: "mcp-safety-e2e", email: "mcp-safety@example.com", name: "MCP", credits: 500, role: "user", access: "ok", trialEndsAt: "" };
const proposal = (id: string, extra: Record<string, unknown> = {}) => ({ type: "custom_mcp_proposal", proposalId: id, serverName: "Demo MCP", operation: `op_${id}`, arguments: { note: id }, ...extra });
const pending = (token: string, extra: Record<string, unknown> = {}) => ({ type: "pending_change", token, change: { kind: "update_status", leadName: "Café Central", data: { status: "replied" }, extra: {}, ...extra } });

type ChatBody = { messages: { role: string; content: string; hidden?: boolean }[] };
type Complete = Record<string, unknown>;

async function openChat(page: Page, permission: "ask" | "skip" | "danger", options: {
  chat: (call: number, body: ChatBody) => Complete;
  mcpConfirm?: (route: Route, proposalId: string) => Promise<void>;
  confirm?: (route: Route) => Promise<void>;
  send?: boolean;
}) {
  const chatCalls: ChatBody[] = [];
  const mcpConfirms: string[] = [];
  const mcpBodies: Record<string, unknown>[] = [];
  const confirms: Record<string, unknown>[] = [];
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
      const body = request.postDataJSON() as ChatBody;
      chatCalls.push(body);
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify(options.chat(chatCalls.length, body))}\n\n` });
    }
    if (pathname === "/api/lead-suite/chat/custom-mcp/confirm" && method === "POST") {
      const mcpBody = request.postDataJSON() as { proposalId: string };
      const { proposalId } = mcpBody;
      mcpBodies.push(mcpBody);
      mcpConfirms.push(proposalId);
      return options.mcpConfirm ? options.mcpConfirm(route, proposalId) : json({ result: `ok ${proposalId}`, isError: false });
    }
    if (pathname === "/api/lead-suite/chat/confirm" && method === "POST") {
      confirms.push(request.postDataJSON() as Record<string, unknown>);
      return options.confirm ? options.confirm(route) : json({ result: { leadName: "Lead", summary: {} } });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "mcp-safety@example.com", files: [], features: { drive: true, gmail: true } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  if (permission === "danger") {
    await page.getByRole("button", { name: /^Permisos:/ }).click();
    await page.getByRole("menuitem", { name: /Peligro/ }).click();
  }
  const input = page.getByRole("textbox", { name: "Mensaje" });
  if (options.send !== false) {
    await input.fill("Usa el servidor Demo MCP");
    await input.press("Enter");
    await expect.poll(() => chatCalls.length).toBeGreaterThanOrEqual(1);
  }
  return { chatCalls, mcpConfirms, mcpBodies, confirms, input };
}

const cards = (page: Page) => page.getByRole("article", { name: "Operación de servidor externo" });

test("PELIGRO: pending_change con autoAllowed:false muestra la tarjeta y no se confirma sola", async ({ page }) => {
  const { confirms } = await openChat(page, "danger", { chat: () => ({ reply: "Revisa el cambio.", actions: [pending("tok-tainted", { autoAllowed: false })] }) });
  await expect(page.locator("button.ls-chat__action-primary")).toBeVisible();
  await page.waitForTimeout(800);
  expect(confirms).toHaveLength(0);
});

test("PELIGRO: una tarjeta sin autoAllowed:false sigue corriendo sola", async ({ page }) => {
  const { confirms } = await openChat(page, "danger", { chat: () => ({ reply: "Listo.", actions: [pending("tok-clean")] }) });
  await expect.poll(() => confirms.length).toBe(1);
  expect(confirms[0].auto).toBe("danger");
});

test("PELIGRO: MCP con autoAllowed:false muestra la tarjeta y no se ejecuta solo", async ({ page }) => {
  const { mcpConfirms, chatCalls } = await openChat(page, "danger", { chat: () => ({ reply: "Revisa la operación.", actions: [proposal("a1234567890123", { sensitive: true, autoAllowed: false })] }) });
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Enviar y ejecutar" })).toBeVisible();
  await page.waitForTimeout(800);
  expect(mcpConfirms).toHaveLength(0);
  expect(chatCalls).toHaveLength(1);
});

test("OMITIR: MCP no sensible con autoAllowed:false tampoco corre solo", async ({ page }) => {
  const { mcpConfirms } = await openChat(page, "skip", { chat: () => ({ reply: "Revisa la operación.", actions: [proposal("a1234567890123", { sensitive: false, autoAllowed: false })] }) });
  await expect(page.getByRole("button", { name: "Enviar y ejecutar" })).toBeVisible();
  await page.waitForTimeout(800);
  expect(mcpConfirms).toHaveLength(0);
});

test("PELIGRO: varias propuestas MCP corren en serie y mandan un solo seguimiento oculto", async ({ page }) => {
  const ids = ["a1234567890001", "a1234567890002", "a1234567890003"];
  let inFlight = 0;
  let maxInFlight = 0;
  const { chatCalls, mcpConfirms } = await openChat(page, "danger", {
    chat: (call) => call === 1 ? { reply: "Voy con las tres operaciones.", actions: ids.map((id) => proposal(id, { sensitive: true })) } : { reply: "Terminé las tres." },
    mcpConfirm: async (route, id) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 150));
      inFlight -= 1;
      return route.fulfill({ status: 200, json: { result: `resultado ${id} ${"x".repeat(3000)}`, isError: false } });
    },
  });
  await expect.poll(() => mcpConfirms.length).toBe(3);
  expect(mcpConfirms).toEqual(ids);
  await expect.poll(() => chatCalls.length).toBe(2);
  await expect(page.getByText("Terminé las tres.")).toBeVisible();
  await page.waitForTimeout(800);
  expect(chatCalls).toHaveLength(2);
  expect(maxInFlight).toBe(1);
  const last = chatCalls[1].messages.at(-1)!;
  expect(last.role).toBe("user");
  expect(last.hidden).toBe(true);
  for (const id of ids) expect(last.content).toContain(`[Resultado de Demo MCP.op_${id}]`);
  expect(last.content.endsWith("\n\nInterpretá este resultado para el usuario y seguí con su tarea.")).toBe(true);
  expect(last.content.length).toBeLessThanOrEqual(500_000);
  // Used operations stay collapsed: three rows, no raw answers in the chat.
  await expect(cards(page).getByRole("button", { expanded: false })).toHaveCount(3);
  await expect(cards(page).getByText("Datos que se enviarán")).toHaveCount(0);
});

test("un resultado MCP grande pasa entero y el seguimiento va oculto", async ({ page }) => {
  const { chatCalls } = await openChat(page, "ask", {
    chat: (call) => call === 1 ? { reply: "Revisa la operación.", actions: [proposal("a1234567890001")] } : { reply: "Listo." },
    mcpConfirm: (route) => route.fulfill({ status: 200, json: { result: "Z".repeat(200_000), isError: false } }),
  });
  await page.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect.poll(() => chatCalls.length).toBe(2);
  const last = chatCalls[1].messages.at(-1)!;
  expect(last.hidden).toBe(true);
  expect(last.content.match(/Z/g)?.length).toBe(200_000);
  expect(last.content).not.toContain("[truncated");
});

test("un resultado MCP sobre el tope se corta con un aviso explícito para el modelo", async ({ page }) => {
  const { chatCalls } = await openChat(page, "ask", {
    chat: (call) => call === 1 ? { reply: "Revisa la operación.", actions: [proposal("a1234567890001")] } : { reply: "Listo." },
    mcpConfirm: (route) => route.fulfill({ status: 200, json: { result: "Z".repeat(700_000), isError: false } }),
  });
  await page.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect.poll(() => chatCalls.length).toBe(2);
  const last = chatCalls[1].messages.at(-1)!;
  expect(last.hidden).toBe(true);
  expect(last.content.length).toBeLessThanOrEqual(500_000);
  expect(last.content.match(/Z/g)!.length).toBeGreaterThan(240_000);
  expect(last.content).toMatch(/\[truncated: showing the first \d+ of 700000 characters\./);
  expect(last.content.endsWith("\n\nInterpretá este resultado para el usuario y seguí con su tarea.")).toBe(true);
});

test("unknown_outcome: avisa que puede haberse aplicado, sin reintento ni seguimiento", async ({ page }) => {
  const { chatCalls, mcpConfirms } = await openChat(page, "ask", {
    chat: () => ({ reply: "Revisa la operación.", actions: [proposal("a1234567890001")] }),
    mcpConfirm: (route) => route.fulfill({ status: 502, json: { error: "unknown_outcome" } }),
  });
  const card = cards(page);
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(card.getByRole("alert")).toContainText("Puede haberse aplicado; no reintentes");
  await expect(card.getByRole("button", { name: /Enviar y ejecutar|Reintentar/ })).toHaveCount(0);
  await expect(card.getByText("La propuesta venció")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(mcpConfirms).toHaveLength(1);
  expect(chatCalls).toHaveLength(1);
});

test("response_too_large: avisa que la herramienta corrió pero su salida no entró, sin reintento, y se lo cuenta al modelo", async ({ page }) => {
  const { chatCalls, mcpConfirms } = await openChat(page, "ask", {
    chat: (call) => call === 1 ? { reply: "Revisa la operación.", actions: [proposal("a1234567890001")] } : { reply: "Probemos con una consulta más acotada." },
    mcpConfirm: (route) => route.fulfill({ status: 413, json: { error: "response_too_large" } }),
  });
  const card = cards(page);
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(card.getByRole("alert")).toContainText("demasiado grande para traerla");
  await expect(card.getByRole("alert")).not.toContainText("Puede haberse aplicado");
  await expect(card.getByRole("button", { name: /Enviar y ejecutar|Reintentar/ })).toHaveCount(0);
  await expect.poll(() => chatCalls.length).toBe(2);
  const last = chatCalls[1].messages.at(-1)!;
  expect(last.hidden).toBe(true);
  expect(last.content).toContain("[Resultado de Demo MCP.op_a1234567890001 (error)]");
  expect(last.content).toContain("superó el límite de 16 MiB");
  expect(last.content).toContain("consulta más acotada");
  expect(mcpConfirms).toHaveLength(1);
});

test("forbidden y rate_limited muestran mensajes claros; solo rate_limited permite reintentar", async ({ page }) => {
  let attempt = 0;
  await openChat(page, "ask", {
    chat: () => ({ reply: "Revisa.", actions: [proposal("a1234567890001"), proposal("a1234567890002")] }),
    mcpConfirm: (route, id) => {
      if (id === "a1234567890001") return route.fulfill({ status: 403, json: { error: "forbidden" } });
      attempt += 1;
      return attempt === 1 ? route.fulfill({ status: 429, json: { error: "rate_limited" } }) : route.fulfill({ status: 200, json: { result: "ok", isError: false } });
    },
  });
  const first = cards(page).nth(0);
  const second = cards(page).nth(1);
  await first.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(first.getByRole("alert")).toContainText("No tienes permiso");
  await expect(first.getByRole("button", { name: /Enviar y ejecutar|Reintentar/ })).toHaveCount(0);
  await second.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(second.getByRole("alert")).toContainText("Reintenta en un minuto");
  await second.getByRole("button", { name: "Reintentar" }).click();
  await second.getByRole("button", { expanded: false }).click();
  await expect(second.getByText("El servidor respondió")).toBeVisible();
});

test("tope de cadena: con chainDepth >= chainLimit no se auto-confirma nada y se avisa de los servidores omitidos", async ({ page }) => {
  const { chatCalls, mcpConfirms, confirms } = await openChat(page, "danger", {
    chat: () => ({ reply: "Sigo con otra operación.", actions: [proposal("a1234567890001", { sensitive: true }), pending("tok-clean")], chainDepth: 3, chainLimit: 3, customMcpSkipped: ["Loruppa"] }),
  });
  await expect(page.getByRole("button", { name: "Enviar y ejecutar" })).toBeVisible();
  await expect(page.getByText("No pude usar estos servidores externos en esta respuesta: Loruppa")).toBeVisible();
  await page.waitForTimeout(800);
  expect(mcpConfirms).toHaveLength(0);
  expect(confirms).toHaveLength(0);
  expect(chatCalls).toHaveLength(1);
});

test("por debajo del tope de cadena el MCP sigue auto-ejecutándose", async ({ page }) => {
  const { mcpConfirms } = await openChat(page, "danger", {
    chat: (call) => call === 1 ? { reply: "Voy.", actions: [proposal("a1234567890001", { sensitive: true })], chainDepth: 2, chainLimit: 3 } : { reply: "Fin.", chainDepth: 3, chainLimit: 3 },
  });
  await expect.poll(() => mcpConfirms.length).toBe(1);
});

test("el resultado del MCP no pisa mensajes escritos mientras la confirmación estaba en curso", async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { chatCalls, input } = await openChat(page, "ask", {
    chat: (call) => call === 1 ? { reply: "Revisa la operación.", actions: [proposal("a1234567890001")] } : { reply: `Respuesta ${call}.` },
    mcpConfirm: async (route) => { await gate; return route.fulfill({ status: 200, json: { result: "resultado tardío", isError: false } }); },
  });
  const card = cards(page);
  await card.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect(card.getByText("Ejecutando la operación…")).toBeVisible();
  await input.fill("Mensaje nuevo mientras espero");
  await input.press("Enter");
  await expect(page.getByText("Respuesta 2.")).toBeVisible();
  release();
  await card.getByRole("button", { expanded: false }).click();
  await expect(card.getByText("resultado tardío")).toBeVisible();
  await expect.poll(() => chatCalls.length).toBe(3);
  await expect(page.getByText("Respuesta 3.")).toBeVisible();
  await expect(page.getByText("Mensaje nuevo mientras espero")).toBeVisible();
  await expect(page.getByText("Respuesta 2.")).toBeVisible();
  await expect(card.getByText("resultado tardío")).toBeVisible();
});

test("auto-ejecución MCP manda auto:true al confirmar; el clic manual no", async ({ page }) => {
  const auto = await openChat(page, "danger", {
    chat: (call) => call === 1 ? { reply: "Voy.", actions: [proposal("a1234567890001", { sensitive: true })] } : { reply: "Fin." },
  });
  await expect.poll(() => auto.mcpBodies.length).toBe(1);
  expect(auto.mcpBodies[0]).toMatchObject({ proposalId: "a1234567890001", auto: true });
});

test("clic manual en una propuesta MCP no manda auto", async ({ page }) => {
  const { mcpBodies } = await openChat(page, "ask", {
    chat: (call) => call === 1 ? { reply: "Revisa.", actions: [proposal("a1234567890001")] } : { reply: "Fin." },
  });
  await page.getByRole("button", { name: "Enviar y ejecutar" }).click();
  await expect.poll(() => mcpBodies.length).toBe(1);
  expect(mcpBodies[0]).toEqual({ proposalId: "a1234567890001", conversationId: expect.any(String) });
});

test("el servidor rechaza la auto-ejecución (409 needs_confirmation): la propuesta no corre y el clic manual la ejecuta", async ({ page }) => {
  const { mcpBodies, chatCalls } = await openChat(page, "danger", {
    chat: (call) => call === 1 ? { reply: "Voy.", actions: [proposal("a1234567890001", { sensitive: true })] } : { reply: "Fin." },
    mcpConfirm: (route) => {
      const body = route.request().postDataJSON() as { auto?: boolean };
      return body.auto ? route.fulfill({ status: 409, json: { error: "needs_confirmation" } }) : route.fulfill({ status: 200, json: { result: "ok", isError: false } });
    },
  });
  const card = cards(page);
  await expect(card.getByRole("alert")).toBeVisible();
  expect(mcpBodies).toHaveLength(1);
  expect(mcpBodies[0].auto).toBe(true);
  await page.waitForTimeout(500);
  expect(chatCalls).toHaveLength(1);
  await card.getByRole("button", { name: "Reintentar" }).click();
  await card.getByRole("button", { expanded: false }).click();
  await expect(card.getByText("El servidor respondió")).toBeVisible();
  expect(mcpBodies).toHaveLength(2);
  expect(mcpBodies[1].auto).toBeUndefined();
});
