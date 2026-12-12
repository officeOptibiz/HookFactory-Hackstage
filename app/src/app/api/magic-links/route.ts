import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST { track_id, recipient, ttl_minutes? } -> { url, expires_at }
 * The raw token exists only in this response; Postgres stores its sha256.
 */
export const POST = handle(async (req: Request) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => null)) as { track_id?: unknown; recipient?: unknown; ttl_minutes?: unknown } | null;
  if (typeof body?.track_id !== "string" || typeof body?.recipient !== "string" || !body.recipient.trim()) {
    throw new HttpError(400, "track_id and recipient required");
  }
  const ttl = typeof body.ttl_minutes === "number" ? body.ttl_minutes : env.magicLinkTtlMinutes;
  const { data, error } = await sb.rpc("create_magic_link", { p_track_id: body.track_id, p_recipient: body.recipient, p_ttl_minutes: ttl });
  if (error) throw error;
  const { token, expires_at } = data as { token: string; expires_at: string };
  // Behind Railway's proxy req.url is http://localhost:8080: prefer the public host.
  const fwdHost = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const fwdProto = req.headers.get("x-forwarded-proto") ?? "https";
  const origin = env.appBaseUrl || (fwdHost && !fwdHost.startsWith("localhost") ? `${fwdProto.split(",")[0]}://${fwdHost}` : new URL(req.url).origin);
  return NextResponse.json({ url: `${origin.replace(/\/$/, "")}/a/${token}`, expires_at }, { status: 201 });
});
