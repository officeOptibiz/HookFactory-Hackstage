import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { signAiShots } from "@/lib/ai-shots";
import { applyHookEdit } from "@/lib/hooks";
import { handle, HttpError } from "@/lib/http";
import { cleanStyle } from "@/lib/style";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Word = { w: string; start_s: number; end_s: number };
type Segment = { id: string; start_s: number; end_s: number; words?: Word[] };
type Analysis = { duration_s?: number; beats_s?: number[]; words?: Word[]; segments?: Segment[] };
type Spec = { concept?: Record<string, unknown>; segment?: { id: string; start_s: number; end_s: number } };
type Revision = { summary?: string; changed?: boolean; unsupported?: string[]; concept?: Record<string, unknown>; style?: unknown; segment?: Spec["segment"] };

/**
 * POST { feedback, token? } -> { changed, clip_id, summary, unsupported }
 * "Refă cu comentariul": start_revision() opens a new clip (revision_of = this one) in RENDERING,
 * the worker's POST /revise turns the comment into allowed changes and renders them,
 * finish_revision() records the result. changed: false -> no new clip, `unsupported` says why.
 * Desk: session cookie (track owner). Phone: magic-link token; then the service client
 * does the rest, only after start_revision() has validated the token for this clip.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { feedback?: unknown; token?: unknown };
  const feedback = typeof body.feedback === "string" ? body.feedback.trim().slice(0, 1000) : "";
  if (feedback.length < 2) throw new HttpError(400, "scrie ce să se schimbe");
  const token = typeof body.token === "string" && body.token && body.token !== "desk-session" ? body.token : null;

  const sb = await supabaseServer();
  if (!token) {
    const { data: u } = await sb.auth.getUser();
    if (!u.user) throw new HttpError(401, "sign in required");
  }
  const admin = supabaseAdmin();
  if (token && !admin) throw new HttpError(503, "SUPABASE_SECRET_KEY missing: revisions from the phone page need it");
  const db = token ? admin! : sb;

  const { data: started, error: sErr } = await sb.rpc("start_revision", { p_clip_id: id, p_feedback: feedback, p_token: token });
  if (sErr) {
    if (sErr.message.includes("already revising")) throw new HttpError(409, "clipul se reface deja");
    if (sErr.message.includes("not rendered")) throw new HttpError(409, "clipul nu e randat");
    throw sErr;
  }
  const newId = (started as { clip_id: string }).clip_id;

  try {
    const { data: old } = await db.from("clips").select("id,track_id,segment_id,concept_id,subtitles,style,spec,ai_mode,ai_shots").eq("id", id).single();
    if (!old) throw new Error("clip not found");
    const { data: t } = await db.from("tracks").select("storage_key,analysis,hook_edits").eq("id", old.track_id).single();
    if (!t) throw new Error("track not found");
    const analysis = (t.analysis ?? {}) as Analysis;
    const spec = (old.spec ?? {}) as Spec;
    const { data: conceptRow } = await db.from("concepts")
      .select("id,segment_id,template,on_screen_text,description,hashtags,creator_brief")
      .eq("track_id", old.track_id).eq("id", old.concept_id).single();
    const concept = spec.concept ?? conceptRow;
    if (!concept) throw new Error("concept missing");

    // The cut actually rendered: a previous revision's, else the hand-adjusted hook, else the analysis'.
    const fromAnalysis = (analysis.segments ?? []).find((s) => s.id === old.segment_id);
    const base = spec.segment ?? (fromAnalysis ? applyHookEdit(fromAnalysis, t.hook_edits, analysis.words) : undefined);
    if (!base) throw new Error(`segment ${old.segment_id} missing in analysis`);
    const segWords = (!spec.segment && (base as Segment).words?.length)
      ? (base as Segment).words!
      : (analysis.words ?? []).filter((w) => w.start_s >= base.start_s - 0.01 && w.end_s <= base.end_s + 0.01);

    const bucket = db.storage.from(env.storageBucket);
    const { data: audio } = await bucket.createSignedUrl(t.storage_key, 1800);
    if (!audio?.signedUrl) throw new Error("audio file missing in storage");
    const { data: assets } = await db.from("assets").select("storage_key").eq("track_id", old.track_id).order("created_at", { ascending: false }).limit(20); // newest material first
    const assetUrls: string[] = [];
    for (const a of assets ?? []) {
      const { data } = await bucket.createSignedUrl(a.storage_key, 1800);
      if (data?.signedUrl) assetUrls.push(data.signedUrl);
    }
    const style = cleanStyle(old.style);
    // AI clip: the revision re-cuts the same AI shots (no new generation, no new cost).
    const aiKeys = ((Array.isArray(old.ai_shots) ? old.ai_shots : []) as { storage_key?: string }[])
      .map((x) => x?.storage_key).filter((k): k is string => Boolean(k));
    const aiUrls = aiKeys.length ? await signAiShots(old.track_id, aiKeys) : [];

    const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
      body: JSON.stringify({
        clip_id: newId,
        track_id: old.track_id,
        audio_url: audio.signedUrl,
        segment: { id: base.id, start_s: base.start_s, end_s: base.end_s, words: segWords, beats_s: analysis.beats_s ?? null },
        concept,
        asset_urls: assetUrls,
        subtitles: old.subtitles === "phrase" ? "phrase" : "word",
        ...(style ? { style } : {}),
        ...(aiUrls.length && old.ai_mode ? { ai_shot_urls: aiUrls, ai_mode: old.ai_mode } : {}),
        feedback,
        revision_of: id,
        track_words: analysis.words ?? null,
        track_duration_s: analysis.duration_s ?? null,
      }),
      signal: AbortSignal.timeout(4 * 60 * 1000),
    });
    const out = (await res.json().catch(() => null)) as
      | { clip?: { storage_key?: string; duration_s?: number; render_ms?: number; template?: string } | null; revision?: Revision; detail?: string }
      | null;
    if (!res.ok || !out?.revision) throw new Error(`worker /revise ${res.status}: ${out?.detail ?? "răspuns incomplet"}`);
    const rev = out.revision;
    const unsupported = rev.unsupported ?? [];

    if (!rev.changed || !out.clip?.storage_key) {
      const note = [rev.summary, unsupported.length ? `nu se poate: ${unsupported.join("; ")}` : ""].filter(Boolean).join(" · ");
      const { error } = await db.rpc("finish_revision", { p_clip_id: newId, p_outcome: "unchanged", p_note: note || "nimic aplicabil" });
      if (error) throw error;
      return NextResponse.json({ changed: false, clip_id: null, summary: rev.summary ?? null, unsupported });
    }

    const { error } = await db.rpc("finish_revision", {
      p_clip_id: newId, p_outcome: "ok", p_storage_key: out.clip.storage_key,
      p_duration_s: out.clip.duration_s ?? null, p_render_ms: out.clip.render_ms ?? null,
      p_template: (rev.concept?.template as string | undefined) ?? out.clip.template ?? null,
      p_style: cleanStyle(rev.style), p_spec: { concept: rev.concept ?? concept, segment: rev.segment ?? { id: base.id, start_s: base.start_s, end_s: base.end_s } },
      p_note: rev.summary ?? null,
    });
    if (error) throw error;
    return NextResponse.json({ changed: true, clip_id: newId, summary: rev.summary ?? null, unsupported });
  } catch (err) {
    console.error("revise failed", newId, err);
    await db.rpc("finish_revision", { p_clip_id: newId, p_outcome: "error", p_note: err instanceof Error ? err.message : String(err) });
    throw new HttpError(502, `refacerea a eșuat: ${err instanceof Error ? err.message : "eroare"}`);
  }
});
