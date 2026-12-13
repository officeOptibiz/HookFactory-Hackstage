import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST { campaign_id, recipient, ttl_minutes? } -> { url, expires_at }
 * Link for a juror to approve a campaign's videos. The raw token exists only in this response.
 */
export const POST = handle(async (req: Request) => {
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => null)) as { campaign_id?: unknown; recipient?: unknown; ttl_minutes?: unknown } | null;
  if (typeof body?.campaign_id !== "string" || typeof body?.recipient !== "string" || !body.recipient.trim()) {
    throw new HttpError(400, "campaign_id and recipient required");
  }
  const ttl = typeof body.ttl_minutes === "number" ? body.ttl_minutes : env.magicLinkTtlMinutes;
  const { data, error } = await sb.rpc("create_campaign_magic_link", { p_campaign_id: body.campaign_id, p_recipient: body.recipient, p_ttl_minutes: ttl });
  if (error) throw error;
  const { token, expires_at } = data as { token: string; expires_at: string };
  const fwdHost = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const fwdProto = req.headers.get("x-forwarded-proto") ?? "https";
  const origin = env.appBaseUrl || (fwdHost && !fwdHost.startsWith("localhost") ? `${fwdProto.split(",")[0]}://${fwdHost}` : new URL(req.url).origin);
  return NextResponse.json({ url: `${origin.replace(/\/$/, "")}/c/${token}`, expires_at }, { status: 201 });
});
