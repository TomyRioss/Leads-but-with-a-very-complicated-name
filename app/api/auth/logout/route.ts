import { NextResponse } from "next/server";
import { signOutSession } from "@/lib/server/auth";
import { clearSupportOnly } from "@/lib/server/support-mode";

export async function POST(request: Request) {
  const response = NextResponse.json({ ok: true });
  signOutSession(request, response);
  clearSupportOnly(response); // cerrar sesión también termina el Modo Apoyo (sin bloqueos huérfanos)
  return response;
}
