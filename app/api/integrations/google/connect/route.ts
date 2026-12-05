import { NextResponse, type NextRequest } from "next/server";
import { supportBlocked } from "@/lib/server/support-mode";
import { parseGoogleFeatures } from "@/lib/server/google-connections";
import { guardActive } from "@/lib/server/teams/guard";
import { NONCE_COOKIE, STATE_TTL_SECONDS, appOrigin, createState, driveScopes, isConfigured, noStore, redirectUri, redirectWithFlash, requireUser, safeReturnTo } from "../_shared";

export async function GET(request: NextRequest) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  const origin = appOrigin();
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const user = await requireUser(request);
  if (!user) return noStore(NextResponse.redirect(new URL("/login", origin)));
  // Sin ?features=… se conecta Drive (el botón histórico). Cada botón pide solo su permiso.
  const requested = parseGoogleFeatures(request.nextUrl.searchParams.get("features"));
  const features = requested.length ? requested : (["drive"] as const);
  if (!isConfigured()) return redirectWithFlash(returnTo, "not_configured", features[0]);

  // La conexión es por negocio: se liga al negocio activo verificado en el servidor. Conectar Google es de owner y admin (integrations_manage).
  const grant = await guardActive(user.id, "integrations_manage").catch(() => null);
  if (!grant?.ok) return redirectWithFlash(returnTo, "error", features[0]);
  const businessId = grant.scope.businessId;
  const { state, nonce } = createState(user.id, businessId, returnTo);
  const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizeUrl.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    // Consentimiento incremental: solo los permisos de las features pedidas (?features=gmail | drive); include_granted_scopes conserva lo ya concedido.
    scope: driveScopes(features).join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    login_hint: user.email,
    state,
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(NONCE_COOKIE, nonce, { httpOnly: true, secure: origin.startsWith("https://"), sameSite: "lax", path: "/api/integrations/google", maxAge: STATE_TTL_SECONDS });
  return noStore(response);
}
