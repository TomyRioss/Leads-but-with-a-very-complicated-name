// Negocio por el que sale un envío (Gmail / WhatsApp). Regla pura: el envío usa el negocio del registro, nunca el
// negocio activo del momento. Orden: el del propio registro (contacto o mensaje programado) → el del lote del lead →
// "" (datos anteriores a la migración: el caller conserva el comportamiento actual, el negocio activo).

const ID = /^[a-zA-Z0-9]{15}$/;

/** Id de relación de PocketBase válido, o "". */
export const cleanBusinessId = (value: unknown): string => (typeof value === "string" && ID.test(value) ? value : "");

/** Primer candidato válido: registro → lote del lead; "" si ninguno. */
export function resolveSendBusiness(recordBusiness: unknown, batchBusiness?: unknown): string {
  return cleanBusinessId(recordBusiness) || cleanBusinessId(batchBusiness);
}

/** Fila de `lead_contacts` leída con `expand=lead.batch`. */
export type BusinessContactRow = { business?: unknown; expand?: { lead?: { expand?: { batch?: { business?: unknown } } } } };

/** Negocio de un contacto: `lead_contacts.business`, si no el del lote de su lead. */
export const contactBusiness = (row: BusinessContactRow): string => resolveSendBusiness(row.business, row.expand?.lead?.expand?.batch?.business);

/** Agrupa por negocio de envío conservando el orden. La clave "" agrupa lo que no tiene negocio (comportamiento actual). */
export function groupByBusiness<T extends BusinessContactRow>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = contactBusiness(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
