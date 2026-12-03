import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { AutoUpdateUnavailableError, getAutoUpdatePreference, setAutoUpdatePreference } from "@/lib/server/contacts-auto-update";
import { can } from "@/lib/teams";
import { requireScope, serverError } from "../contacts/validate";

const noStore = { "Cache-Control": "no-store" };

/**
 * Preferencia "Actualización Automática" de la cuenta dueña del negocio activo (el cron revisa los contactos del dueño).
 * `available: false` = migración sin aplicar.
 */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  try {
    return NextResponse.json(await getAutoUpdatePreference(auth.scope.userId), { headers: noStore });
  } catch (error) {
    return serverError(request, "Auto update preference", error);
  }
}

/** `{ enabled: boolean }`. */
export async function PUT(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  // Usa la sesión de WhatsApp del negocio: la cambia quien gestiona integraciones (el vendedor solo la usa).
  if (!can(auth.scope.role, "integrations_manage")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    return NextResponse.json(await setAutoUpdatePreference(auth.scope.userId, body.enabled), { headers: noStore });
  } catch (error) {
    if (error instanceof AutoUpdateUnavailableError) return NextResponse.json({ error: "unavailable" }, { status: 503 });
    return serverError(request, "Auto update preference", error);
  }
}
