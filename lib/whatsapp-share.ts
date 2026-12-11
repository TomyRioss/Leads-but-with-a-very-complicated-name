// Compartir el WhatsApp de un vendedor con dueño y administradores. Funciones puras (el selfcheck las corre con node plano).
// "none" (default): nadie más ve sus chats. "chats": dueño y admin leen los chats. "manage": además responden con ese WhatsApp ("tomar control").

export const SHARE_LEVELS = ["none", "chats", "manage"] as const;
export type ShareLevel = (typeof SHARE_LEVELS)[number];

export const isShareLevel = (value: unknown): value is ShareLevel => typeof value === "string" && (SHARE_LEVELS as readonly string[]).includes(value);
/** Valor guardado → nivel; vacío o inválido = "none" (el default y lo más restrictivo). */
export const normalizeShare = (value: unknown): ShareLevel => (isShareLevel(value) ? value : "none");

type Role = "owner" | "admin" | "seller" | null | undefined;
const isManager = (role: Role) => role === "owner" || role === "admin";

/** Dueño/admin pueden LEER los chats del vendedor si los compartió (chats o manage). El vendedor nunca lee los de otro. */
export const canReadShared = (role: Role, level: ShareLevel) => isManager(role) && level !== "none";
/** Dueño/admin pueden RESPONDER por el WhatsApp del vendedor solo con "manage". */
export const canTakeControl = (role: Role, level: ShareLevel) => isManager(role) && level === "manage";

export type SharedSeller = { id: string; name: string; level: Exclude<ShareLevel, "none"> };

const ID = /^[a-zA-Z0-9]{1,30}$/;
/** Param ?seller= → id válido, "all" o null (inválido). Ausente = "all". */
export function parseSellerFilter(value: string | null): string | null {
  if (value === null || value === "" || value === "all") return "all";
  return ID.test(value) ? value : null;
}

/**
 * Filtro PocketBase para dueño/admin: el ajuste de compartir aplica SOLO al WhatsApp de la cuenta personal de un vendedor.
 * Pasa todo lo demás (cuenta del negocio, correo/Gmail de cualquiera) y, de WhatsApp personal, solo lo de vendedores que compartieron.
 */
export function visibleToManagerClause(sharedIds: readonly string[], quote: (value: string) => string): string {
  const ids = sharedIds.filter((id) => ID.test(id));
  return `(account != "own" || channel != "whatsapp"${ids.map((id) => ` || sender = ${quote(id)}`).join("")})`;
}

/** Filtro del Inbox de dueño/admin. Con `seller` (un vendedor compartido) muestra únicamente los chats de ese vendedor. */
export function managerInboxClause(sharedIds: readonly string[], seller: string, quote: (value: string) => string): string {
  if (seller !== "all") return sharedIds.includes(seller) ? `(account = "own" && sender = ${quote(seller)})` : `(account = "own" && sender = "")`;
  return visibleToManagerClause(sharedIds, quote);
}

/** Quién escribió un mensaje de una cuenta compartida: el dueño de la cuenta (vacío o igual) o un dueño/admin que tomó el control. */
export const isTakeover = (sentBy: string | undefined, sender: string | undefined) => Boolean(sentBy) && sentBy !== sender;
