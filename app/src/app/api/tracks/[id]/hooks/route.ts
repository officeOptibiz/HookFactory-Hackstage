import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { HOOK_MAX_S, HOOK_MIN_S, type HookEdits } from "@/lib/hooks";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * PATCH { segment_id, start_s, end_s } -> saves a hand-adjusted hook (6–30 s, inside the track).
 * PATCH { segment_id, reset: true }   -> back to the analysis' cut.
 */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => null)) as { segment_id?: unknown; start_s?: unknown; end_s?: unknown; reset?: unknown } | null;
  const segId = typeof body?.segment_id === "string" ? body.segment_id : "";

  const { data: t } = await sb.from("tracks").select("id,owner_id,analysis,hook_edits").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const a = (t.analysis ?? {}) as { duration_s?: number; segments?: { id: string }[] };
  if (!(a.segments ?? []).some((s) => s.id === segId)) throw new HttpError(404, "hook not found");
  const edits: HookEdits = { ...((t.hook_edits ?? {}) as HookEdits) };

  if (body?.reset === true) {
    delete edits[segId];
  } else {
    const start = Number(body?.start_s);
    const end = Number(body?.end_s);
    const dur = a.duration_s ?? Infinity;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > dur + 0.05 || end <= start) throw new HttpError(400, "interval invalid");
    const len = end - start;
    if (len < HOOK_MIN_S - 0.01 || len > HOOK_MAX_S + 0.01) throw new HttpError(400, `hook-ul trebuie să aibă ${HOOK_MIN_S}–${HOOK_MAX_S} s`);
    edits[segId] = { start_s: Math.round(start * 1000) / 1000, end_s: Math.round(Math.min(end, dur) * 1000) / 1000 };
  }
  const { error } = await sb.from("tracks").update({ hook_edits: Object.keys(edits).length ? edits : null }).eq("id", id);
  if (error) throw error;
  return NextResponse.json({ hook_edits: edits });
});
