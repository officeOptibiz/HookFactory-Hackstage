import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { callWorker, loadCampaign, type WorkerJob } from "@/lib/campaign-worker";
import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET -> starea video-ului. Cât timp e GENERATING, întreabă workerul (/jobs/<job_id>); la final înregistrează
 * mp4-ul (campaign_assets kind=output) și trece campania în READY / FAILED. Interogat de pagină la ~10 s.
 */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const c = await loadCampaign(sb, id);
  const result = (c.result ?? {}) as Record<string, unknown>;
  const jobId = typeof result.job_id === "string" ? result.job_id : null;
  if (c.status !== "GENERATING" || !jobId) return NextResponse.json({ status: c.status, result });

  let job: WorkerJob;
  try {
    job = await callWorker<WorkerJob>(`/jobs/${jobId}`, undefined, 15_000);
  } catch (e) {
    return NextResponse.json({ status: c.status, result, poll_error: e instanceof Error ? e.message : "worker" });
  }
  if (job.status === "running") return NextResponse.json({ status: "GENERATING", result, job: { hf_status: job.hf_status, elapsed_s: job.elapsed_s } });

  if (job.status === "done" && job.result?.video_key) {
    const key = job.result.video_key;
    if (!key.startsWith(`${user.id}/campaigns/${id}/output/`)) throw new HttpError(500, "unexpected output key");
    // intră în coada de aprobare (PENDING_APPROVAL, auditat), ca un clip randat
    const { error: subErr } = await sb.rpc("submit_campaign_video", { p_campaign_id: id, p_storage_key: key });
    if (subErr) throw subErr;
    const next = { ...result, finished_at: new Date().toISOString(), request_id: job.result.request_id, model: job.result.model, elapsed_s: job.result.elapsed_s };
    await sb.from("campaigns").update({ status: "READY", result: next }).eq("id", id);
    const { data: s } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrl(key, 3600);
    return NextResponse.json({ status: "READY", result: next, video_url: s?.signedUrl ?? null });
  }

  // request_id rămâne: dacă video-ul s-a generat dar n-a putut fi salvat, se recuperează fără cost nou
  const next = { ...result, finished_at: new Date().toISOString(), error: job.error ?? "generarea a eșuat", request_id: job.request_id ?? result.request_id ?? null };
  await sb.from("campaigns").update({ status: "FAILED", result: next }).eq("id", id);
  return NextResponse.json({ status: "FAILED", result: next });
});
