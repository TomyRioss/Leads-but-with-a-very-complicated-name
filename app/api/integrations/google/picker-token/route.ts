import { GoogleNotConnectedError, getDriveAccessToken } from "@/lib/server/google-connections";
import { guardActive } from "@/lib/server/teams/guard";
import { isConfigured, json, requireUser } from "../_shared";

/** Access token de corta vida SOLO para abrir Google Picker en el navegador del propio usuario. Nunca se loguea. */
export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isConfigured()) return json({ error: "not_configured" }, 503);
  try {
    // El token de Drive se entrega para elegir archivos del negocio (administrar la integración): owner y admin.
    const grant = await guardActive(user.id, "integrations_manage");
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    return json({ accessToken: await getDriveAccessToken(grant.scope.userId, grant.scope.businessId) });
  } catch (error) {
    if (error instanceof GoogleNotConnectedError) return json({ error: "not_connected" }, 409);
    console.error("Google Drive picker token failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "token_failed" }, 503);
  }
}
