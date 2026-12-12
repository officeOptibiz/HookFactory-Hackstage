import { after, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { applyHookEdit } from "@/lib/hooks";
import { STALE_RENDER_MS } from "@/lib/live";
import { cleanStyle, type ClipStyle } from "@/lib/style";
import { cleanPlan } from "@/lib/text-plan";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

type Word = { w: string; start_s: number; end_s: number };
type Segment = { id: string; start_s: number; end_s: number; words?: Word[] };
type Analysis = { beats_s?: number[]; words?: Word[]; segments?: Segment[] };
type ConceptRow = {
  id: string; segment_id: string; template: string; on_screen_text: string;
  description: string; hashtags: string[]; creator_brief: string | null;
};

const MAX_PER_CALL = 9;
/** AI shots per clip (worker defaults) and per request: the worker caps generation at 20 shots / day. */
const AI_SHOTS = { mix: 3, only: 6 } as const;
const MAX_AI_SHOTS_PER_CALL = 12;
type AiMode = keyof typeof AI_SHOTS;
type AiShot = { storage_key: string; ce_arata?: string | null };

/**
 * POST { concept_ids?: string[], subtitles?: "word" | "phrase", style?: ClipStyle,
 *        image?: "video" | "mix" | "only", idea?: string,
 *        texts?: { [concept_id]: { header_text, text_cues } } } -> 202 { clips: [...] }
 * texts: on-screen text edited on the timeline (lib/text-plan.ts), merged into that concept's style.
 * image "mix" / "only": for each clip the worker first generates AI shots (POST /ai-shots,
 * minutes; the clip shows "se generează cadrele AI…"), then renders with ai_shot_urls + ai_mode.
 * Without concept_ids: every concept of the track. For each concept, start_render()
 * opens a clip in RENDERING; after the response the app calls the worker's POST /render
 * one clip at a time (contracts/README.md) and records the result with finish_render().
 * The worker uploads the mp4 to clips/<track_id>/<clip_id>.mp4 in the same bucket.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { concept_ids?: unknown; subtitles?: unknown; style?: unknown; image?: unknown; idea?: unknown; texts?: unknown };
  const texts = body.texts && typeof body.texts === "object" ? (body.texts as Record<string, unknown>) : {};
  const subtitles = body.subtitles === "phrase" ? "phrase" : "word";
  const aiMode: AiMode | null = body.image === "mix" || body.image === "only" ? body.image : null;
  const idea = typeof body.idea === "string" && body.idea.trim() ? body.idea.trim().slice(0, 500) : null;

  const { data: t } = await sb.from("tracks").select("id,owner_id,status,storage_key,analysis,hook_edits").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  if (t.status !== "ANALYZED") throw new HttpError(409, "track is not analyzed yet");
  const analysis = (t.analysis ?? {}) as Analysis;

  // One render queue per track at a time. Clips left in RENDERING by an interrupted
  // queue (app restart) are closed as failed so they stop blocking.
  const { data: open } = await sb.from("clips").select("id,updated_at").eq("track_id", id).eq("status", "RENDERING");
  const cutoff = Date.now() - STALE_RENDER_MS;
  const stale = (open ?? []).filter((c) => new Date(c.updated_at).getTime() < cutoff);
  for (const c of stale) await sb.rpc("finish_render", { p_clip_id: c.id, p_ok: false, p_error: "render interrupted (timeout)" });
  if ((open?.length ?? 0) > stale.length) throw new HttpError(409, "o randare e deja în curs pentru piesa asta");

  let q = sb.from("concepts").select("id,segment_id,template,on_screen_text,description,hashtags,creator_brief").eq("track_id", id).order("id");
  if (Array.isArray(body.concept_ids) && body.concept_ids.length) q = q.in("id", body.concept_ids.filter((x) => typeof x === "string"));
  const { data: concepts, error: cErr } = await q;
  if (cErr) throw cErr;
  if (!concepts?.length) throw new HttpError(404, "no concepts to render");
  if (aiMode && concepts.length * AI_SHOTS[aiMode] > MAX_AI_SHOTS_PER_CALL) {
    const max = Math.floor(MAX_AI_SHOTS_PER_CALL / AI_SHOTS[aiMode]);
    throw new HttpError(400, `cadre AI: cel mult ${max} ${max === 1 ? "concept" : "concepte"} odată (plafon de cost) — randează conceptele pe rând`);
  }

  // Look: the one sent with the request (also {} = template defaults), otherwise each
  // concept keeps the style of its last render, so a re-render looks the same.
  const explicit = body.style !== undefined;
  const picked = explicit ? cleanStyle(body.style) : null;
  const lastStyle = new Map<string, ClipStyle | null>();
  if (!explicit) {
    const { data: prev } = await sb.from("clips").select("concept_id,style").eq("track_id", id).is("revision_of", null).order("created_at", { ascending: false });
    for (const p of prev ?? []) if (!lastStyle.has(p.concept_id)) lastStyle.set(p.concept_id, cleanStyle(p.style));
  }

  // Open the clips first, so the UI shows them in RENDERING right away.
  const jobs: { clipId: string; concept: ConceptRow; style: ClipStyle | null }[] = [];
  for (const c of (concepts as ConceptRow[]).slice(0, MAX_PER_CALL)) {
    let style = explicit ? picked : lastStyle.get(c.id) ?? null;
    const raw = (analysis.segments ?? []).find((s) => s.id === c.segment_id);
    const cut = raw ? applyHookEdit(raw, t.hook_edits, analysis.words) : null;
    const span: [number, number] | null = cut ? [cut.start_s, cut.end_s] : null;
    const plan = cut ? cleanPlan(texts[c.id], cut.end_s - cut.start_s) : null;
    if (plan && span) {
      style = { ...(style ?? {}), header_text: plan.header_text, text_cues: plan.text_cues, text_span: span };
    } else if (style?.text_cues && (!span || !style.text_span || Math.abs(style.text_span[0] - span[0]) > 0.01 || Math.abs(style.text_span[1] - span[1]) > 0.01)) {
      // cues made for another cut of the hook: back to the automatic lyrics
      const rest = { ...style };
      delete rest.text_cues;
      delete rest.text_span;
      style = Object.keys(rest).length ? rest : null;
    }
    const { data, error } = await sb.rpc("start_render", { p_track_id: id, p_concept_id: c.id, p_subtitles: subtitles, p_style: style, p_ai_mode: aiMode });
    if (error) {
      if (error.code === "22023") continue; // already rendering
      throw error;
    }
    jobs.push({ clipId: (data as { clip_id: string }).clip_id, concept: c, style });
  }
  if (!jobs.length) throw new HttpError(409, "these concepts are already rendering");

  const bucket = sb.storage.from(env.storageBucket);
  const ttl = Math.max(env.signedUrlTtl, 1800); // covers the whole queue

  after(async () => {
    const { data: audio } = await bucket.createSignedUrl(t.storage_key, ttl);
    const { data: assets } = await sb.from("assets").select("storage_key").eq("track_id", id).order("created_at").limit(20);
    const assetUrls: string[] = [];
    for (const a of assets ?? []) {
      const { data } = await bucket.createSignedUrl(a.storage_key, ttl);
      if (data?.signedUrl) assetUrls.push(data.signedUrl);
    }

    for (const { clipId, concept, style } of jobs) {
      try {
        if (!audio?.signedUrl) throw new Error("audio file missing in storage");
        const raw = (analysis.segments ?? []).find((s) => s.id === concept.segment_id);
        if (!raw) throw new Error(`segment ${concept.segment_id} missing in analysis`);
        // Hook adjusted by hand on the waveform wins over the analysis' cut.
        const seg = applyHookEdit(raw, t.hook_edits, analysis.words);
        const words = seg.words;

        const worker = env.workerUrl.replace(/\/$/, "");
        // Step 1 (AI image only): generate the shots, keep them on the clip, sign them for /render.
        let ai: { urls: string[]; cost: number } | null = null;
        if (aiMode) {
          const r = await fetch(`${worker}/ai-shots`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
            body: JSON.stringify({ track_id: id, concept, words, idea, n: AI_SHOTS[aiMode], mode: aiMode }),
            signal: AbortSignal.timeout(18 * 60 * 1000),
          });
          const shotsOut = (await r.json().catch(() => null)) as { cost_usd?: number; shots?: AiShot[]; detail?: string } | null;
          if (!r.ok || !shotsOut?.shots?.length) throw new Error(`worker /ai-shots ${r.status}: ${shotsOut?.detail ?? "fără cadre"}`);
          const shots = shotsOut.shots.map((x) => ({ storage_key: x.storage_key, ce_arata: x.ce_arata ?? null }));
          await sb.rpc("set_clip_ai", { p_clip_id: clipId, p_phase: "render", p_shots: shots });
          const urls: string[] = [];
          for (const x of shots) {
            const { data } = await bucket.createSignedUrl(x.storage_key, 1800);
            if (data?.signedUrl) urls.push(data.signedUrl);
          }
          if (!urls.length) throw new Error("cadrele AI lipsesc din stocare");
          ai = { urls, cost: Number(shotsOut.cost_usd ?? 0) };
        }

        const res = await fetch(`${worker}/render`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
          body: JSON.stringify({
            clip_id: clipId,
            track_id: id,
            audio_url: audio.signedUrl,
            segment: { id: seg.id, start_s: seg.start_s, end_s: seg.end_s, words, beats_s: analysis.beats_s ?? null },
            concept,
            asset_urls: assetUrls,
            subtitles,
            ...(style ? { style } : {}),
            ...(ai ? { ai_shot_urls: ai.urls, ai_mode: aiMode } : {}),
          }),
          signal: AbortSignal.timeout(5 * 60 * 1000),
        });
        const out = (await res.json().catch(() => null)) as
          | { storage_key?: string; duration_s?: number; render_ms?: number; cost_usd?: number; ai_generated_background?: boolean; detail?: string }
          | null;
        if (!res.ok || !out?.storage_key) throw new Error(`worker /render ${res.status}: ${out?.detail ?? "no storage_key"}`);

        const { error } = await sb.rpc("finish_render", {
          p_clip_id: clipId, p_ok: true, p_storage_key: out.storage_key,
          p_duration_s: out.duration_s ?? null, p_render_ms: out.render_ms ?? null,
          p_cost_usd: (out.cost_usd ?? 0) + (ai?.cost ?? 0), p_ai_background: Boolean(ai) || (out.ai_generated_background ?? false),
        });
        if (error) throw error;
      } catch (err) {
        console.error("render failed", clipId, err);
        await sb.rpc("finish_render", { p_clip_id: clipId, p_ok: false, p_error: err instanceof Error ? err.message : String(err) });
      }
    }
  });

  return NextResponse.json({ ok: true, clips: jobs.map((j) => ({ id: j.clipId, concept_id: j.concept.id })) }, { status: 202 });
});
