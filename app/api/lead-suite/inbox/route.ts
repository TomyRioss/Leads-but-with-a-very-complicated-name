import { NextResponse } from "next/server";
import { decodeBoxCursor, parseAccountFilter, parseChannelFilter } from "@/lib/message-boxes";
import { listInbox } from "@/lib/server/message-boxes";
import { parseSellerFilter } from "@/lib/whatsapp-share";
import { errorTranslator } from "@/lib/server/locale";
import { requireScope, serverError } from "../contacts/validate";

/** Inbox: conversaciones donde un lead respondió (más reciente primero, una por lead), del negocio activo y según el rol. ?account=all|own|business&channel=all|whatsapp|email&seller=all|<id>&cursor=. `seller` solo lo usan dueño/admin (chats de vendedores que compartieron su WhatsApp). */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  const params = new URL(request.url).searchParams;
  const account = parseAccountFilter(params.get("account"));
  const channel = parseChannelFilter(params.get("channel"));
  const seller = parseSellerFilter(params.get("seller"));
  const token = params.get("cursor");
  const cursor = token ? decodeBoxCursor(token) : null;
  if (!account || !channel || !seller || (token && !cursor)) return NextResponse.json({ error: errorTranslator(request)("generic") }, { status: 400 });
  try {
    return NextResponse.json(await listInbox(auth.scope, { account, channel, cursor, seller }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError(request, "inbox", error);
  }
}
