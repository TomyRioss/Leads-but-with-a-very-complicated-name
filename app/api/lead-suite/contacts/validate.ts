import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { PocketBaseRequestError } from "@/lib/server/pocketbase";
import { errorTranslator } from "@/lib/server/locale";
import { uiError } from "@/lib/server/public-error";
import { CONTACT_CHANNELS, CONTACT_STATUSES, type ContactChannel, type ContactStatus, type LeadContact } from "@/lib/lead-suite";
import { getLeadPainBrief, updateLeadContact } from "@/lib/server/lead-suite";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import type { BusinessScope } from "@/lib/business-scope";
import { googleCalendarUrl } from "@/lib/calendar-link";

// Reglas compartidas por las rutas de contactos (alta, edición y "Modificar con IA").
const CHANNELS: readonly string[] = CONTACT_CHANNELS;
const STATUSES: readonly string[] = CONTACT_STATUSES;
const FUTURE_TOLERANCE_MS = 5 * 60_000;
export const MAX_MESSAGE = 4000;
export const MAX_NOTES = 2000;

export type ContactFields = { channel: ContactChannel; contactedAt: string; status: ContactStatus; message: string; notes: string };

export const isId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9]{1,32}$/i.test(value);

/** Valida campos de contacto. Con `partial`, los ausentes se omiten; si no, canal y fecha son obligatorios. */
export function parseContactFields(body: unknown, partial: boolean): Partial<ContactFields> | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const out: Partial<ContactFields> = {};
  if (value.channel !== undefined) {
    if (typeof value.channel !== "string" || !CHANNELS.includes(value.channel)) return null;
    out.channel = value.channel as ContactChannel;
  } else if (!partial) return null;
  if (value.status !== undefined) {
    if (typeof value.status !== "string" || !STATUSES.includes(value.status)) return null;
    out.status = value.status as ContactStatus;
  }
  if (value.contactedAt !== undefined) {
    if (typeof value.contactedAt !== "string") return null;
    const time = Date.parse(value.contactedAt);
    if (!Number.isFinite(time) || time > Date.now() + FUTURE_TOLERANCE_MS) return null;
    out.contactedAt = new Date(time).toISOString();
  } else if (!partial) return null;
  for (const [key, max] of [["message", MAX_MESSAGE], ["notes", MAX_NOTES]] as const) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "string" || (value[key] as string).length > max) return null;
    out[key] = (value[key] as string).trim();
  }
  return out;
}

/** Sesión obligatoria: devuelve el userId o la respuesta de error lista. */
export async function requireUser(request: Request): Promise<{ userId: string; role: string } | { response: NextResponse }> {
  const t = errorTranslator(request);
  try {
    const session = await getCurrentUser(request);
    if (!session) return { response: NextResponse.json({ error: t("signInToContinue") }, { status: 401 }) };
    return { userId: session.user.id, role: session.user.role };
  } catch {
    return { response: NextResponse.json({ error: t("accountService") }, { status: 503 }) };
  }
}

/** Sesión + negocio activo verificado (una lectura de users): rutas de datos de Lead Suite. */
export async function requireScope(request: Request): Promise<{ userId: string; role: string; scope: BusinessScope } | { response: NextResponse }> {
  const auth = await requireUser(request);
  if ("response" in auth) return auth;
  try {
    return { ...auth, scope: await resolveBusinessScope(auth.userId) };
  } catch (error) {
    return { response: serverError(request, "business scope", error) };
  }
}

/** Error de servidor con el patrón existente (detalle solo en dev). */
export function serverError(request: Request, label: string, error: unknown) {
  const t = errorTranslator(request);
  const pb = error instanceof PocketBaseRequestError ? { status: error.status, operation: error.operation, detail: error.detail.slice(0, 500) } : null;
  const detail = pb ? `PocketBase ${pb.status}: ${pb.detail || (error as Error).message}` : error instanceof Error ? error.message : "unknown";
  console.error(`Lead Suite ${label} failed:`, error instanceof Error ? error.name : "unknown", pb ?? "");
  return NextResponse.json({ error: uiError(detail, t("generic")) }, { status: 502 });
}

// ---------- "Agregar a Google Calendar" (status Reunión) ----------
// Sin API ni scope de Calendar: se guarda en las notas el link de plantilla de Google Calendar y el usuario lo abre.

export type MeetingRequest = { start: string; durationMinutes: number };
const MEETING_MINUTES = [15, 30, 45, 60, 90, 120];
/** Línea de las notas con el link (`Calendario: https://calendar.google.com/…`); se reemplaza al volver a agendar. */
const CALENDAR_LINE = /^Calendario: https:\/\/\S+$/m;
const MEETING_DETAILS_MAX = 200;

/** Optional `meeting` object of the contact form; null when absent, "invalid" when malformed. */
export function parseMeetingRequest(body: unknown): MeetingRequest | null | "invalid" {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>).meeting : undefined;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") return "invalid";
  const value = raw as Record<string, unknown>;
  const start = typeof value.start === "string" ? Date.parse(value.start) : NaN;
  const minutes = Number(value.durationMinutes);
  if (!Number.isFinite(start) || start < Date.now() - 60 * 60_000 || !MEETING_MINUTES.includes(minutes)) return "invalid";
  return { start: new Date(start).toISOString(), durationMinutes: minutes };
}

/**
 * Appends the "Agregar a Google Calendar" link to the notes of a contact saved as Reunión (so it shows in the contact
 * history). The contact is already saved: if the link can't be built or doesn't fit the notes, the contact stays as is.
 */
export async function addMeetingLink(scope: BusinessScope, contact: LeadContact, request: MeetingRequest): Promise<{ contact: LeadContact }> {
  const brief = await getLeadPainBrief(scope, contact.leadId).catch(() => null);
  const url = googleCalendarUrl({
    title: `Reunión con ${contact.leadName}`,
    start: request.start,
    durationMinutes: request.durationMinutes,
    details: (contact.message ? contact.message : `Leadta · ${contact.leadName}`).slice(0, MEETING_DETAILS_MAX),
    email: brief?.email ?? "",
  });
  if (!url) return { contact };
  const notes = [contact.notes.replace(CALENDAR_LINE, "").trim(), `Calendario: ${url}`].filter(Boolean).join("\n");
  if (notes.length > MAX_NOTES) return { contact };
  return { contact: await updateLeadContact(scope, contact.id, { notes }) };
}
