import { NextResponse } from "next/server";
import { parseFollowupInput } from "@/lib/followups";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { FollowupInputError, FollowupsUnavailableError, followupHasPlan, readFollowupState, saveFollowupRule } from "@/lib/server/followups";
import { can } from "@/lib/teams";
import { requireScope, serverError } from "../contacts/validate";

const noStore = { "Cache-Control": "no-store" };

/** Regla de "Seguimiento automático" del negocio activo. `available: false` = migración sin aplicar. */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  const { userId, businessId } = auth.scope;
  // Sin negocio activo no hay regla que mostrar: la UI la deja deshabilitada.
  if (!businessId) return NextResponse.json({ error: "no_business" }, { status: 409, headers: noStore });
  try {
    return NextResponse.json(await readFollowupState(userId, businessId), { headers: noStore });
  } catch (error) {
    return serverError(request, "Followups", error);
  }
}

/** Body parcial `{ enabled?, steps?, sendHour?, timezone?, templateWhatsapp?, templateGmail? }`. 400 invalid | 403 forbidden | 409 no_business | 503 unavailable. */
export async function PUT(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  // Envía por el WhatsApp / Gmail del negocio: lo configura quien gestiona integraciones.
  if (!can(auth.scope.role, "integrations_manage")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { userId, businessId } = auth.scope;
  if (!businessId) return NextResponse.json({ error: "no_business" }, { status: 409, headers: noStore });
  try {
    const input = parseFollowupInput(await request.json().catch(() => null), await followupHasPlan(userId));
    if (!input) return NextResponse.json({ error: "invalid" }, { status: 400 });
    return NextResponse.json(await saveFollowupRule(userId, businessId, input), { headers: noStore });
  } catch (error) {
    if (error instanceof FollowupInputError) return NextResponse.json({ error: "invalid" }, { status: 400 });
    if (error instanceof FollowupsUnavailableError) return NextResponse.json({ error: "unavailable" }, { status: 503 });
    return serverError(request, "Followups", error);
  }
}
