// Herramientas de referencia por conector del marketplace, para mostrarlas ANTES de conectar.
// Solo van las que el servidor oficial publica (documentación oficial de cada `source`); si no estamos seguros de una, no se lista.
// Todo conector del catálogo debe tener entrada (lo verifica el selfcheck): así la lista se ve antes de conectar. Una vez conectado, la UI usa la lista real del servidor.
// Los nombres salen de la documentación oficial de cada servicio; en servidores con cientos de herramientas (PostHog) es una muestra de las principales.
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
  trello: [
    read("trelloReadBoard"), read("trelloReadList"), read("trelloReadCard"), read("trelloReadChecklist"), read("trelloSearch"), read("trelloReadInbox"),
    write("trelloWriteCard"), write("trelloWriteList"), write("trelloWriteBoard"), write("trelloWriteChecklist"), write("trelloWriteInbox"),
  ],
  calendly: [
    read("listEventTypes"), read("listAvailableTimes"), read("listEvents"), read("getEvent"), read("listInvitees"), read("listBusyTimes"), read("listAvailabilitySchedules"), read("getCurrentUser"),
    write("createInvitee"), write("cancelEvent"), write("createSchedulingLink"), write("createEventType"), write("updateEventType"), write("markNoShow"),
  ],
  clickup: [
    read("filterTasks"), read("getTask"), read("search"), read("getTaskComments"), read("getTimeEntries"), read("getWorkspaceHierarchy"), read("getWorkspaceMembers"), read("getDocumentPages"),
    write("createTask"), write("updateTask"), write("createComment"), write("startTimeTracking"), write("createDocument"), write("sendChatMessage"), write("createList"), write("createReminder"),
  ],
  miro: [
    read("searchContent"), read("searchBoard"), read("readBoard"), read("listComments"), read("listSpaces"), read("listRoles"), read("searchUsers"), read("getBrandContext"),
    write("createBoard"), write("createBoardFormat"), write("createItems"), write("updateItems"), write("createComment"), write("replyComment"), write("shareBoard"), write("createImage"),
  ],
  wix: [
    read("listSites"), read("searchRestDocs"), read("searchSdkDocs"), read("readDocsArticle"), read("readMethodSchema"),
    write("callSiteApi"), write("manageSite"),
  ],
  posthog: [
    read("queryTrends"), read("queryFunnel"), read("queryWebOverview"), read("executeSql"), read("listErrorIssues"), read("listRecordings"), read("getExperimentResults"), read("listSurveys"),
    write("createInsight"), write("createDashboard"), write("createFeatureFlag"), write("createExperiment"), write("launchSurvey"), write("createAnnotation"),
  ],
};

export function referenceToolsFor(itemId: string): readonly McpReferenceTool[] {
  return Object.hasOwn(MCP_REFERENCE_TOOLS, itemId) ? MCP_REFERENCE_TOOLS[itemId] : [];
}
