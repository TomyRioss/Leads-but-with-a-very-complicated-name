import { expect, test, type Page } from "@playwright/test";

// Chat de Leadtita con una conversación larga (tarjetas de resultados con 25 filas): teclear no debe re-renderizar el log
// y la respuesta no debe mover el scroll si la persona leyó más arriba. Sesión y API simuladas: nada toca PocketBase ni cobra.
const user = { id: "typing-scroll-e2e", email: "typing@example.com", name: "Typing", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const PAIRS = 24;
const SCROLL_PAIRS = 8;
const ROWS = 25;
const base = { category: "Restaurante", address: "Calle 123", location: "", phone: "+541130553064", whatsapp: "", email: "hola@example.com", website: "https://example.com", social_profiles: "" };
const lead = (batch: number, index: number) => ({ ...base, id: `b${String(batch).padStart(2, "0")}l${String(index).padStart(2, "0")}aaaaaaaaa`.slice(0, 15), name: `Negocio ${batch}-${index} Sociedad Anónima`, enrichment: index % 2 ? "ok" : "", pain_points: index % 3 ? "Sin web;Pocas fotos" : "" });
const batchLeads = (batch: number) => Array.from({ length: ROWS }, (_, index) => lead(batch, index));
const buildMessages = (pairs: number) => Array.from({ length: pairs }, (_, pair) => {
  const rows = batchLeads(pair);
  return [
    { id: pair * 2 + 1, role: "user", content: `Buscame negocios del rubro ${pair}`, at: 1 },
    {
      id: pair * 2 + 2, role: "assistant", at: 2,
      content: `Listo, encontré **${ROWS}** negocios.\n\n- Primer punto del resumen número ${pair}\n- Segundo punto con más texto para que la burbuja ocupe varias líneas en pantalla\n- Tercer punto`,
      actions: [{ type: "batch_result", kind: "search_businesses", batchId: `batch${pair}`, count: ROWS, charged: 8, tags: ["Restaurante"], preview: rows.map(({ id, name, phone, whatsapp, email, social_profiles }) => ({ id, name, phone, whatsapp, email, socialProfiles: social_profiles })) }],
    },
  ];
}).flat();

async function mockApi(page: Page, pairs = PAIRS) {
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
  }, { user, messages: buildMessages(pairs) });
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

/** Cuenta componentes de función que renderizaron en cada commit de React (hook de DevTools mínimo, solo en dev). */
function installRenderCounter(page: Page) {
  return page.addInitScript(() => {
    const w = window as unknown as { __renders: Record<string, number>; __tops: Record<string, number>; __commits: number; __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown };
    w.__renders = {};
    w.__tops = {};
    w.__commits = 0;
    const nameOf = (fiber: { type?: { displayName?: string; name?: string; render?: { name?: string }; type?: { name?: string } } | string | null }) => {
      const type = fiber.type;
      if (!type || typeof type === "string") return "";
      return type.displayName || type.name || type.render?.name || type.type?.name || "";
    };
    type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; type?: never };
    // `__renders`: todos los componentes que renderizaron; `__tops`: los que renderizaron sin que su padre lo hiciera (origen del update).
    const visit = (fiber: Fiber | null, parentRendered: boolean) => {
      for (let node = fiber; node; node = node.sibling) {
        const prev = node.alternate;
        const isComponent = node.tag === 0 || node.tag === 11 || node.tag === 15;
        const rendered = Boolean(prev) && isComponent && (node.flags & 1) === 1;
        if (rendered) {
          const name = nameOf(node as never);
          if (name) {
            w.__renders[name] = (w.__renders[name] ?? 0) + 1;
            if (!parentRendered) { w.__tops[name] = (w.__tops[name] ?? 0) + 1; }
          }
        }
        // Subárbol saltado por bailout: el hijo es el mismo fiber que en el commit anterior.
        if (node.child && (!prev || node.child !== prev.child)) visit(node.child, parentRendered || rendered);
      }
    };
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      checkDCE: () => undefined,
      onCommitFiberUnmount: () => undefined,
      onPostCommitFiberRoot: () => undefined,
      onCommitFiberRoot: (_id: number, root: { current: Fiber }) => { w.__commits += 1; visit(root.current.child, false); },
    };
  });
}

test("TECLEAR EN CONVERSACIÓN LARGA: el log no se re-renderiza y cada tecla pinta rápido", async ({ page }) => {
  await installRenderCounter(page);
  await mockApi(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/leadtita");
  const input = page.getByLabel("Mensaje", { exact: true });
  await expect(page.locator(".ls-chat__result")).toHaveCount(PAIRS);
  await expect(page.locator(".ls-chat__result-rows").first()).toBeVisible();
  await input.click();
  // Calentamiento: primera tecla (cambia draftHasText y habilita "Enviar").
  await page.keyboard.type("hola", { delay: 20 });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const w = window as unknown as { __renders: Record<string, number>; __tops: Record<string, number>; __commits: number; __keyMs: number[] };
    w.__renders = {};
    w.__tops = {};
    w.__commits = 0;
    w.__keyMs = [];
    const channel = new MessageChannel();
    let start = 0;
    channel.port1.onmessage = () => { w.__keyMs.push(performance.now() - start); };
    document.addEventListener("keydown", () => {
      start = performance.now();
      requestAnimationFrame(() => channel.port2.postMessage(0));
    }, true);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));
  const m0 = await metrics();
  const text = " necesito leads de peluquerías en Córdoba con teléfono y correo";
  await page.keyboard.type(text, { delay: 40 });
  await page.waitForTimeout(300);
  const m1 = await metrics();
  const perKey = (name: string) => Math.round(((m1[name] - m0[name]) * 1000) / 63 * 100) / 100;
  console.log("CDP_PER_KEY_MS", JSON.stringify({ layout: perKey("LayoutDuration"), style: perKey("RecalcStyleDuration"), script: perKey("ScriptDuration"), task: perKey("TaskDuration"), layouts: Math.round((m1.LayoutCount - m0.LayoutCount) / 63 * 10) / 10, nodes: m1.Nodes }));
  const result = await page.evaluate(() => {
    const w = window as unknown as { __renders: Record<string, number>; __tops: Record<string, number>; __commits: number; __keyMs: number[] };
    const sorted = [...w.__keyMs].sort((a, b) => a - b);
    return { renders: w.__renders, tops: w.__tops, commits: w.__commits, n: sorted.length, p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * 0.95)], max: sorted[sorted.length - 1] };
  });
  console.log("TYPING_PERF", JSON.stringify(result));
  await expect(input).toHaveValue(`hola${text}`);
  // Teclear texto plano no debe re-renderizar el componente raíz ni el log (ningún commit de LeadSuiteChat).
  expect(result.renders.LeadSuiteChat ?? 0).toBe(0);
  expect(result.n).toBeGreaterThanOrEqual(50);
  expect(result.p95).toBeLessThan(80);
});

async function scrollState(page: Page) {
  return page.locator(".ls-chat__log").evaluate((el) => ({ top: el.scrollTop, gap: el.scrollHeight - el.scrollTop - el.clientHeight, scrolls: el.scrollHeight > el.clientHeight + 1 }));
}
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const push = (page: Page, text: string) => page.evaluate((chunk) => (window as unknown as { __chat: { push: (frame: string) => void } }).__chat.push(chunk), text);

async function openAndSend(page: Page) {
  await mockApi(page, SCROLL_PAIRS);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/leadtita");
  await expect(page.locator(".ls-chat__result")).toHaveCount(SCROLL_PAIRS);
  expect((await scrollState(page)).scrolls).toBe(true);
  // Las tarjetas cargan sus filas completas al montar y crecen: esperar a que el alto del log se estabilice.
  let last = -1;
  await expect.poll(async () => { const height = await page.locator(".ls-chat__log").evaluate((el) => el.scrollHeight); const stable = height === last; last = height; return stable; }, { intervals: [700] }).toBe(true);
  await page.getByLabel("Mensaje", { exact: true }).fill("Otra búsqueda");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page.waitForFunction(() => Boolean((window as unknown as { __chat?: unknown }).__chat));
  // El propio mensaje lleva al fondo.
  await expect.poll(async () => (await scrollState(page)).gap).toBeLessThan(80);
}

test("SCROLL: leyendo más arriba, el progreso y la respuesta no mueven el scroll y aparece 'Nuevos mensajes'", async ({ page }) => {
  await openAndSend(page);
  const log = page.locator(".ls-chat__log");
  await log.evaluate((el) => { el.scrollTo({ top: Math.max(0, el.scrollTop - 1500), behavior: "instant" }); });
  await page.waitForTimeout(200);
  const before = (await scrollState(page)).top;
  expect((await scrollState(page)).gap).toBeGreaterThan(300);
  // Progreso de herramientas, una actualización por vez, y luego la respuesta.
  await push(page, frame("progress", { type: "tool_started", id: "t1", name: "search", label: "Buscando negocios" }));
  await expect(page.getByText("Buscando negocios")).toBeAttached();
  await page.waitForTimeout(300);
  expect(Math.abs((await scrollState(page)).top - before)).toBeLessThanOrEqual(1);
  await push(page, frame("progress", { type: "tool_succeeded", id: "t1", name: "search", label: "Negocios encontrados" }));
  await push(page, frame("progress", { type: "tool_started", id: "t2", name: "analyze", label: "Analizando resultados" }));
  await page.waitForTimeout(300);
  expect(Math.abs((await scrollState(page)).top - before)).toBeLessThanOrEqual(1);
  await push(page, frame("complete", { reply: "Respuesta nueva del asistente.", actions: [] }));
  await page.evaluate(() => (window as unknown as { __chat: { close: () => void } }).__chat.close());
  await expect(page.getByText("Respuesta nueva del asistente.")).toBeAttached();
  await page.waitForTimeout(500);
  expect(Math.abs((await scrollState(page)).top - before)).toBeLessThanOrEqual(1);
  const jump = page.getByRole("button", { name: "Nuevos mensajes" });
  await expect(jump).toBeVisible();
  await jump.click();
  await expect.poll(async () => (await scrollState(page)).gap).toBeLessThan(5);
  await expect(jump).toBeHidden();
});

test("SCROLL: estando al fondo, el progreso y la respuesta siguen llevando al final", async ({ page }) => {
  await openAndSend(page);
  await push(page, frame("progress", { type: "tool_started", id: "t1", name: "search", label: "Buscando negocios" }));
  await expect(page.getByText("Buscando negocios")).toBeAttached();
  await expect.poll(async () => (await scrollState(page)).gap).toBeLessThan(80);
  await push(page, frame("progress", { type: "tool_succeeded", id: "t1", name: "search", label: "Negocios encontrados" }));
  await push(page, frame("complete", { reply: "Respuesta nueva del asistente.", actions: [] }));
  await page.evaluate(() => (window as unknown as { __chat: { close: () => void } }).__chat.close());
  await expect(page.getByText("Respuesta nueva del asistente.")).toBeAttached();
  await expect.poll(async () => (await scrollState(page)).gap).toBeLessThan(5);
  await expect(page.getByRole("button", { name: "Nuevos mensajes" })).toBeHidden();
});



test("SIDEBAR COLAPSADO: el marcador de arranque en <html> mantiene el rail de 72px y se quita al expandir", async ({ page }) => {
  await mockApi(page, 1);
  await page.addInitScript(() => localStorage.setItem("leadta.sideNavCollapsed", "1"));
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/leadtita");
  const nav = page.locator(".side-nav");
  await expect(nav).toBeVisible();
  expect(Math.round((await nav.boundingBox())!.width)).toBe(72);
  await expect(page.locator("html")).toHaveAttribute("data-side-nav-boot-collapsed", "");
  await nav.getByRole("button", { name: /expandir|ampliar|abrir|colapsar/i }).first().click();
  await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(248);
  await expect(page.locator("html")).not.toHaveAttribute("data-side-nav-boot-collapsed", "");
});
