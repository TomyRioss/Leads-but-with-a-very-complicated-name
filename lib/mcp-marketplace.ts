// Catálogo curado de servidores MCP remotos oficiales (transporte Streamable HTTP).
// Cada ítem fue verificado el 2026-12-05: la documentación oficial (`source`) publica la URL y el método de auth,
// y el servidor responde 401 con metadatos OAuth (registro dinámico de clientes) o acepta token.
// Solo estas URLs se pueden conectar desde el marketplace; los servidores propios van por "MCP personalizados".
// Sin imports de servidor: lo usan la UI, la ruta y el selfcheck.
// Fuera del catálogo a propósito: los que piden token o clave (p. ej. Airtable), los que exigen registrar una app propia con el
// proveedor (HubSpot, Slack, GitHub, Asana, Google) y los que no tienen logo oficial en Simple Icons.

/** Tope de conexiones MCP por alcance (cuenta o negocio), compartido entre marketplace y MCP personalizados. */
export const MCP_CONNECTION_LIMIT = 5;

export const MCP_MARKETPLACE_CATEGORIES = ["workspace", "tasks", "scheduling", "payments", "web", "analytics"] as const;
export type McpMarketplaceCategory = (typeof MCP_MARKETPLACE_CATEGORIES)[number];

export type McpMarketplaceItem = {
  /** Slug de la URL: /conectores/marketplace/<id>. */
  id: string;
  name: string;
  category: McpMarketplaceCategory;
  /** Endpoint MCP remoto oficial (Streamable HTTP). */
  url: string;
  /** Clave de logo oficial en react-icons/si (Simple Icons, CC0). */
  logo: string;
  /** Color de marca (hex de Simple Icons) para el logo. */
  brand: string;
  /** Documentación oficial donde se publica la URL del servidor. */
  source: string;
};

// Solo entran servidores que se conectan con UN click: OAuth con registro dinámico de clientes (RFC 7591) que acepta el
// redirect de Leadta, sin pegar claves ni registrar una app aparte, y con logo oficial en Simple Icons.
// Verificados el 2026-12-05: la documentación oficial publica la URL, el servidor responde 401 con metadatos OAuth,
// el recurso protegido coincide con la URL y el registro dinámico con el callback de Leadta devolvió 201.
export const MCP_MARKETPLACE: readonly McpMarketplaceItem[] = [
  { id: "notion", name: "Notion", category: "workspace", url: "https://mcp.notion.com/mcp", logo: "notion", brand: "#000000", source: "https://developers.notion.com/guides/mcp/get-started-with-mcp" },
  { id: "atlassian", name: "Atlassian", category: "workspace", url: "https://mcp.atlassian.com/v2/mcp", logo: "atlassian", brand: "#0052CC", source: "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/" },
  { id: "miro", name: "Miro", category: "workspace", url: "https://mcp.miro.com/", logo: "miro", brand: "#050038", source: "https://developers.miro.com/docs/miro-mcp" },
  { id: "linear", name: "Linear", category: "tasks", url: "https://mcp.linear.app/mcp", logo: "linear", brand: "#5E6AD2", source: "https://linear.app/docs/mcp" },
  { id: "trello", name: "Trello", category: "tasks", url: "https://mcp.trello.com/v1", logo: "trello", brand: "#0052CC", source: "https://support.atlassian.com/trello/docs/connect-trello-to-ai-assistants-with-trello-mcp/" },
  { id: "clickup", name: "ClickUp", category: "tasks", url: "https://mcp.clickup.com/mcp", logo: "clickup", brand: "#7B68EE", source: "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server-1" },
  { id: "todoist", name: "Todoist", category: "tasks", url: "https://ai.todoist.net/mcp", logo: "todoist", brand: "#E44332", source: "https://github.com/Doist/todoist-mcp" },
  { id: "calendly", name: "Calendly", category: "scheduling", url: "https://mcp.calendly.com/", logo: "calendly", brand: "#006BFF", source: "https://developer.calendly.com/calendly-mcp-server" },
  { id: "stripe", name: "Stripe", category: "payments", url: "https://mcp.stripe.com/", logo: "stripe", brand: "#635BFF", source: "https://docs.stripe.com/mcp" },
  { id: "wix", name: "Wix", category: "web", url: "https://mcp.wix.com/mcp", logo: "wix", brand: "#0C6EFC", source: "https://dev.wix.com/docs/sdk/articles/use-the-wix-mcp/about-the-wix-mcp" },
  { id: "posthog", name: "PostHog", category: "analytics", url: "https://mcp.posthog.com/mcp", logo: "posthog", brand: "#000000", source: "https://posthog.com/docs/model-context-protocol" },
];

const BY_ID = new Map(MCP_MARKETPLACE.map((item) => [item.id, item]));

export function findMcpMarketplaceItem(id: unknown): McpMarketplaceItem | null {
  return typeof id === "string" ? (BY_ID.get(id) ?? null) : null;
}

/** Misma URL sin query ni hash ni "/" final: así se reconoce una conexión guardada como parte del catálogo. */
function comparableUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch { return ""; }
}

export function findMcpMarketplaceItemByUrl(url: string): McpMarketplaceItem | null {
  const target = comparableUrl(url);
  return target ? (MCP_MARKETPLACE.find((item) => comparableUrl(item.url) === target) ?? null) : null;
}

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Búsqueda por nombre o descripción (sin tildes ni mayúsculas) y filtro opcional por categoría. */
export function filterMcpMarketplace(items: readonly McpMarketplaceItem[], query: string, category: McpMarketplaceCategory | "all", descriptions: Record<string, string> = {}): McpMarketplaceItem[] {
  const needle = fold(query.trim());
  return items.filter((item) => (category === "all" || item.category === category)
    && (!needle || fold(item.name).includes(needle) || fold(descriptions[item.id] ?? "").includes(needle)));
}
