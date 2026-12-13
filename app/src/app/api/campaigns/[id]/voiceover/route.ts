import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { callWorker, loadCampaign } from "@/lib/campaign-worker";
import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
type VoJob = {
  status: "running" | "done" | "failed";
  campaign_id?: string;
  kind?: string;
  phase?: string;
  error?: string;
  elapsed_s?: number;
  fit?: Fit;
  result?: { video_key: string; voice_key?: string | null; video_s: number; voice_s: number; cut_s: number; fit?: Fit | null };
};

type Fit = { voice_s: number; room_s: number; speed: number; calls: number; text: string; shortened: boolean; tempo: number; fits: boolean };

const clamp = (x: unknown, lo: number, hi: number, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);

/**
 * POST { video_asset_id, audio_key? | text + voice_id, bg?, offset_s? } -> {job_id}
 * Vocea (MP3 încărcat în .../voice/ sau ElevenLabs) mixată peste un video al campaniei, de worker
 * (/campaign-voiceover). Rezultatul e un video nou în .../output/, care intră la aprobare.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  await loadCampaign(sb, id); // owner check (RLS)
  const b = (await req.json().catch(() => ({}))) as {
    video_asset_id?: unknown; audio_key?: unknown; text?: unknown; voice_id?: unknown; bg?: unknown; offset_s?: unknown;
    lang?: unknown; stability?: unknown; style?: unknown; speed?: unknown; fit?: unknown;
  };
  if (typeof b.video_asset_id !== "string") throw new HttpError(400, "alege video-ul");
  const { data: vid } = await sb.from("campaign_assets").select("storage_key").eq("id", b.video_asset_id).eq("campaign_id", id).eq("kind", "output").maybeSingle();
  if (!vid?.storage_key) throw new HttpError(404, "video not found");

  const voicePrefix = `${user.id}/campaigns/${id}/voice/`;
  const audioKey = typeof b.audio_key === "string" ? b.audio_key : null;
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 2500) : "";
  const voiceId = typeof b.voice_id === "string" && /^[A-Za-z0-9]{8,40}$/.test(b.voice_id) ? b.voice_id : null;
  if (audioKey && !audioKey.startsWith(voicePrefix)) throw new HttpError(400, "bad audio key");
  if (!audioKey && !(text && voiceId)) throw new HttpError(400, "încarcă un MP3 sau scrie textul și alege vocea");

  const keys = [vid.storage_key, ...(audioKey ? [audioKey] : [])];
  const { data: signed } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrls(keys, 3600);
  const url = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const videoUrl = url.get(vid.storage_key);
  const audioUrl = audioKey ? url.get(audioKey) : null;
  if (!videoUrl || (audioKey && !audioUrl)) throw new HttpError(404, "file missing in storage");

  const stamp = Date.now();
  const out = await callWorker<{ job_id: string; status: string; reused: boolean }>("/campaign-voiceover", {
    campaign_id: id,
    video_url: videoUrl,
    ...(audioUrl
      ? { audio_url: audioUrl }
      : {
          text, voice_id: voiceId, voice_key: `${voicePrefix}tts_${stamp}.mp3`,
          lang: typeof b.lang === "string" ? b.lang.slice(0, 5) : "ro",
          stability: clamp(b.stability, 0, 1, 0.45), style: clamp(b.style, 0, 1, 0.3), speed: clamp(b.speed, 0.7, 1.2, 1),
          fit: b.fit !== false,
        }),
    bg: clamp(b.bg, 0, 1, 0.35),
    offset_s: clamp(b.offset_s, 0, 30, 0.3),
    output_key: `${user.id}/campaigns/${id}/output/vo_${stamp}.mp4`,
  });
  return NextResponse.json(out);
});

/** GET ?job=cmj_… -> starea; la final înregistrează video-ul nou (submit_campaign_video → la aprobare). */
export const GET = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const job = new URL(req.url).searchParams.get("job") ?? "";
  if (!/^cmj_[0-9a-f]{12}$/.test(job)) throw new HttpError(400, "bad job id");
  const j = await callWorker<VoJob>(`/jobs/${job}`, undefined, 15_000);
  if (j.campaign_id !== id || j.kind !== "voiceover") throw new HttpError(404, "job not found");
  if (j.status === "running") return NextResponse.json({ status: "running", phase: j.phase ?? null, elapsed_s: j.elapsed_s ?? 0, fit: j.fit ?? null });
  if (j.status === "failed" || !j.result?.video_key) return NextResponse.json({ status: "failed", error: j.error ?? "voiceover eșuat" });
  const key = j.result.video_key;
  if (!key.startsWith(`${user.id}/campaigns/${id}/output/`)) throw new HttpError(500, "unexpected output key");
  const { data, error } = await sb.rpc("submit_campaign_video", { p_campaign_id: id, p_storage_key: key });
  if (error) throw error;
  return NextResponse.json({ status: "done", asset: data, video_s: j.result.video_s, voice_s: j.result.voice_s, cut_s: j.result.cut_s, fit: j.result.fit ?? null });
});
