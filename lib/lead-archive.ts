// Archivar leads: validación del cuerpo y trozos de ids, compartidos por el endpoint y las pruebas.
export const MAX_ARCHIVE_IDS = 500;
const ID_PATTERN = /^[a-zA-Z0-9]{15}$/;

/** Ids únicos y válidos de PocketBase, o null si la lista es vacía, supera MAX_ARCHIVE_IDS o trae algo que no es un id. */
export function parseArchiveIds(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_ARCHIVE_IDS) return null;
  if (input.some((id) => typeof id !== "string" || !ID_PATTERN.test(id))) return null;
  return [...new Set(input as string[])];
}

/** `?ids=a,b` del export de seleccionados: mismas reglas que parseArchiveIds sobre una lista separada por comas. */
export function parseExportIds(raw: string): string[] | null {
  return parseArchiveIds(raw.split(","));
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) chunks.push(items.slice(offset, offset + size));
  return chunks;
}
