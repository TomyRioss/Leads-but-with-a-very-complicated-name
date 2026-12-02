// "Agregar a Google Calendar": URL de plantilla pública (calendar.google.com/calendar/render). No usa la API ni ningún scope de OAuth.
// Pura y sin dependencias de servidor: la usan los casos de uso del servidor y los selfchecks.

const RENDER_URL = "https://calendar.google.com/calendar/render";
const MAX_TITLE = 300;
const MAX_DETAILS = 1_000;
const MAX_LOCATION = 300;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export type CalendarLinkInput = {
  title: string;
  /** Inicio de la reunión (instante absoluto). */
  start: Date | string;
  /** Duración en minutos (por defecto 30). Se ignora si se da `end`. */
  durationMinutes?: number;
  end?: Date | string;
  details?: string;
  location?: string;
  /** Email del contacto: se agrega como invitado (parámetro `add`). Si no es un email válido, se omite. */
  email?: string;
};

/** Instante → `YYYYMMDDTHHMMSSZ` en UTC, el formato de `dates` de Google Calendar. */
export function calendarUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** encodeURIComponent + los caracteres que deja sin codificar y rompen un link markdown (paréntesis, comilla, asterisco, !). */
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

const toDate = (value: Date | string | undefined) => (value === undefined ? null : value instanceof Date ? value : new Date(value));
const clean = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** URL para crear el evento en Google Calendar, o null si el título está vacío o las fechas son inválidas. */
export function googleCalendarUrl(input: CalendarLinkInput): string | null {
  const title = clean(input.title, MAX_TITLE);
  const start = toDate(input.start);
  if (!title || !start || Number.isNaN(start.getTime())) return null;
  const minutes = Number.isFinite(input.durationMinutes) && Number(input.durationMinutes) > 0 ? Number(input.durationMinutes) : 30;
  const end = toDate(input.end) ?? new Date(start.getTime() + minutes * 60_000);
  if (Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) return null;

  const parts = [
    "action=TEMPLATE",
    `text=${encode(title)}`,
    // Las barras separan inicio y fin: no se codifican.
    `dates=${calendarUtcStamp(start)}/${calendarUtcStamp(end)}`,
  ];
  const details = (input.details ?? "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_DETAILS);
  if (details) parts.push(`details=${encode(details)}`);
  const location = clean(input.location, MAX_LOCATION);
  if (location) parts.push(`location=${encode(location)}`);
  const email = (input.email ?? "").trim();
  if (EMAIL.test(email)) parts.push(`add=${encode(email)}`);
  return `${RENDER_URL}?${parts.join("&")}`;
}
