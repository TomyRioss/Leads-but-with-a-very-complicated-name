import { NextResponse } from "next/server";
import { customMcpClientMetadataDocument } from "@/lib/server/mcp/custom-oauth";

export async function GET() {
  try {
    return NextResponse.json(customMcpClientMetadataDocument(), {
      headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=3600", "Access-Control-Allow-Origin": "*" },
    });
  } catch {
    return NextResponse.json({ error: "metadata_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
