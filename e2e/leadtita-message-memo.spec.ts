import { expect, test, type Page } from "@playwright/test";

// Conversación larga (24 pares, tarjetas con 25 filas): una actualización de progreso o la respuesta no debe re-renderizar
// los mensajes que no cambiaron. Sesión y API simuladas: nada toca PocketBase ni cobra.
const user = { id: "message-memo-e2e", email: "memo@example.com", name: "Memo", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const PAIRS = 24;
const ROWS = 25;
const base = { category: "Restaurante", address: "Calle 123", location: "", phone: "+541130553064", whatsapp: "", email: "hola@example.com", website: "https://example.com", social_profiles: "" };
const lead = (batch: number, index: number) => ({ ...base, id: `b${String(batch).padStart(2, "0")}l${String(index).padStart(2, "0")}aaaaaaaaa`.slice(0, 15), name: `Negocio ${batch}-${index} Sociedad Anónima`, enrichment: index % 2 ? "ok" : "", pain_points: index % 3 ? "Sin web;Pocas fotos" : "" });
const batchLeads = (batch: number) => Array.from({ length: ROWS }, (_, index) => lead(batch, index));
// Tarjeta de confirmación pendiente al final de la conversación (token con vencimiento lejano: queda confirmable al restaurar).
const CARD_TOKEN = `${Buffer.from(JSON.stringify({ exp: 4102444800000 })).toString("base64url")}.sig`;
const CARD_MESSAGE_ID = 1000;
const buildMessages = (pairs: number) => [...Array.from({ length: pairs }, (_, pair) => {
  const rows = batchLeads(pair);
  return [
    { id: pair * 2 + 1, role: "user", content: `Buscame negocios del rubro ${pair}`, at: 1 },
    {
      id: pair * 2 + 2, role: "assistant", at: 2,
      content: `Listo, encontré **${ROWS}** negocios.\n\n- Primer punto del resumen número ${pair}\n- Segundo punto con más texto para que la burbuja ocupe varias líneas en pantalla\n- Tercer punto`,
      actions: [{ type: "batch_result", kind: "search_businesses", batchId: `batch${pair}`, count: ROWS, charged: 8, tags: ["Restaurante"], preview: rows.map(({ id, name, phone, whatsapp, email, social_profiles }) => ({ id, name, phone, whatsapp, email, socialProfiles: social_profiles })) }],
    },
  ];
}).flat(), { id: CARD_MESSAGE_ID, role: "assistant", at: 3, content: "Puedo guardar esta nota.", actions: [{ type: "pending_change", token: CARD_TOKEN, change: { kind: "add_note", leadName: "Negocio 0-0", data: { notes: "Nota de prueba" }, extra: {} } }] }];

async function mockApi(page: Page) {
  await page.addInitScript(({ user, messages }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Larga", updatedAt: Date.now(), messages }] }));
    // Respuesta del chat en streaming controlada por el test: window.__chat.push(frame SSE) / window.__chat.close().
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== "/api/lead-suite/chat" || (init?.method ?? "GET") !== "POST") return originalFetch(input, init);
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
      const encoder = new TextEncoder();
      (window as unknown as { __chat: unknown }).__chat = { push: (frame: string) => controller.enqueue(encoder.encode(frame)), close: () => controller.close() };
      return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    };
  }, { user, messages: buildMessages(PAIRS) });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "POST") {
      if (url.pathname.startsWith("/api/leadtita/conversations")) return json({ ok: true });
      return json({ error: "blocked_in_e2e" }, 403);
    }
    if (url.pathname === "/api/auth/me") return json({ user });
    if (url.pathname === "/api/account/profile") return json({ profile: { serviceOffering: "saas de reservas" } });
    if (url.pathname === "/api/subscriptions") return json({ subscription: null });
    if (url.pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (url.pathname === "/api/leads") {
      const batch = Number(url.searchParams.get("batchId")?.replace("batch", ""));
      return json({ leads: Number.isInteger(batch) ? batchLeads(batch) : [] });
    }
    if (url.pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "Larga", updatedAt: 1 }] });
    if (url.pathname === "/api/lead-suite/leads" || url.pathname === "/api/lead-suite/chat/message-models" || url.pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
}

/** Cuenta los componentes de función que renderizaron en cada commit de React (hook de DevTools mínimo, solo en dev). */
function installRenderCounter(page: Page) {
  return page.addInitScript(() => {
    const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number; __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown };
    w.__renders = {};
    w.__ids = [];
    w.__commits = 0;
    type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; memoizedProps?: unknown; type?: { displayName?: string; name?: string; render?: { name?: string }; type?: { name?: string } } | string | null };
    const nameOf = (fiber: Fiber) => {
      const type = fiber.type;
      if (!type || typeof type === "string") return "";
      return type.displayName || type.name || type.render?.name || type.type?.name || "";
    };
    const visit = (fiber: Fiber | null) => {
      for (let node = fiber; node; node = node.sibling) {
        const prev = node.alternate;
        const isComponent = node.tag === 0 || node.tag === 11 || node.tag === 15;
        if (prev && isComponent && (node.flags & 1) === 1) {
          const name = nameOf(node);
          if (name) w.__renders[name] = (w.__renders[name] ?? 0) + 1;
          const props = node.memoizedProps as { message?: { id?: number }; lead?: { id?: string } } | undefined;
          if (name === "ChatMessageItem") w.__ids.push(`msg${props?.message?.id}`);
          if (name === "LeadRow") w.__ids.push(`lead${props?.lead?.id}`);
        }
        // Subárbol saltado por bailout: el hijo es el mismo fiber que en el commit anterior.
        if (node.child && (!prev || node.child !== prev.child)) visit(node.child);
      }
    };
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      checkDCE: () => undefined,
      onCommitFiberUnmount: () => undefined,
      onPostCommitFiberRoot: () => undefined,
      onCommitFiberRoot: (_id: number, root: { current: Fiber }) => { w.__commits += 1; visit(root.current.child); },
    };
  });
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

async function openLong(page: Page) {
  await installRenderCounter(page);
  await mockApi(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/leadtita");
  await expect(page.locator(".ls-chat__result")).toHaveCount(PAIRS);
  await expect(page.locator(".ls-chat__result-rows").first()).toBeVisible();
  // Las tarjetas cargan sus filas completas al montar y crecen: esperar a que el alto del log se estabilice.
  let last = -1;
  await expect.poll(async () => { const height = await page.locator(".ls-chat__log").evaluate((el) => el.scrollHeight); const stable = height === last; last = height; return stable; }, { intervals: [700] }).toBe(true);
}

const resetCounter = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
  w.__renders = {};
  w.__ids = [];
  w.__commits = 0;
});
const readCounter = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
  return { renders: { ...w.__renders }, ids: [...w.__ids] };
});

test("PROGRESO Y RESPUESTA EN CONVERSACIÓN LARGA: los mensajes que no cambiaron no se re-renderizan", async ({ page }) => {
  await openLong(page);
  await page.getByLabel("Mensaje", { exact: true }).fill("Otra búsqueda");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page.waitForFunction(() => Boolean((window as unknown as { __chat?: unknown }).__chat));
  await expect(page.locator(".ls-chat__typing")).toBeVisible();
  await page.waitForTimeout(500);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));

  // Una actualización = un frame SSE; se mide hasta que el texto está pintado (2 rAF).
  const update = async (name: string, chunk: string, probe: string) => {
    await page.evaluate(() => {
      const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
      w.__renders = {};
      w.__ids = [];
      w.__commits = 0;
    });
    const before = await metrics();
    const ms = await page.evaluate(async ({ chunk, probe }) => {
      const start = performance.now();
      (window as unknown as { __chat: { push: (frame: string) => void } }).__chat.push(chunk);
      await new Promise<void>((resolve) => {
        const check = () => (document.querySelector(".ls-chat__tool-progress-active")?.textContent?.includes(probe) ? resolve() : requestAnimationFrame(check));
        check();
      });
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return performance.now() - start;
    }, { chunk, probe });
    await page.waitForTimeout(150);
    const after = await metrics();
    const result = await page.evaluate(() => {
      const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
      return { renders: { ...w.__renders }, commits: w.__commits, ids: [...w.__ids] };
    });
    const total = Object.values(result.renders).reduce((sum, count) => sum + count, 0);
    const summary = { name, ms: Math.round(ms), scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000), taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000), commits: result.commits, componentRenders: total, chatMessageItem: result.renders.ChatMessageItem ?? 0, leadRow: result.renders.LeadRow ?? 0, leadSuiteChat: result.renders.LeadSuiteChat ?? 0, ids: result.ids };
    console.log("MEMO_PERF", JSON.stringify(summary));
    return summary;
  };

  const updates = [
    await update("progress-start", frame("progress", { type: "tool_started", id: "t1", name: "search", label: "Buscando negocios" }), "Buscando negocios"),
    await update("progress-done", frame("progress", { type: "tool_succeeded", id: "t1", name: "search", label: "Negocios encontrados" }), "Negocios encontrados"),
    await update("progress-next", frame("progress", { type: "tool_started", id: "t2", name: "analyze", label: "Analizando resultados" }), "Analizando resultados"),
  ];
  for (const item of updates) {
    expect(item.chatMessageItem, `${item.name}: mensajes re-renderizados (${item.ids.join(",")})`).toBe(0);
    expect(item.leadRow, `${item.name}: filas re-renderizadas`).toBe(0);
  }

  // Respuesta: el mensaje nuevo se monta, los anteriores no se re-renderizan.
  await page.evaluate(() => {
    const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
    w.__renders = {};
    w.__ids = [];
    w.__commits = 0;
  });
  const before = await metrics();
  const replyMs = await page.evaluate(async (chunk) => {
    const start = performance.now();
    const w = window as unknown as { __chat: { push: (frame: string) => void; close: () => void } };
    w.__chat.push(chunk);
    w.__chat.close();
    await new Promise<void>((resolve) => {
      const check = () => (Array.from(document.querySelectorAll(".ls-chat__md")).at(-1)?.textContent?.includes("Respuesta nueva del asistente.") ? resolve() : requestAnimationFrame(check));
      check();
    });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return performance.now() - start;
  }, frame("complete", { reply: "Respuesta nueva del asistente.", actions: [] }));
  await page.waitForTimeout(300);
  const after = await metrics();
  const reply = await page.evaluate(() => {
    const w = window as unknown as { __renders: Record<string, number>; __ids: string[]; __commits: number };
    return { renders: { ...w.__renders }, commits: w.__commits, ids: [...w.__ids] };
  });
  console.log("MEMO_PERF", JSON.stringify({ name: "reply", ms: Math.round(replyMs), scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000), taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000), commits: reply.commits, componentRenders: Object.values(reply.renders).reduce((sum, count) => sum + count, 0), chatMessageItem: reply.renders.ChatMessageItem ?? 0, leadRow: reply.renders.LeadRow ?? 0, leadSuiteChat: reply.renders.LeadSuiteChat ?? 0, ids: reply.ids }));
  await expect(page.getByText("Respuesta nueva del asistente.")).toBeAttached();
  expect(reply.renders.ChatMessageItem ?? 0, `respuesta: mensajes anteriores re-renderizados (${reply.ids.join(",")})`).toBe(0);
  expect(reply.renders.LeadRow ?? 0, "respuesta: filas re-renderizadas").toBe(0);
});

test("UNA TARJETA Y UNA FILA: solo se re-renderizan el mensaje y la fila que cambian", async ({ page }) => {
  await openLong(page);
  // Cancelar la tarjeta pendiente: cambia solo ese mensaje (y se agrega una respuesta nueva).
  const card = page.locator(".ls-chat__action", { hasText: "Nota de prueba" });
  await expect(card).toBeVisible();
  await resetCounter(page);
  await card.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByText("No hice cambios.", { exact: false })).toBeAttached();
  await page.waitForTimeout(300);
  const cancelled = await readCounter(page);
  console.log("MEMO_PERF", JSON.stringify({ name: "cancel-card", ...cancelled }));
  expect(cancelled.renders.ChatMessageItem ?? 0, "cancelar: el mensaje de la tarjeta se re-renderiza").toBeGreaterThan(0);
  expect([...new Set(cancelled.ids.filter((id) => id.startsWith("msg")))], "cancelar: solo el mensaje de la tarjeta").toEqual([`msg${CARD_MESSAGE_ID}`]);
  expect(cancelled.renders.LeadRow ?? 0, "cancelar: ninguna fila").toBe(0);

  // Guardar un lead (la API de e2e responde 403): solo cambian el mensaje de su tarjeta y esa fila.
  const row = page.locator(".ls-chat__result").last().locator(".ls-chat__result-rows > li").first();
  const rowName = (await row.locator("strong").first().textContent()) ?? "";
  await resetCounter(page);
  await row.locator('[data-slot="save"]').click();
  await expect(row.locator('[data-slot="save"]')).toBeEnabled();
  await page.waitForTimeout(300);
  const saved = await readCounter(page);
  console.log("MEMO_PERF", JSON.stringify({ name: "save-lead", rowName, ...saved }));
  const messages = [...new Set(saved.ids.filter((id) => id.startsWith("msg")))];
  const rows = [...new Set(saved.ids.filter((id) => id.startsWith("lead")))];
  expect(messages, "guardar: un solo mensaje").toHaveLength(1);
  expect(rows, "guardar: una sola fila").toHaveLength(1);
});
