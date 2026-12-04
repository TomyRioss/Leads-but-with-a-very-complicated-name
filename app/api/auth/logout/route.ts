import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/server/auth";
import { clearSupportOnly } from "@/lib/server/support-mode";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  clearSupportOnly(response); // cerrar sesión también termina el Modo Apoyo (sin bloqueos huérfanos)
  return response;
}
