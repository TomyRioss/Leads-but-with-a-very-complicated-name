// CRM (/crm): contactos = leads de Lead Suite; la etapa es leads.contact_status. Funciones puras (el selfcheck las corre con node plano).
import type { BusinessScope } from "./business-scope";
import type { TeamRole } from "./teams";
import type { ContactChannel, ContactStatus, LeadContact, LeadContactStatus } from "./lead-suite";

/** Etapas del kanban, en orden. Son los estados de contacto de Lead Suite (una sola fuente de verdad): "Nuevo" = sin contactar. */
export const CRM_STAGES = ["not_contacted", "contacted", "replied", "meeting", "won", "lost"] as const satisfies readonly LeadContactStatus[];
export type CrmStage = (typeof CRM_STAGES)[number];
export const isCrmStage = (value: unknown): value is CrmStage => typeof value === "string" && (CRM_STAGES as readonly string[]).includes(value);
/** Valor de leads.contact_status para una etapa (PocketBase guarda "Nuevo" como vacío). */
export const stageToStatus = (stage: CrmStage): "" | ContactStatus => (stage === "not_contacted" ? "" : stage);

/**
 * Columnas por tablero (crm_lists.stages, JSON ordenado). Las 4 por defecto de un tablero nuevo llevan `status` y siguen atadas a leads.contact_status (Lead Suite sincroniza);
 * las que crea el usuario no tienen `status`: la posición del contacto se guarda en leads.crm_column y no toca contact_status. `label` "" = nombre por defecto (traducido).
 * stages null (tableros viejos) y "General" = las 6 etapas fijas de CRM_STAGES.
 */
export const CRM_COLUMN_STATUSES = ["contacted", "replied", "meeting", "won"] as const satisfies readonly ContactStatus[];
export type CrmColumnStatus = (typeof CRM_COLUMN_STATUSES)[number];
export const CRM_COLUMNS_MAX = 12;
export const CRM_COLUMN_LABEL_MAX = 40;
export type CrmColumn = { id: string; label: string; status?: CrmColumnStatus };
export const isCrmColumnId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9_]{1,32}$/.test(value);
export const defaultCrmColumns = (): CrmColumn[] => CRM_COLUMN_STATUSES.map((status) => ({ id: status, label: "", status }));
const isColumnStatus = (value: unknown): value is CrmColumnStatus => typeof value === "string" && (CRM_COLUMN_STATUSES as readonly string[]).includes(value);

/**
 * Valida las columnas que envía el cliente contra las actuales. Las existentes conservan id y status (no se remapean); las nuevas (sin id) son
 * personalizadas (sin status) y reciben id de `newId`. Máx 12; etiqueta de 1 a 40 (una columna con status puede dejarla vacía = nombre por defecto). null = inválido.
 */
export function parseCrmColumns(raw: unknown, current: readonly CrmColumn[], newId: () => string): CrmColumn[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CRM_COLUMNS_MAX) return null;
  const out: CrmColumn[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { id, label, status } = item as Record<string, unknown>;
    if (typeof label !== "string") return null;
    const text = label.replace(/\s+/g, " ").trim();
    if (text.length > CRM_COLUMN_LABEL_MAX) return null;
    if (id === undefined) {
      if (status !== undefined || !text) return null;
      let fresh = newId();
      while (seen.has(fresh) || current.some((column) => column.id === fresh)) fresh = newId();
      seen.add(fresh);
      out.push({ id: fresh, label: text });
      continue;
    }
    const known = current.find((column) => column.id === id);
    if (!known || seen.has(known.id) || (status ?? undefined) !== known.status) return null;
    if (!known.status && !text) return null;
    seen.add(known.id);
    out.push(known.status ? { id: known.id, label: text, status: known.status } : { id: known.id, label: text });
  }
  return out;
}

/** crm_lists.stages guardado → columnas o null (sin el campo, vacío o roto = tablero viejo con las 6 etapas fijas). */
export function readCrmColumns(raw: unknown): CrmColumn[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CRM_COLUMNS_MAX) return null;
  const out: CrmColumn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { id, label, status } = item as Record<string, unknown>;
    if (!isCrmColumnId(id) || typeof label !== "string" || out.some((column) => column.id === id)) return null;
    if (status === undefined || status === null || status === "") out.push({ id, label });
    else if (isColumnStatus(status)) out.push({ id, label, status });
    else return null;
  }
  return out;
}

/**
 * Filtro de PocketBase con los leads de una columna del tablero (null si la columna no existe).
 * Con columnas personalizadas, una columna con status solo toma los leads sin crm_column. La primera columna además agrupa (solo para mostrar, sin tocar datos)
 * a los leads cuyo status no tiene columna ("Nuevo", o el de una columna borrada) o que no están en una columna propia; "Perdido" no se muestra.
 */
export function crmColumnClause(columns: readonly CrmColumn[], columnId: string): string | null {
  const index = columns.findIndex((column) => column.id === columnId);
  if (index < 0) return null;
  const column = columns[index];
  const custom = columns.some((item) => !item.status);
  const q = (value: string) => JSON.stringify(value);
  const own = column.status ? (custom ? `(contact_status = ${q(column.status)} && crm_column = "")` : `contact_status = ${q(column.status)}`) : `crm_column = ${q(column.id)}`;
  if (index > 0) return own;
  const orphan = [custom ? `crm_column = ""` : "", `contact_status != "lost"`, ...columns.flatMap((item) => (item.status ? [`contact_status != ${q(item.status)}`] : []))].filter(Boolean).join(" && ");
  return `(${own} || (${orphan}))`;
}

/** "mine" = Mi CRM (lo que cargó el actor); "unified" = CRM unificado (todo el negocio activo), solo para quien ve todos los leads. */
export const CRM_MODES = ["mine", "unified"] as const;
export type CrmMode = (typeof CRM_MODES)[number];
export const isCrmMode = (value: unknown): value is CrmMode => value === "mine" || value === "unified";
/** El vendedor nunca ve el CRM unificado: su alcance ya es solo lo suyo. */
// Mismo criterio que can(role, "leads_all") de lib/teams.ts (el selfcheck los compara).
export const canUnifyCrm = (role: TeamRole | null | undefined): boolean => role === "owner" || role === "admin";

/** Pestaña "General": leads sin lista. */
export const CRM_GENERAL_LIST = "general";
export const CRM_PAGE_SIZE = 25;
export const CRM_LISTS_MAX = 20;
export const CRM_LIST_NAME_MAX = 40;
export const CRM_NOTE_MAX = 2000;
/** Contactos por pedido de "Mover a lista" (selección masiva). */
export const CRM_MOVE_MAX = 100;
export const CRM_FIELDS_MAX = 12;
export const CRM_FIELD_LABEL_MAX = 40;
export const CRM_FIELD_VALUE_MAX = 200;

export type CrmCustomField = { label: string; value: string };

export type CrmContact = {
  id: string;
  name: string;
  phone: string;
  category: string;
  stage: CrmStage;
  /** Columna propia del tablero (leads.crm_column); "" = la que corresponde a su etapa. */
  columnId: string;
  /** "" = General. */
  listId: string;
  /** Último contacto registrado (leads.last_contacted_at). */
  lastActivityAt: string | null;
  /** Canal y estado del último registro de contacto; "" sin actividad. */
  lastChannel: ContactChannel | "";
  lastStatus: ContactStatus | "";
  /** Registros de contacto (hasta el tope de la consulta). */
  activityCount: number;
  /** Vendedor que cargó el lead (solo en el CRM unificado). */
  sellerId: string;
  sellerName: string;
};
/** columns null = tablero viejo (6 etapas fijas). */
export type CrmList = { id: string; name: string; /** Creada por quien consulta. */ mine: boolean; columns: CrmColumn[] | null };
export type CrmNote = { id: string; body: string; authorName: string; mine: boolean; created: string };
export type CrmPage = { mode: CrmMode; canUnify: boolean; items: CrmContact[]; page: number; totalPages: number; totalItems: number; lists: CrmList[] };
/** Primera página de una etapa del kanban. */
export type CrmBoardColumn = { items: CrmContact[]; page: number; totalPages: number; totalItems: number };
/** GET /api/crm?board=1: todas las columnas del kanban en un pedido. */
export type CrmBoard = { mode: CrmMode; canUnify: boolean; lists: CrmList[]; /** Una entrada por columna del tablero: etapa (tablero viejo/General) o id de columna. */ columns: Record<string, CrmBoardColumn> };
export type CrmDetail = {
  contact: CrmContact & { email: string; website: string; address: string; fields: CrmCustomField[]; created: string; updated: string };
  notes: CrmNote[];
  activity: LeadContact[];
  counters: { activity: number; messages: number; calls: number; notes: number };
};

/** Cláusula extra del filtro de leads para "Mi CRM". El dueño también es dueño de los lotes viejos sin created_by. Unificado: sin cláusula. */
export function crmMineClause(scope: BusinessScope): string {
  const actor = scope.actorId ?? scope.userId;
  const quote = JSON.stringify(actor);
  const role = scope.role ?? "owner";
  if (role === "seller") return ""; // scopeFilters ya lo limita a sus lotes
  return role === "owner" ? `(batch.created_by = ${quote} || batch.created_by = "")` : `batch.created_by = ${quote}`;
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "").slice(0, max);

/** Nombre de lista o null si es inválido. */
export function parseCrmListName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = clean(value, CRM_LIST_NAME_MAX + 1);
  return name && name.length <= CRM_LIST_NAME_MAX && name.toLowerCase() !== CRM_GENERAL_LIST ? name : null;
}

/** Ids de contactos a mover (únicos, 1 a CRM_MOVE_MAX) o null si es inválido. */
export function parseCrmMoveIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > CRM_MOVE_MAX) return null;
  if (!value.every((id) => typeof id === "string" && /^[a-z0-9]{1,32}$/i.test(id))) return null;
  return [...new Set(value as string[])];
}

/** Cuerpo de nota o null si es inválido (vacío o demasiado largo). */
export function parseCrmNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.trim();
  return body && body.length <= CRM_NOTE_MAX ? body : null;
}

/** Campos extra del contacto: lista de { label, value } con etiqueta única. null si es inválida. */
export function parseCrmFields(value: unknown): CrmCustomField[] | null {
  if (!Array.isArray(value) || value.length > CRM_FIELDS_MAX) return null;
  const seen = new Set<string>();
  const out: CrmCustomField[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { label, value: fieldValue } = item as Record<string, unknown>;
    if (typeof label !== "string" || typeof fieldValue !== "string") return null;
    const cleanLabel = label.replace(/\s+/g, " ").trim();
    const cleanValue = fieldValue.trim();
    if (!cleanLabel || cleanLabel.length > CRM_FIELD_LABEL_MAX || cleanValue.length > CRM_FIELD_VALUE_MAX || seen.has(cleanLabel.toLowerCase())) return null;
    seen.add(cleanLabel.toLowerCase());
    out.push({ label: cleanLabel, value: cleanValue });
  }
  return out;
}

/** leads.crm_fields guardado → lista segura (los datos rotos se descartan). */
export function readCrmFields(raw: unknown): CrmCustomField[] {
  const parsed = parseCrmFields(raw);
  if (parsed) return parsed;
  return Array.isArray(raw) ? raw.flatMap((item) => (parseCrmFields([item]) ?? [])).slice(0, CRM_FIELDS_MAX) : [];
}
