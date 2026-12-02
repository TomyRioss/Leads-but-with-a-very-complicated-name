import { getConnection, grantedFeatures } from "@/lib/server/google-connections";
import { isConfigured, json, requireUser } from "../_shared";

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isConfigured()) return json({ configured: false, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
  try {
    const connection = await getConnection(user.id);
    const granted = grantedFeatures(connection?.scopes);
    return json({
      configured: true,
      connected: Boolean(connection),
      email: connection?.googleEmail ?? "",
      files: connection?.files ?? [],
      // Cada permiso se concede por separado: Drive (drive.file) y Gmail (gmail.send).
      features: { drive: granted.includes("drive"), gmail: granted.includes("gmail") },
    });
  } catch (error) {
    console.error("Google Drive status failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "status_failed" }, 503);
  }
}
