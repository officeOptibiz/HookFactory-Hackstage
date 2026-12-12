import { NextResponse } from "next/server";
import { dataMode, env } from "@/lib/env";

export const dynamic = "force-dynamic";

// Railway healthcheck. Never exposes secrets, only whether things are configured.
export function GET() {
  return NextResponse.json({
    ok: true,
    mode: dataMode,
    configured: {
      supabase: Boolean(env.supabaseUrl && env.supabaseKey),
      worker: Boolean(env.workerUrl && env.workerToken),
    },
  });
}
