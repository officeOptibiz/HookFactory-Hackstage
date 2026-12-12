import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { callWorker, campaignRefs, generateVideoPrompt, loadCampaign, type VideoLaunch, type WorkerJob } from "@/lib/campaign-worker";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST { dry_run?, estimate?, regenerate_prompt? }
 * 1. dacă nu există încă regia (campaigns.video_prompt): o generează (OpenAI, /campaign-prompt) și o salvează;
 * 2. trimite regia + toate pozele (artist, produs, logo) ca referințe la worker /campaign-video (Kling, Higgsfield),
 *    cu ieșirea în hookfactory-campaigns/<user>/campaigns/<id>/output/<…>.mp4.
 * Cu dry_run (sau dacă workerul nu are CAMPAIGN_VIDEO_LIVE=true) nu pleacă nimic plătit: întoarce corpul exact.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const b = (await req.json().catch(() => ({}))) as { dry_run?: unknown; estimate?: unknown; regenerate_prompt?: unknown; recover?: unknown };
  const c = await loadCampaign(sb, id);

  // Recuperare: video-ul e deja generat la Higgsfield (request_id), doar salvarea a eșuat. Fără cost nou.
  if (b.recover === true) {
    const r0 = (c.result ?? {}) as Record<string, unknown>;
    let requestId = typeof r0.request_id === "string" ? r0.request_id : null;
    if (!requestId && typeof r0.job_id === "string") {
      const j = await callWorker<WorkerJob>(`/jobs/${r0.job_id}`, undefined, 15_000).catch(() => null);
      requestId = j?.request_id ?? null;
    }
    if (!requestId) throw new HttpError(409, "nu există un video generat de recuperat (lipsește request_id)");
    const outputKey = `${user.id}/campaigns/${id}/output/kling_${Date.now()}.mp4`;
    const rec = await callWorker<{ job_id: string }>("/campaign-video/recover", { campaign_id: id, request_id: requestId, output_key: outputKey });
    const result = { ...r0, job_id: rec.job_id, request_id: requestId, output_key: outputKey, error: null, recovering: true, started_at: new Date().toISOString() };
    const { error } = await sb.from("campaigns").update({ status: "GENERATING", result }).eq("id", id);
    if (error) throw error;
    return NextResponse.json({ recovered: true, job_id: rec.job_id });
  }
  if (c.status === "GENERATING" && b.dry_run !== true) throw new HttpError(409, "video already generating");

  let promptGenerated = false;
  // regia e scrisă pentru o durată și un format: dacă s-au schimbat setările, se rescrie
  const m = c.video_prompt_meta;
  const stale = !!m && !m.edited && (m.duration_s !== c.duration_s || (m.aspect_ratio ?? c.aspect_ratio) !== c.aspect_ratio);
  if (!c.video_prompt || stale || b.regenerate_prompt === true) {
    await generateVideoPrompt(sb, c);
    promptGenerated = true;
  }

  const refs = await campaignRefs(sb, c);
  if (!refs.artist.length) throw new HttpError(400, "campania nu are poze cu artistul");
  const outputKey = `${user.id}/campaigns/${id}/output/kling_${Date.now()}.mp4`;
  const out = await callWorker<VideoLaunch>("/campaign-video", {
    campaign_id: id,
    video_prompt: c.video_prompt,
    duration_s: c.duration_s,
    aspect_ratio: c.aspect_ratio,
    resolution: c.resolution,
    artist_images: refs.artist,
    product_images: refs.product,
    logo_image: refs.logo,
    output_key: outputKey,
    dry_run: b.dry_run === true,
    estimate: b.estimate === true,
  });

  const now = new Date().toISOString();
  if (out.dry_run) {
    const result = { ...(c.result ?? {}), last_dry_run: { at: now, endpoint: out.endpoint, prompt_chars: out.prompt_chars, refs: out.refs, adjustments: out.adjustments, price_usd: out.price_usd, live: out.live, estimate: out.estimate ?? null } };
    await sb.from("campaigns").update({ result }).eq("id", id);
    return NextResponse.json({ ...out, prompt_generated: promptGenerated, video_prompt: c.video_prompt });
  }

  const result = { ...(c.result ?? {}), job_id: out.job_id, output_key: outputKey, started_at: now, endpoint: out.endpoint, refs: out.refs, error: null };
  const { error } = await sb.from("campaigns").update({ status: "GENERATING", result }).eq("id", id);
  if (error) throw error;
  return NextResponse.json({ ...out, prompt_generated: promptGenerated, video_prompt: c.video_prompt });
});
