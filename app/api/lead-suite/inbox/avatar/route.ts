import { NextResponse } from "next/server";
import { scopeActorId } from "@/lib/business-scope";
import { getUserLead } from "@/lib/server/lead-suite";
import { rateLimited } from "@/lib/server/rate-limit";
import { authorizeShared, fetchAvatar } from "@/lib/server/shared-whatsapp";
import { isId } from "@/lib/server/teams/access";
import { readSellerChannels } from "@/lib/server/teams/send-accounts";
import { getLeadWhatsApp } from "@/lib/server/whatsapp";
import { requireScope } from "../../contacts/validate";

const none = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "private, max-age=300" } });

/**
 * Foto de perfil de WhatsApp de un lead, desde la sesión que tiene el chat. ?leadId=&account=own|business&sender=<userId>
 * Autoriza igual que el Inbox: negocio = dueño/admin (o vendedor con la cuenta del negocio habilitada); cuenta personal = su dueño, o dueño/admin si la compartió.
 * 404 sin foto (la vista cae a iniciales). Las bytes salen del CDN de WhatsApp, validado y acotado; nunca se reenvía la URL.
 */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  if (rateLimited(`inbox-avatar:${auth.userId}`, 240, 60_000)) return none(429);
  const params = new URL(request.url).searchParams;
  const leadId = params.get("leadId") ?? "";
  const account = params.get("account");
  const sender = params.get("sender") ?? "";
  if (!isId(leadId) || (account !== "own" && account !== "business") || (sender && !isId(sender))) return none(400);
  const { scope } = auth;
  if (!scope.businessId || !(await getUserLead(scope, leadId).catch(() => null))) return none(404);
  const role = scope.role ?? "owner";
  const actorId = scopeActorId(scope);

  let session: { userId: string; businessId?: string; personal: string | false } | null = null;
  if (account === "business") {
    if (role === "seller" && !(await readSellerChannels(scope.businessId)).whatsapp) return none(403);
    session = { userId: scope.userId, businessId: scope.businessId, personal: false };
  } else if (!sender || sender === actorId) {
    // Mi propia cuenta de WhatsApp (solo vendedores tienen una).
    if (role !== "seller") return none(404);
    session = { userId: actorId, personal: scope.userId };
  } else {
    const access = await authorizeShared(scope, sender, "read");
    if (!access.ok) return none(access.status === 404 ? 404 : 403);
    session = { userId: access.sellerId, personal: access.ownerId };
  }

  const phone = await getLeadWhatsApp(scope.userId, leadId).catch(() => "");
  if (!phone) return none(404);
  const image = await fetchAvatar(session, phone);
  if (!image) return none(404);
  return new NextResponse(image.bytes, { headers: { "Content-Type": image.type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
