// Reglas puras del reporte semanal por negocio (sin dependencias, el selfcheck las corre con node plano).
// Un reporte por (usuario, negocio, semana); un solo email por cuenta con una sección por negocio.

export type ReportTarget = { businessId: string; businessName: string };

/**
 * Negocios a reportar de un usuario. Sin negocios activos queda un único destino sin negocio (businessId ""):
 * lo que todavía no tiene negocio sigue reportándose en vez de perderse. Ids repetidos o vacíos entre varios negocios se descartan.
 */
export function reportTargets(businesses: { id: string; name: string }[]): ReportTarget[] {
  const seen = new Set<string>();
  const targets: ReportTarget[] = [];
  for (const business of businesses) {
    if (!business.id || seen.has(business.id)) continue;
    seen.add(business.id);
    targets.push({ businessId: business.id, businessName: business.name });
  }
  return targets.length ? targets : [{ businessId: "", businessName: "" }];
}

/** El reporte de esa semana ya salió por email (idempotencia por usuario + negocio + semana). */
export function alreadySent(latest: { weekStart: string; sentAt: string | null } | null, weekStart: string): boolean {
  return Boolean(latest?.sentAt) && latest!.weekStart.slice(0, 10) === weekStart.slice(0, 10);
}

/** Sin contactos ni en la semana ni en la previa: el negocio se omite. */
export const hasWeeklyActivity = (current: { contactsInRange: number }, previous: { contactsInRange: number }) =>
  current.contactsInRange > 0 || previous.contactsInRange > 0;

/**
 * Regla del email: lleva solo las secciones de los negocios con reporte generado y todavía no enviado.
 * Si no queda ninguna, no se manda nada. Los negocios ya enviados en una corrida previa no se repiten.
 */
export function pendingSections<T extends { sent: boolean }>(sections: T[]): T[] {
  return sections.filter((section) => !section.sent);
}

/** Resultado de la cuenta: "sent" si salió el email, "skipped" si ningún negocio tenía algo que enviar. */
export const accountOutcome = (sentSections: number): "sent" | "skipped" => (sentSections > 0 ? "sent" : "skipped");
