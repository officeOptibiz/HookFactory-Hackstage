import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { handle, HttpError } from "@/lib/http";
import { trendConceptId, type TrendsData } from "@/lib/trends";

export const dynamic = "force-dynamic";

const TEMPLATES = new Set(["karaoke", "pov", "beat_montage"]);

/**
 * POST { match: number } -> { concept_id, idea }
 * "Randează din trend": the stored match's concept becomes a row in concepts
 * (trend = trend name), then the page renders it with the normal render route,
 * passing `idea` for AI shots.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { match?: unknown };
  const i = typeof body.match === "number" ? body.match : -1;

  const { data: t } = await sb.from("tracks").select("id,owner_id,trends,analysis").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const m = ((t.trends ?? null) as TrendsData | null)?.matches?.[i];
  if (!m?.concept) throw new HttpError(404, "potrivirea nu mai există, reîmprospătează trendurile");
  const segIds = new Set(((t.analysis as { segments?: { id: string }[] } | null)?.segments ?? []).map((s) => s.id));
  const c = m.concept;
  if (!segIds.has(c.segment_id) || !TEMPLATES.has(c.template)) throw new HttpError(422, "conceptul din trend nu se potrivește cu analiza");

  const conceptId = trendConceptId(m);
  const { error } = await sb.from("concepts").upsert({
    track_id: id, id: conceptId, segment_id: c.segment_id, template: c.template,
    on_screen_text: (c.on_screen_text || m.text_pe_ecran || m.trend).slice(0, 300),
    description: (c.description || m.idee || "").slice(0, 2000),
    hashtags: (c.hashtags ?? m.hashtags ?? []).slice(0, 15).map((h) => (h.startsWith("#") ? h : `#${h}`)),
    creator_brief: m.idee?.slice(0, 2000) ?? null,
    trend: m.trend.slice(0, 200),
  }, { onConflict: "track_id,id" });
  if (error) throw error;
  return NextResponse.json({ concept_id: conceptId, idea: m.idee ?? null });
});
