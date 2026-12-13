import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { artistName, callWorker, loadCampaign } from "@/lib/campaign-worker";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

const LANGS = ["ro", "en", "es", "fr", "it", "de"] as const;

/** POST { lang?, tone?, duration_s? } -> textul vocii pe măsura video-ului (worker /campaign-voiceover-script). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const b = (await req.json().catch(() => ({}))) as { lang?: unknown; tone?: unknown; duration_s?: unknown };
  const c = await loadCampaign(sb, id);
  const lang = LANGS.includes(b.lang as (typeof LANGS)[number]) ? (b.lang as string) : "ro";
  const duration = typeof b.duration_s === "number" && b.duration_s >= 3 && b.duration_s <= 60 ? b.duration_s : c.duration_s;
  const out = await callWorker<{ script: string; cuvinte: number; secunde_estimate: number }>("/campaign-voiceover-script", {
    campaign_id: id,
    duration_s: duration,
    lang,
    tone: typeof b.tone === "string" && b.tone.trim() ? b.tone.trim().slice(0, 200) : null,
    request: c.prompt,
    artist: artistName(c),
    product_name: c.product_name,
    product_description: c.product_description,
    brand_name: c.brand_name,
    video_prompt: c.video_prompt?.slice(0, 6000) ?? null,
  });
  return NextResponse.json(out);
});
