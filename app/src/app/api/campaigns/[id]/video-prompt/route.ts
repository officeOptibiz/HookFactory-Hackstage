import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { generateVideoPrompt, loadCampaign } from "@/lib/campaign-worker";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST { extra?, duration_s? } -> rescrie brief-ul liber al campaniei (campaigns.prompt) într-un prompt video
 * regizat, shot cu shot (worker /campaign-prompt, OpenAI cu vision pe pozele artistului, produsului și logo-ului).
 * Salvează rezultatul în campaigns.video_prompt și îl întoarce.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { extra?: unknown; duration_s?: unknown };
  const extra = typeof body.extra === "string" && body.extra.trim() ? body.extra.trim().slice(0, 1000) : null;
  const c = await loadCampaign(sb, id);
  const duration = typeof body.duration_s === "number" && body.duration_s >= 3 && body.duration_s <= 30 ? Math.round(body.duration_s) : c.duration_s;
  if (duration !== c.duration_s) {
    await sb.from("campaigns").update({ duration_s: duration }).eq("id", id);
    c.duration_s = duration;
  }
  return NextResponse.json(await generateVideoPrompt(sb, c, { duration, extra }));
});

/** PATCH { video_prompt } -> salvează varianta editată de mână. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => null)) as { video_prompt?: unknown } | null;
  const text = typeof body?.video_prompt === "string" ? body.video_prompt.trim().slice(0, 3500) : "";
  if (text.length < 50) throw new HttpError(400, "video_prompt too short");

  const { data: c } = await sb.from("campaigns").select("video_prompt_meta").eq("id", id).maybeSingle();
  if (!c) throw new HttpError(404, "campaign not found");
  const meta = { ...((c.video_prompt_meta as object | null) ?? {}), edited: true };
  const { error } = await sb.from("campaigns").update({ video_prompt: text, video_prompt_meta: meta, video_prompt_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  return NextResponse.json({ video_prompt: text, meta });
});
