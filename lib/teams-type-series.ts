// Series del gráfico "Actividad por tipo" de Equipos: una serie por miembro, color estable por miembro (no por ranking).
// Puro: sin red ni React. Los conteos ya vienen por miembro×tipo desde /api/teams/metrics (una sola agregación).

export const TYPE_SERIES_SLOTS = 6;
export const OTHERS_KEY = "others";
const LABEL_MAX = 18;

type MemberLike = { userId: string; name: string; email: string; activity: number } & Record<string, unknown>;
export type TypeSeries = { key: string; userId: string; label: string; slot: number };

/** Nombre del miembro si existe; si no, el email truncado. */
export function memberChartLabel(member: { name: string; email: string }, max = LABEL_MAX) {
  const text = (member.name || member.email || "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Elige hasta `max` miembros (los más activos; el resto se pliega en "Otros") y les asigna un slot de color estable:
 * el índice del miembro en `order` (orden del equipo) si es < max y está libre; si no, el primer slot libre.
 */
export function buildTypeSeries<T extends MemberLike>(members: T[], order: string[], types: readonly string[], typeLabel: (type: string) => string, othersLabel: string, max = TYPE_SERIES_SLOTS) {
  const position = (userId: string) => { const index = order.indexOf(userId); return index < 0 ? Number.MAX_SAFE_INTEGER : index; };
  const ranked = [...members].sort((a, b) => b.activity - a.activity || position(a.userId) - position(b.userId) || a.userId.localeCompare(b.userId));
  const chosen = ranked.slice(0, max);
  const rest = ranked.slice(max);
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const member of [...chosen].sort((a, b) => position(a.userId) - position(b.userId))) {
    const wanted = order.indexOf(member.userId);
    if (wanted >= 0 && wanted < max && !used.has(wanted)) { slots.set(member.userId, wanted); used.add(wanted); }
  }
  for (const member of chosen) {
    if (slots.has(member.userId)) continue;
    let slot = 0;
    while (used.has(slot)) slot += 1;
    slots.set(member.userId, slot);
    used.add(slot);
  }
  const series: TypeSeries[] = chosen
    .map((member) => ({ key: member.userId, userId: member.userId, label: memberChartLabel(member), slot: slots.get(member.userId) ?? 0 }))
    .sort((a, b) => a.slot - b.slot);
  if (rest.length) series.push({ key: OTHERS_KEY, userId: "", label: othersLabel, slot: -1 });
  const rows = types.map((type) => {
    const row: Record<string, number | string> = { name: typeLabel(type) };
    for (const member of chosen) row[member.userId] = Number(member[type] ?? 0);
    if (rest.length) row[OTHERS_KEY] = rest.reduce((sum, member) => sum + Number(member[type] ?? 0), 0);
    return row as { name: string } & Record<string, number | string>;
  });
  return { series, rows };
}
