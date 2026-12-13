import { env } from "@/lib/env";

/**
 * AI shots on the worker (Gemini Omni Flash): the request body with the song / trend context for the
 * AI director, the plan preview (POST /ai-plan, LLM only, no video cost) and the generation as a
 * background job (POST /ai-shots {background: true} → GET /ai-shots/jobs/{id}). Railway cuts HTTP
 * requests longer than ~5 min, so the app never waits on one long request.
 */
export type AiMode = "mix" | "only" | "secventa";
export type AiShot = { storage_key: string; ce_arata?: string | null };
export type AiTrend = { nume?: string; format?: string; idee?: string };
type Word = { w: string; start_s: number; end_s: number };
type Seg = { id: string; start_s: number; end_s: number; words: Word[]; kind?: string; features?: { energy?: number } };
type Analysis = { words?: Word[]; tempo_bpm?: number };

/** Shots per clip (worker defaults); the sequence is one long take (counted as 6 for the daily cap). */
export const AI_SHOTS: Record<AiMode, number> = { mix: 3, only: 6, secventa: 1 };
export const AI_UNITS: Record<AiMode, number> = { mix: 3, only: 6, secventa: 6 };
/** clips.ai_mode only knows mix / only: the sequence is stored as "only" (whole clip from AI). */
export const dbAiMode = (m: AiMode | null) => (m === "secventa" ? "only" : m);
/** Video engine on the worker: Gemini Omni Flash (default) or Seedance 2.5 via fal.ai. */
export type AiEngine = "omni" | "seedance";
/** Who appears in the AI shots: invented people with faces (default), the artist (reference photos), or silhouettes. */
export type AiCast = "oameni" | "artist" | "anonim";
export const toCast = (x: unknown, artistRef = false): AiCast => (artistRef ? "artist" : x === "anonim" ? "anonim" : "oameni");
export const isAiEngine = (x: unknown): x is AiEngine => x === "omni" || x === "seedance";
export const isAiMode = (x: unknown): x is AiMode => x === "mix" || x === "only" || x === "secventa";

export function aiBody(o: {
  trackId: string; title?: string | null; artist?: string | null; analysis: Analysis; seg: Seg;
  concept: unknown; mode: AiMode; idea?: string | null; scene?: string | null; trend?: AiTrend | null; plan?: unknown; engine?: AiEngine | null; refImages?: string[]; cast?: AiCast | null;
}) {
  const versuri = (o.analysis.words ?? []).map((w) => w.w).join(" ").slice(0, 6000);
  return {
    track_id: o.trackId,
    concept: o.concept,
    words: o.seg.words,
    idea: o.idea ?? null,
    ...(o.scene ? { scene: o.scene.slice(0, 800) } : {}),
    n: AI_SHOTS[o.mode],
    mode: o.mode,
    duration_s: Math.max(3, o.seg.end_s - o.seg.start_s),
    song: {
      title: o.title ?? null, artist: o.artist ?? null, versuri: versuri || null,
      tempo_bpm: o.analysis.tempo_bpm ?? null, kind: o.seg.kind ?? null, energy: o.seg.features?.energy ?? null,
    },
    trend: o.trend ?? null,
    ...(o.plan ? { plan: o.plan } : {}),
    ...(o.engine ? { engine: o.engine } : {}),
    ...(o.cast ? { cast: o.cast } : {}),
    ...(o.engine === "seedance" && o.refImages?.length ? { ref_image_urls: o.refImages.slice(0, 9) } : {}),
  };
}

const worker = () => env.workerUrl.replace(/\/$/, "");
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` });

export async function aiPlan(body: ReturnType<typeof aiBody>) {
  const r = await fetch(`${worker()}/ai-plan`, { method: "POST", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) });
  const out = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`worker /ai-plan ${r.status}: ${out?.detail ?? "fără propunere"}`);
  return out;
}

/** Starts the job and polls it; `tick` runs about once a minute (keeps the clip from looking stale). */
export async function aiShotsJob(body: ReturnType<typeof aiBody>, tick?: () => PromiseLike<unknown>): Promise<{ cost_usd?: number; shots: AiShot[] }> {
  const send = async () => {
    const r = await fetch(`${worker()}/ai-shots`, { method: "POST", headers: headers(), body: JSON.stringify({ ...body, background: true }), signal: AbortSignal.timeout(60_000) });
    const out = await r.json().catch(() => null);
    if (!r.ok || !out?.job_id) throw new Error(`worker /ai-shots ${r.status}: ${out?.detail ?? "jobul nu a pornit"}`);
    return out.job_id as string;
  };
  let jobId = await send();
  const deadline = Date.now() + 25 * 60 * 1000;
  let lastTick = Date.now();
  let restarts = 0;
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 10_000));
    if (tick && Date.now() - lastTick > 60_000) { lastTick = Date.now(); try { await tick(); } catch { /* best effort */ } }
    const r = await fetch(`${worker()}/ai-shots/jobs/${jobId}`, { headers: headers(), signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!r) continue; // network blip: try again
    if (r.status === 404 && restarts < 1) { restarts++; jobId = await send(); continue; } // worker restarted mid-job
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) continue;
    if (j.status === "done") {
      const res = j.result as { cost_usd?: number; shots?: AiShot[] };
      if (!res?.shots?.length) throw new Error("worker /ai-shots: fără cadre");
      return { cost_usd: res.cost_usd, shots: res.shots };
    }
    if (j.status === "failed") throw new Error(`cadrele AI au eșuat: ${j.error ?? "eroare necunoscută"}`);
  }
  throw new Error("cadrele AI: timp depășit (25 min)");
}

/**
 * Signs the worker's AI shot keys (ai/<track_id>/...). Storage RLS has no rule for the ai/ folder, so
 * they are signed with the secret key — only for keys under this track's folder, and only after the
 * caller has checked the user may use this track.
 */
export async function signAiShots(trackId: string, keys: string[], ttl = 1800): Promise<string[]> {
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const admin = supabaseAdmin();
  if (!admin) throw new Error("SUPABASE_SECRET_KEY lipsește: nu pot semna cadrele AI");
  const urls: string[] = [];
  for (const k of keys) {
    if (!k.startsWith(`ai/${trackId}/`) || k.includes("..")) continue;
    const { data } = await admin.storage.from(env.storageBucket).createSignedUrl(k, ttl);
    if (data?.signedUrl) urls.push(data.signedUrl);
  }
  return urls;
}
