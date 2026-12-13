import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { aiBody, aiPlan, isAiMode, isAiEngine, toCast, type AiTrend } from "@/lib/ai-shots";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { applyHookEdit } from "@/lib/hooks";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Word = { w: string; start_s: number; end_s: number };
type Segment = { id: string; start_s: number; end_s: number; words?: Word[]; kind?: string; features?: { energy?: number } };
type Analysis = { words?: Word[]; segments?: Segment[]; tempo_bpm?: number };

/**
 * POST { concept_id, image: "mix" | "only" | "secventa", idea?, trend? } -> the AI director's proposal,
 * BEFORE any video cost (worker /ai-plan, LLM only, ~20–40 s): what it understood from the song,
 * the shots (or the one continuous take), estimated cost and minutes. The user edits it and sends
 * it back as `plan` to /api/tracks/[id]/render.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { concept_id?: unknown; image?: unknown; idea?: unknown; scene?: unknown; trend?: unknown; engine?: unknown; cast?: unknown; artist_ref?: unknown };
  if (typeof body.concept_id !== "string") throw new HttpError(400, "concept_id lipsă");
  if (!isAiMode(body.image)) throw new HttpError(400, "image trebuie să fie mix | only | secventa");
  const idea = typeof body.idea === "string" && body.idea.trim() ? body.idea.trim().slice(0, 500) : null;
  const scene = typeof body.scene === "string" && body.scene.trim() ? body.scene.trim().slice(0, 800) : null;
  const engine = isAiEngine(body.engine) ? body.engine : null;
  const cast = toCast(body.cast, engine === "seedance" && body.artist_ref === true);
  const trend = body.trend && typeof body.trend === "object" ? (body.trend as AiTrend) : null;

  const { data: t } = await sb.from("tracks").select("id,owner_id,title,artist,status,analysis,hook_edits").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  if (t.status !== "ANALYZED") throw new HttpError(409, "track is not analyzed yet");
  const { data: concept } = await sb.from("concepts").select("id,segment_id,template,on_screen_text,description,hashtags,creator_brief")
    .eq("track_id", id).eq("id", body.concept_id).maybeSingle();
  if (!concept) throw new HttpError(404, "concept not found");
  const analysis = (t.analysis ?? {}) as Analysis;
  const raw = (analysis.segments ?? []).find((s) => s.id === concept.segment_id);
  if (!raw) throw new HttpError(409, `segment ${concept.segment_id} missing in analysis`);
  const seg = applyHookEdit(raw, t.hook_edits, analysis.words);

  const plan = await aiPlan(aiBody({ trackId: id, title: t.title, artist: t.artist, analysis, seg, concept, mode: body.image, idea, scene, trend, engine, cast }));
  return NextResponse.json(plan);
});
