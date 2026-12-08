import { NextResponse } from "next/server";
import { withRefreshedSession } from "@/lib/server/auth";
import { metaContextFromRequest } from "@/lib/server/meta-capi";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { cancelUserSubscriptions, getCurrentSubscription, startCheckout } from "@/lib/server/subscriptions";
import { billingAllowed } from "@/lib/server/teams/guard";
import { fail, session } from "./_shared";
import { supportBlocked } from "@/lib/server/support-mode";

// The session user's paid plan: GET current, POST starts a Mercado Pago checkout ({ url } to redirect to), DELETE cancels it.

/** Where Mercado Pago sends the payer back (it appends ?preapproval_id=…). APP_URL like the other absolute URLs. */
const backUrl = (request: Request) =>
  new URL("/api/subscriptions/confirm", process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : new URL(request.url).origin)).toString();

export async function GET(request: Request) {
  const current = await session(request);
  if (current === undefined) return NextResponse.json({ error: "service" }, { status: 503 });
  if (!current) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  try {
    return withRefreshedSession(NextResponse.json({ subscription: await getCurrentSubscription(current.user.id) }), current.token);
  } catch (error) {
    return fail(error, "lookup");
  }
}

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const current = await session(request);
  if (current === undefined) return NextResponse.json({ error: "service" }, { status: 503 });
  if (!current) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { planId?: unknown };
  try {
    // Facturación solo del dueño: con un negocio ajeno activo (admin / vendedor) no se inicia el checkout.
    if (!(await billingAllowed(current.user))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    return withRefreshedSession(NextResponse.json(await startCheckout(current.user, typeof body.planId === "string" ? body.planId : "", backUrl(request), metaContextFromRequest(request))), current.token);
  } catch (error) {
    return fail(error, "checkout");
  }
}

export async function DELETE(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const current = await session(request);
  if (current === undefined) return NextResponse.json({ error: "service" }, { status: 503 });
  if (!current) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  try {
    if (!(await billingAllowed(current.user))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    await cancelUserSubscriptions(current.user.id);
    return withRefreshedSession(NextResponse.json({ ok: true }), current.token);
  } catch (error) {
    return fail(error, "cancel");
  }
}
