import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { applyHookEdit } from "@/lib/hooks";
import { cleanStyle } from "@/lib/style";
import { suggestPlan, type CueWord, type TextPlan } from "@/lib/text-plan";

export const dynamic = "force-dynamic";

type Segment = { id: string; start_s: number; end_s: number; words?: CueWord[] };
type Analysis = { words?: CueWord[]; segments?: Segment[] };

/**
 * GET ?concept=<id> -> the on-screen text of that concept's clip, for the timeline editor:
 * { template, start_s, end_s, duration_s, suggested, saved, image }.
 * suggested: concept title + one cue per sung phrase (same grouping as the worker);
 * saved: the text edited for the last render, if it was made for the current cut;
 * image: a short-lived link to the first photo of the artist, as preview background.
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const conceptId = new URL(req.url).searchParams.get("concept") ?? "";
  const { sb, user } = await requireUser();

  const [{ data: t }, { data: c }] = await Promise.all([
    sb.from("tracks").select("owner_id,analysis,hook_edits").eq("id", id).maybeSingle(),
    sb.from("concepts").select("id,segment_id,template,on_screen_text").eq("track_id", id).eq("id", conceptId).maybeSingle(),
  ]);
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  if (!c) throw new HttpError(404, "concept not found");
  const analysis = (t.analysis ?? {}) as Analysis;
  const raw = (analysis.segments ?? []).find((s) => s.id === c.segment_id);
  if (!raw) throw new HttpError(404, "segment missing in analysis");
  const seg = applyHookEdit(raw, t.hook_edits, analysis.words);
  const suggested = suggestPlan(c.template, c.on_screen_text ?? "", seg.words, seg.start_s, seg.end_s);

  const [{ data: prev }, { data: photo }] = await Promise.all([
    sb.from("clips").select("style").eq("track_id", id).eq("concept_id", c.id).is("revision_of", null).order("created_at", { ascending: false }).limit(1),
    sb.from("assets").select("storage_key").eq("track_id", id).eq("kind", "image").order("created_at").limit(1),
  ]);
  const last = cleanStyle(prev?.[0]?.style);
  const sameCut = last?.text_span && Math.abs(last.text_span[0] - seg.start_s) < 0.01 && Math.abs(last.text_span[1] - seg.end_s) < 0.01;
  const saved: TextPlan | null = last?.text_cues && sameCut ? { header_text: last.header_text ?? suggested.header_text, text_cues: last.text_cues } : null;

  let image: string | null = null;
  if (photo?.[0]?.storage_key) {
    const { data } = await sb.storage.from(env.storageBucket).createSignedUrl(photo[0].storage_key, 900);
    image = data?.signedUrl ?? null;
  }

  return NextResponse.json({
    template: c.template, start_s: seg.start_s, end_s: seg.end_s, duration_s: Math.round((seg.end_s - seg.start_s) * 100) / 100,
    suggested, saved, image,
  }, { headers: { "Cache-Control": "no-store" } });
});
