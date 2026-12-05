import "server-only";
import { buenosAiresDay, cleanSendCount, type SendChannel } from "@/lib/channel-accounts";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";

// Contador informativo de envíos del día (hora de Buenos Aires) por usuario que envía. Sin tope: solo se muestra junto al medidor mensual.
// Una fila por usuario y día (índice único); el incremento es atómico (`email+` / `whatsapp+`). Nunca rompe un envío: los errores solo se registran.

const RECORDS = "/api/collections/daily_sends/records";
const quote = (value: string) => JSON.stringify(value);
const ID = /^[a-zA-Z0-9]{15}$/;
const FIELD: Record<SendChannel, "email" | "whatsapp"> = { email: "email", whatsapp: "whatsapp" };

type Row = { id: string; email?: unknown; whatsapp?: unknown };
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);
const isMissing = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;

async function findRow(userId: string, day: string): Promise<Row | null> {
  const params = new URLSearchParams({ filter: `user = ${quote(userId)} && day = ${quote(day)}`, fields: "id,email,whatsapp", perPage: "1", skipTotal: "1" });
  return (await pocketBaseFetch<{ items: Row[] }>(`${RECORDS}?${params}`)).items[0] ?? null;
}

/** Suma `count` enviados de `channel` al día de hoy de `userId` (quien envía). Fire-and-forget: no lanza. */
export async function recordDailySend(userId: string, channel: SendChannel, count: number, now: Date = new Date()): Promise<void> {
  const amount = cleanSendCount(count);
  if (!amount || !ID.test(userId)) return;
  const day = buenosAiresDay(now);
  try {
    let row = await findRow(userId, day);
    if (!row) {
      try {
        row = await pocketBaseFetch<Row>(RECORDS, { method: "POST", body: JSON.stringify({ user: userId, day, email: 0, whatsapp: 0 }) });
      } catch (error) {
        // Otra request creó la fila del día primero (índice único user + day).
        row = await findRow(userId, day);
        if (!row) throw error;
      }
    }
    await pocketBaseFetch(`${RECORDS}/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ [`${FIELD[channel]}+`]: amount }) });
  } catch (error) {
    // Sin la colección (migración sin aplicar) no hay contador; el envío ya salió y no se toca.
    if (!isMissing(error)) console.error("Daily send counter failed:", error instanceof Error ? error.name : "unknown");
  }
}

export type DailySends = { email: number; whatsapp: number };

/** Enviados hoy por el usuario (mails y WhatsApp). Sin fila o sin colección: 0. */
export async function getDailySends(userId: string, now: Date = new Date()): Promise<DailySends> {
  if (!ID.test(userId)) return { email: 0, whatsapp: 0 };
  try {
    const row = await findRow(userId, buenosAiresDay(now));
    return { email: num(row?.email), whatsapp: num(row?.whatsapp) };
  } catch (error) {
    if (!isMissing(error)) console.error("Daily send counter read failed:", error instanceof Error ? error.name : "unknown");
    return { email: 0, whatsapp: 0 };
  }
}
