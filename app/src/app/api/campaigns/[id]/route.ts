import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { CAMPAIGN_BUCKET, getCampaign } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const campaign = await getCampaign(id);
  if (!campaign) throw new HttpError(404, "campaign not found");
  return NextResponse.json({ campaign });
});

/** Șterge campania: fișierele ei din bucket, apoi rândul (cascade la campaign_assets). Pozele artistului rămân. */
export const DELETE = handle(async (_req, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const { data: assets } = await sb.from("campaign_assets").select("storage_key").eq("campaign_id", id);
  const keys = (assets ?? []).map((a) => a.storage_key);
  if (keys.length) await sb.storage.from(CAMPAIGN_BUCKET).remove(keys);
  const { error, count } = await sb.from("campaigns").delete({ count: "exact" }).eq("id", id);
  if (error) throw error;
  if (!count) throw new HttpError(404, "campaign not found");
  return NextResponse.json({ ok: true, removed_files: keys.length });
});
