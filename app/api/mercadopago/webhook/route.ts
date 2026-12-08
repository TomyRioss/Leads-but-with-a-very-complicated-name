import { NextResponse } from "next/server";
import { isMercadoPagoConfigured, isValidWebhookSignature } from "@/lib/server/mercadopago";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";
import { handleMercadoPagoEvent, logMpWebhook } from "@/lib/server/subscriptions";

// Mercado Pago webhooks (topics subscription_preapproval, subscription_authorized_payment; others are acknowledged).
// The x-signature covers data.id (query string), x-request-id and ts, not the body. Non-2xx makes Mercado Pago retry,
// so only processing failures return 500.

export async function POST(request: Request) {
  const startedAt = Date.now();
  if (!isMercadoPagoConfigured() || !isPocketBaseConfigured()) {
    logMpWebhook("error", "received", { outcome: "not_configured", status: 503, mercadoPago: isMercadoPagoConfigured(), pocketBase: isPocketBaseConfigured() });
    return new NextResponse(null, { status: 503 });
  }

  const payload = await request.json().catch(() => null) as { type?: unknown; data?: { id?: unknown } } | null;
  const query = new URL(request.url).searchParams;
  const dataId = query.get("data.id") ?? (payload?.data?.id === undefined ? "" : String(payload.data.id));
  const signature = { signature: request.headers.get("x-signature") ?? "", requestId: request.headers.get("x-request-id") ?? "", dataId };
  const topic = typeof payload?.type === "string" ? payload.type : query.get("type") ?? "";
  const signatureValid = isValidWebhookSignature(signature);
  const base = { topic, dataId, requestId: signature.requestId, hasSignature: Boolean(signature.signature), signatureValid };
  logMpWebhook("info", "received", base);
  if (!signatureValid) {
    logMpWebhook("error", "done", { ...base, outcome: "invalid_signature", status: 401, durationMs: Date.now() - startedAt });
    return new NextResponse(null, { status: 401 });
  }

  try {
    await handleMercadoPagoEvent(topic, dataId);
    logMpWebhook("info", "done", { ...base, outcome: "processed", status: 200, durationMs: Date.now() - startedAt });
    return new NextResponse(null, { status: 200 });
  } catch (error) {
    console.error("Mercado Pago webhook failed", topic, error instanceof Error ? error.name : "unknown");
    logMpWebhook("error", "done", { ...base, outcome: "failed", status: 500, durationMs: Date.now() - startedAt, errorName: error instanceof Error ? error.name : "unknown", error: error instanceof Error ? error.message.slice(0, 300) : "unknown error" });
    return new NextResponse(null, { status: 500 });
  }
}
