import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Word = { w: string };
type Segment = { rank?: number; kind?: string };
type Analysis = { words?: Word[]; segments?: Segment[]; tempo_bpm?: number };

/**
 * POST { speaker?, lang?: "ro" | "en" | "es", release? } -> the AI Twin teaser script (worker
 * /teaser-script, LLM only, cents): {titlu_intern, script, de_ce, limba, secunde_estimate}.
 * The artist says it to camera (HeyGen / Dreamina, only with the artist's consent).
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { speaker?: unknown; lang?: unknown; release?: unknown };
  const lang = body.lang === "en" || body.lang === "es" ? body.lang : "ro";
  const speaker = typeof body.speaker === "string" && body.speaker.trim() ? body.speaker.trim().slice(0, 80) : null;
  const release = typeof body.release === "string" && body.release.trim() ? body.release.trim().slice(0, 120) : null;

  const { data: t } = await sb.from("tracks").select("id,owner_id,title,artist,analysis").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const analysis = (t.analysis ?? {}) as Analysis;
  const top = [...(analysis.segments ?? [])].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
  const versuri = (analysis.words ?? []).map((w) => w.w).join(" ").slice(0, 4000);

  const r = await fetch(`${env.workerUrl.replace(/\/$/, "")}/teaser-script`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
    body: JSON.stringify({
      track_id: id, lang, release,
      song: { title: t.title, artist: t.artist, vorbitor: speaker, versuri: versuri || null, kind: top?.kind ?? null, tempo_bpm: analysis.tempo_bpm ?? null },
    }),
    signal: AbortSignal.timeout(100_000),
  });
  const out = await r.json().catch(() => null);
  if (!r.ok) throw new HttpError(502, `worker /teaser-script ${r.status}: ${out?.detail ?? "fără script"}`);
  return NextResponse.json(out);
});
