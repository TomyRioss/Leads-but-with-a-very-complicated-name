import { NextResponse } from "next/server";
import { decodeBoxCursor, parseAccountFilter, parseChannelFilter } from "@/lib/message-boxes";
import { listOutbox } from "@/lib/server/message-boxes";
import { errorTranslator } from "@/lib/server/locale";
import { requireScope, serverError } from "../contacts/validate";

/** Outbox (mensajes enviados): WhatsApp y correo del negocio activo, más nuevo primero, según el rol. ?account=&channel=&q=&cursor= */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  const params = new URL(request.url).searchParams;
  const account = parseAccountFilter(params.get("account"));
  const channel = parseChannelFilter(params.get("channel"));
  const token = params.get("cursor");
  const cursor = token ? decodeBoxCursor(token) : null;
  if (!account || !channel || (token && !cursor)) return NextResponse.json({ error: errorTranslator(request)("generic") }, { status: 400 });
  try {
    return NextResponse.json(await listOutbox(auth.scope, { account, channel, cursor, q: params.get("q") ?? undefined }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError(request, "outbox", error);
  }
}
