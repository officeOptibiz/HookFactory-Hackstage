import { after, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { STALE_ANALYSIS_MS } from "@/lib/live";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

type Concept = {
  id: string; segment_id: string; template: "karaoke" | "pov" | "beat_montage";
  on_screen_text: string; description: string; hashtags: string[]; creator_brief?: string | null;
};

/**
 * POST -> 202. Marks the track ANALYZING, then (after the response) sends a signed
 * audio URL to the worker's POST /analyze (contracts/README.md) and stores
 * segments + concepts. Track ends ANALYZED or FAILED.
 */
export const POST = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();

  const { data: t } = await sb.from("tracks").select("id,owner_id,status,storage_key,lyrics,title,artist,updated_at").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  if (t.status === "ANALYZING" && Date.now() - new Date(t.updated_at).getTime() < STALE_ANALYSIS_MS) throw new HttpError(409, "analiza rulează deja");
  const { count: rendering } = await sb.from("clips").select("id", { count: "exact", head: true }).eq("track_id", id).eq("status", "RENDERING");
  if (rendering) throw new HttpError(409, "așteaptă să se termine randarea");

  const { data: signed, error: signErr } = await sb.storage
    .from(env.storageBucket)
    .createSignedUrl(t.storage_key, Math.max(env.signedUrlTtl, 900));
  if (signErr || !signed) throw new HttpError(409, "audio file missing in storage");

  const { error: upErr } = await sb.from("tracks").update({ status: "ANALYZING" }).eq("id", id);
  if (upErr) throw upErr;

  after(async () => {
    try {
      const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
        body: JSON.stringify({ track_id: id, audio_url: signed.signedUrl, lyrics: t.lyrics, title: t.title, artist: t.artist }),
        signal: AbortSignal.timeout(14 * 60 * 1000),
      });
      if (!res.ok) throw new Error(`worker /analyze ${res.status}`);
      const out = (await res.json()) as { segments: unknown; concepts?: { concepts?: Concept[] } };
      const concepts = out.concepts?.concepts ?? [];
      if (concepts.length) {
        const { error } = await sb.from("concepts").upsert(
          concepts.map((c) => ({
            track_id: id, id: c.id, segment_id: c.segment_id, template: c.template,
            on_screen_text: c.on_screen_text, description: c.description,
            hashtags: c.hashtags ?? [], creator_brief: c.creator_brief ?? null,
          })),
        );
        if (error) throw error;
      }
      const { error } = await sb.from("tracks").update({ status: "ANALYZED", analysis: out.segments }).eq("id", id);
      if (error) throw error;
    } catch (err) {
      console.error("analyze failed", id, err);
      await sb.from("tracks").update({ status: "FAILED" }).eq("id", id);
    }
  });

  return NextResponse.json({ ok: true, status: "ANALYZING" }, { status: 202 });
});
