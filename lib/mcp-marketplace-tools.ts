// Herramientas de referencia por conector del marketplace, para mostrarlas ANTES de conectar.
// Solo van las que el servidor oficial publica (documentación oficial de cada `source`); si no estamos seguros de una, no se lista.
// Un conector sin entrada acá muestra el resumen genérico ("Qué puede hacer Leadtita"). Una vez conectado, la UI usa la lista real del servidor.
// Nombre y descripción de cada una viven en messages/connectors (McpMarketplace.itemTools.<conector>.<herramienta>).
// Sin imports de servidor: lo usan la UI y el selfcheck.

/** read = solo consulta; write = crea, cambia o borra datos del servicio. */
export type McpReferenceToolKind = "read" | "write";
export type McpReferenceTool = { id: string; kind: McpReferenceToolKind };

const read = (id: string): McpReferenceTool => ({ id, kind: "read" });
const write = (id: string): McpReferenceTool => ({ id, kind: "write" });

export const MCP_REFERENCE_TOOLS: Readonly<Record<string, readonly McpReferenceTool[]>> = {
  notion: [
    read("search"), read("fetch"), read("getComments"), read("getUsers"),
    write("createPages"), write("updatePage"), write("movePages"), write("duplicatePage"), write("createDatabase"), write("createComment"),
  ],
  linear: [
    read("listIssues"), read("getIssue"), read("listComments"), read("listProjects"), read("listTeams"), read("listUsers"), read("listCycles"), read("listDocuments"),
    write("saveIssue"), write("saveComment"),
  ],
  stripe: [
    read("retrieveBalance"), read("listCustomers"), read("listProducts"), read("listPrices"), read("listInvoices"), read("listPaymentIntents"), read("listSubscriptions"), read("searchDocumentation"),
    write("createCustomer"), write("createProduct"), write("createPrice"), write("createPaymentLink"), write("createInvoice"), write("createRefund"), write("cancelSubscription"),
  ],
  atlassian: [
    read("search"), read("searchJiraIssues"), read("getJiraIssue"), read("getConfluencePage"),
    write("createJiraIssue"), write("editJiraIssue"), write("addJiraComment"), write("transitionJiraIssue"), write("createConfluencePage"), write("updateConfluencePage"),
  ],
  todoist: [
    read("findTasks"), read("findTasksByDate"), read("findProjects"),
    write("addTasks"), write("updateTasks"), write("completeTasks"), write("addProjects"), write("addComments"),
  ],
};

export function referenceToolsFor(itemId: string): readonly McpReferenceTool[] {
  return Object.hasOwn(MCP_REFERENCE_TOOLS, itemId) ? MCP_REFERENCE_TOOLS[itemId] : [];
}
