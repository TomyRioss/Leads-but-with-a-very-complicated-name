/** Se dispara cuando cambia una conexión MCP (conectar o desconectar) para que las tarjetas de la página recarguen su lista. */
export const MCP_CONNECTIONS_EVENT = "leadta:mcp-connections-changed";
export const notifyMcpConnectionsChanged = () => window.dispatchEvent(new Event(MCP_CONNECTIONS_EVENT));
