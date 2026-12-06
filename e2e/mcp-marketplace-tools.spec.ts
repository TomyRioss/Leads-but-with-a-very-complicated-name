import { expect, test, type Page } from "@playwright/test";

// /conectores/marketplace/[herramienta]: sección "Herramientas que suma a Leadtita".
// Conectada: herramientas reales (GET .../mcp-marketplace/[id]/tools); sin conectar: lista curada del catálogo.
// Todo /api está simulado: nada toca PocketBase ni proveedores externos.
const user = { id: "mt-e2e", email: "mt@example.com", name: "MT", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const business = { id: "bizmt0000000001", name: "Demo", domain: "", summary: "Demo", location: "BA", country: "Argentina", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-25T10:00:00.000Z", markets: [], businessTypes: [], channels: [], onboardingStep: "done" };

type Conn = { id: string; name: string; url: string; authMode: "oauth"; scope: "account" | "business"; canManage: boolean; enabled: boolean; status: "active" | "pending" | "expired" };
const conn = (over: Partial<Conn>): Conn => ({ id: "notionconn00001", name: "Notion", url: "https://mcp.notion.com/mcp", authMode: "oauth", scope: "account", canManage: true, enabled: true, status: "active", ...over });
type Tool = { name: string; description?: string; readOnly: boolean };
type ToolsReply = { status?: number; json: unknown };

async function setup(page: Page, opts: { connections?: Conn[]; reply?: (call: number, url: URL) => ToolsReply } = {}) {
  const calls: URL[] = [];
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business], activeId: business.id } }));
  await page.route("**/api/oauth/grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/integrations/custom-mcp", (route) => route.fulfill({ json: { hasActivePlan: true, connections: opts.connections ?? [], business: { id: business.id, name: business.name, canManage: true, hasActivePlan: true } } }));
  await page.route(/\/api\/integrations\/mcp-marketplace\/[a-z0-9]+\/tools\?/, (route) => {
    const url = new URL(route.request().url());
    calls.push(url);
    const reply = opts.reply?.(calls.length, url) ?? { json: { scope: url.searchParams.get("scope"), restricted: false, truncated: false, tools: [] } };
    return route.fulfill({ status: reply.status ?? 200, json: reply.json });
  });
  return { calls };
}

const ok = (scope: string, tools: Tool[], extra: Record<string, unknown> = {}): ToolsReply => ({ json: { scope, restricted: false, truncated: false, tools, ...extra } });
const REAL: Tool[] = [
  { name: "notion-search", description: "Search across the workspace and connected sources.", readOnly: true },
  { name: "notion-fetch", description: "Retrieves details about a page or database.", readOnly: true },
  { name: "notion-create-pages", description: "Creates one or more Notion pages with properties and content.", readOnly: false },
];
const shot = (page: Page, name: string, viewport: string) => process.env.MCP_SHOT ? page.screenshot({ path: process.env.MCP_SHOT.replace(".png", `-${name}-${viewport}.png`), fullPage: true }) : Promise.resolve(undefined);
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

for (const [viewport, size] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]] as const) {
  test.describe(viewport, () => {
    test.use({ viewport: size });

    test("HERRAMIENTAS MCP: sin conectar muestra la lista curada, separada en leer y modificar, y no consulta al servidor", async ({ page }) => {
      const { calls } = await setup(page);
      await page.goto("/conectores/marketplace/notion");
      const section = page.getByTestId("mcp-tools");
      await expect(section.getByRole("heading", { level: 2, name: "Herramientas que suma a Leadtita" })).toBeVisible();
      await expect(section).toHaveAttribute("data-mode", "reference");
      await expect(page.getByTestId("mcp-tools-read").getByRole("heading", { level: 3 })).toContainText("Solo consultan");
      await expect(page.getByTestId("mcp-tools-write").getByRole("heading", { level: 3 })).toContainText("Cambian datos");
      await expect(page.getByTestId("mcp-tools-read").getByTestId("mcp-tool-row").first()).toContainText("Buscar en Notion");
      await expect(page.getByTestId("mcp-tools-read").getByTestId("mcp-tool-row").first()).toContainText("Encuentra páginas");
      await expect(page.getByTestId("mcp-tools-reference-note")).toHaveText("Lista de referencia; al conectar se muestran las herramientas reales.");
      await expect(page.getByTestId("mcp-tools-read").getByTestId("mcp-badge-read").first()).toHaveText("Solo lectura");
      await expect(page.getByTestId("mcp-tools-write").getByTestId("mcp-badge-write").first()).toHaveText("Modifica datos");
      expect(calls).toHaveLength(0);
      await noOverflow(page);
      await shot(page, "tools-reference", viewport);
    });

    test("HERRAMIENTAS MCP: conectada lista las herramientas reales con badges y si Leadtita las ejecuta sola", async ({ page }) => {
      const { calls } = await setup(page, { connections: [conn({})], reply: () => ok("account", REAL) });
      await page.goto("/conectores/marketplace/notion");
      const section = page.getByTestId("mcp-tools");
      await expect(section).toHaveAttribute("data-mode", "connected");
      await expect(section.getByTestId("mcp-tool-row")).toHaveCount(3);
      await expect(section.getByTestId("mcp-tool-row").first()).toContainText("Buscar");
      await expect(section.getByTestId("mcp-tool-row").first()).toContainText("Search across the workspace");
      await expect(section.getByTestId("mcp-badge-read")).toHaveCount(2);
      await expect(section.getByTestId("mcp-badge-write")).toHaveCount(1);
      // Permiso por defecto "Omitir": lo que solo consulta corre solo; lo que modifica pide confirmación.
      await expect(page.getByTestId("mcp-tools-read").getByTestId("mcp-tools-runmode")).toHaveAttribute("data-mode", "auto");
      await expect(page.getByTestId("mcp-tools-read")).toContainText("Leadtita las ejecuta por su cuenta");
      await expect(page.getByTestId("mcp-tools-write").getByTestId("mcp-tools-runmode")).toHaveAttribute("data-mode", "ask");
      await expect(page.getByTestId("mcp-tools-write")).toContainText("Leadtita te pide confirmar cada una");
      await expect(page.getByTestId("mcp-tools-permission-note")).toContainText("(Omitir)");
      await expect(page.getByTestId("mcp-tools-reference-note")).toHaveCount(0);
      expect(calls.map((url) => url.pathname + url.search)).toEqual(["/api/integrations/mcp-marketplace/notion/tools?scope=account"]);
      await noOverflow(page);
      await shot(page, "tools-connected", viewport);
    });
  });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("HERRAMIENTAS MCP: un grupo largo se pliega a 6 filas y se expande con teclado", async ({ page }) => {
    await setup(page);
    await page.goto("/conectores/marketplace/stripe");
    const group = page.getByTestId("mcp-tools-read");
    await expect(group.getByTestId("mcp-tool-row")).toHaveCount(6);
    const more = group.getByRole("button", { name: "Ver más" });
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(group.getByTestId("mcp-tool-row")).toHaveCount(8);
    await expect(group.getByRole("button", { name: "Ver menos" })).toHaveAttribute("aria-expanded", "true");
  });

  test("HERRAMIENTAS MCP: con permiso Preguntar todo pide confirmación", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("leadta:leadtita-permission", "ask"));
    await setup(page, { connections: [conn({})], reply: () => ok("account", REAL) });
    await page.goto("/conectores/marketplace/notion");
    await expect(page.getByTestId("mcp-tools-read").getByTestId("mcp-tools-runmode")).toHaveAttribute("data-mode", "ask");
    await expect(page.getByTestId("mcp-tools-write").getByTestId("mcp-tools-runmode")).toHaveAttribute("data-mode", "ask");
    await expect(page.getByTestId("mcp-tools-permission-note")).toContainText("(Preguntar)");
  });

  test("HERRAMIENTAS MCP: error del servidor muestra aviso y Reintentar vuelve a pedir la lista", async ({ page }) => {
    const { calls } = await setup(page, { connections: [conn({})], reply: (call) => call === 1 ? { status: 502, json: { error: "unavailable" } } : ok("account", REAL) });
    await page.goto("/conectores/marketplace/notion");
    const alert = page.getByTestId("mcp-tools-error");
    await expect(alert).toContainText("No pudimos leer las herramientas de Notion");
    await expect(page.getByTestId("mcp-tool-row")).toHaveCount(0);
    await shot(page, "tools-error", "desktop");
    await alert.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByTestId("mcp-tool-row")).toHaveCount(3);
    await expect(page.getByTestId("mcp-tools-error")).toHaveCount(0);
    expect(calls[1].searchParams.get("refresh")).toBe("1");
  });

  test("HERRAMIENTAS MCP: demasiados pedidos (429) y servidor sin herramientas", async ({ page }) => {
    await setup(page, { connections: [conn({})], reply: () => ({ status: 429, json: { error: "rate_limited" } }) });
    await page.goto("/conectores/marketplace/notion");
    await expect(page.getByTestId("mcp-tools-error")).toContainText("demasiados pedidos");
    const empty = await page.context().newPage();
    await setup(empty, { connections: [conn({})], reply: () => ok("account", []) });
    await empty.goto("/conectores/marketplace/notion");
    await expect(empty.getByTestId("mcp-tools-empty")).toHaveText("Notion no publicó herramientas para esta conexión.");
  });

  test("HERRAMIENTAS MCP: cuenta y negocio conectados se alternan y cada alcance pide lo suyo; miembro ve aviso de solo lectura", async ({ page }) => {
    const { calls } = await setup(page, {
      connections: [conn({}), conn({ id: "notionbiz00001", scope: "business" })],
      reply: (_call, url) => url.searchParams.get("scope") === "business"
        ? ok("business", [{ name: "notion-search", description: "Search.", readOnly: true }], { restricted: true })
        : ok("account", REAL),
    });
    await page.goto("/conectores/marketplace/notion");
    const toggle = page.getByTestId("mcp-tools").getByRole("group", { name: "Conexión" });
    await expect(toggle.getByRole("button", { name: "Tu cuenta" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("mcp-tool-row")).toHaveCount(3);
    await toggle.getByRole("button", { name: "Negocio: Demo" }).click();
    await expect(page.getByTestId("mcp-tool-row")).toHaveCount(1);
    await expect(page.getByText("Como integrante del equipo, solo ves y usas las herramientas de solo lectura.")).toBeVisible();
    expect(calls.map((url) => `${url.searchParams.get("scope")}|${url.searchParams.get("businessId") ?? ""}`)).toEqual(["account|", `business|${business.id}`]);
  });

  test("HERRAMIENTAS MCP: con conexión pendiente usa la lista curada y no consulta al servidor", async ({ page }) => {
    const { calls } = await setup(page, { connections: [conn({ status: "pending" })] });
    await page.goto("/conectores/marketplace/notion");
    await expect(page.getByTestId("mcp-tools")).toHaveAttribute("data-mode", "reference");
    await expect(page.getByTestId("mcp-tools-reference-note")).toBeVisible();
    expect(calls).toHaveLength(0);
  });

  test("HERRAMIENTAS MCP: los 11 conectores muestran su lista de herramientas sin conectar", async ({ page }) => {
    const { calls } = await setup(page);
    for (const [id, first] of [["notion", "Buscar en Notion"], ["atlassian", "Buscar en Atlassian"], ["miro", "Buscar tableros"], ["linear", "Buscar tareas"], ["clickup", "Buscar tareas"], ["todoist", "Buscar tareas"], ["calendly", "Ver tipos de evento"], ["stripe", "Ver el saldo"], ["wix", "Ver tus sitios"], ["posthog", "Ver tendencias"], ["trello", "Ver tableros"]] as const) {
      await page.goto(`/conectores/marketplace/${id}`);
      const section = page.getByTestId("mcp-tools");
      await expect(section).toHaveAttribute("data-mode", "reference");
      await expect(section.getByTestId("mcp-tools-read").getByTestId("mcp-tool-row").first()).toContainText(first);
      await expect(section.getByTestId("mcp-tools-read").getByTestId("mcp-tool-row").first().locator("p")).not.toBeEmpty();
      await expect(section.getByTestId("mcp-tools-write")).toBeVisible();
      await expect(section).not.toContainText("Al conectar, se muestran acá");
    }
    expect(calls).toHaveLength(0);
  });
});

test("HERRAMIENTAS MCP API: sin sesión responde 401 y no filtra nada", async ({ request }) => {
  for (const url of ["/api/integrations/mcp-marketplace/notion/tools?scope=account", "/api/integrations/mcp-marketplace/constructor/tools?scope=business", "/api/integrations/mcp-marketplace/notion/tools"]) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(401);
    expect(await response.json()).toEqual({ error: "sign_in_required" });
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
});
