import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { applyHookEdit } from "@/lib/hooks";
import { handle, HttpError } from "@/lib/http";
import type { TrendsData } from "@/lib/trends";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Word = { w: string; start_s: number; end_s: number };
type Segment = { id: string; start_s: number; end_s: number; kind?: string; words?: Word[] };

/**
 * POST { refresh?: boolean, period?: 7 | 30 | 120 } -> { trends: TrendsData, trends_at }
 * Asks the worker's POST /trends (TikTok trends in RO + AI match on this track's hooks)
 * and keeps the answer on the track. refresh: true makes the worker re-scrape (~0.40 $);
 * otherwise its 12 h cache is used.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { refresh?: unknown; period?: unknown };
  const period = body.period === 30 || body.period === 120 ? body.period : 7;

  const { data: t } = await sb.from("tracks").select("id,owner_id,status,title,artist,analysis,hook_edits").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  if (t.status !== "ANALYZED") throw new HttpError(409, "analizează piesa întâi");
  const a = (t.analysis ?? {}) as { segments?: Segment[]; words?: Word[] };
  const segments = (a.segments ?? []).map((raw) => {
    const s = applyHookEdit(raw, t.hook_edits, a.words);
    return { id: s.id, start_s: s.start_s, end_s: s.end_s, label: s.kind ?? null, words: s.words };
  });
  if (!segments.length) throw new HttpError(409, "piesa nu are hook-uri");

  const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/trends`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
    body: JSON.stringify({ region: "RO", period, title: t.title, artist: t.artist ?? "", segments, n: 5, refresh: body.refresh === true }),
    signal: AbortSignal.timeout(170_000),
  });
  const out = (await res.json().catch(() => null)) as (TrendsData & { detail?: string }) | null;
  if (!res.ok || !out?.trends) throw new HttpError(502, `trenduri: ${out?.detail ?? res.statusText}`);
  const trends: TrendsData = {
    source: out.source, region: out.region, period: out.period, fetched_at: out.fetched_at ?? null, note: out.note ?? null,
    trends: out.trends ?? [], matches: out.matches ?? [],
  };
  const trends_at = new Date().toISOString();
  const { error } = await sb.from("tracks").update({ trends, trends_at }).eq("id", id);
  if (error) throw error;
  return NextResponse.json({ trends, trends_at });
});
