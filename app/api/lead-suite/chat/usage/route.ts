import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { checkAiDailyLimit } from "@/lib/server/ai-daily-limit";
import { getGmailUsage } from "@/lib/server/gmail-daily-usage";
import { getDailySends } from "@/lib/server/daily-sends";
import { whatsAppMonthlyUsage } from "@/lib/server/scheduled-messages";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

export async function GET(request: Request) {
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: "account_service" }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });

  try {
    // Cupos de Gmail / WhatsApp / IA: los del plan del dueño del negocio activo.
    const { userId: payerId } = await resolveBusinessScope(session.user.id);
    const [gmail, whatsapp, ai, today] = await Promise.all([
      getGmailUsage(payerId),
      whatsAppMonthlyUsage(payerId),
      checkAiDailyLimit(session.user, payerId),
      getDailySends(session.user.id),
    ]);
    return NextResponse.json({
      gmail,
      // Monthly (plan cap): sent + queued + scheduled.
      whatsapp: { used: whatsapp.used, limit: whatsapp.limit },
      // Enviados hoy por quien consulta (hora de Buenos Aires): solo informativo, sin tope; no reemplaza los medidores del plan.
      today,
      // null = no free AI cap (owner or active plan).
      ai: ai.unlimited ? null : { used: Math.min(ai.limit, ai.used), limit: ai.limit },
    });
  } catch {
    return NextResponse.json({ error: "usage_unavailable" }, { status: 503 });
  }
}
