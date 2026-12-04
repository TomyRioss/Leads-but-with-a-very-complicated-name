import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { errorTranslator } from "@/lib/server/locale";
import { recordOwnerAction } from "@/lib/server/owner-audit";
import { clearSupportOnly, leaveSupportCookies, logSupport, readSupportOwner, supportModeActive } from "@/lib/server/support-mode";

/**
 * Salir del Modo Apoyo: valida la sesión original del owner guardada al entrar y se la devuelve.
 * Sin cookie de apoyo = 401; con cookie que ya no es de un owner válido = se limpia y 401. Vive bajo /api/auth/ para que
 * también la alcance una cuenta con prueba vencida.
 */
export async function POST(request: Request) {
  const t = errorTranslator(request);
  if (!sameOrigin(request)) return NextResponse.json({ error: t("supportBlocked") }, { status: 403 });
  if (!supportModeActive(request)) return NextResponse.json({ error: t("signInToContinue") }, { status: 401 });
  try {
    const owner = await readSupportOwner(request);
    if (!owner) {
      const response = NextResponse.json({ error: t("signInToContinue") }, { status: 401 });
      clearSupportOnly(response);
      return response;
    }
    const target = await getCurrentUser(request).catch(() => null);
    const response = NextResponse.json({ ok: true });
    leaveSupportCookies(response, owner.token);
    response.headers.set("Cache-Control", "no-store");
    const identity = { id: owner.user.id, email: owner.user.email };
    const targetInfo = { id: target?.user.id ?? "", email: target?.user.email ?? "" };
    logSupport("end", identity, targetInfo);
    await recordOwnerAction(request, identity, { action: "support.end", targetType: "user", targetId: targetInfo.id, targetLabel: targetInfo.email });
    return response;
  } catch (error) {
    console.error("Leadta support mode exit failed:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
}
