import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { dataMode, env } from "@/lib/env";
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
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { extra?: unknown; duration_s?: unknown };
  const extra = typeof body.extra === "string" && body.extra.trim() ? body.extra.trim().slice(0, 1000) : null;
  const duration = typeof body.duration_s === "number" && body.duration_s >= 5 && body.duration_s <= 30 ? Math.round(body.duration_s) : 20;

  const { data: c } = await sb
    .from("campaigns")
    .select("id,prompt,product_name,product_description,brand_name,aspect_ratio,artist_photo_ids,artists(name)")
    .eq("id", id)
    .maybeSingle();
  if (!c) throw new HttpError(404, "campaign not found");

  const [{ data: photos }, { data: assets }] = await Promise.all([
    c.artist_photo_ids.length
      ? sb.from("artist_photos").select("storage_key").in("id", c.artist_photo_ids.slice(0, 4))
      : Promise.resolve({ data: [] as { storage_key: string }[] }),
    sb.from("campaign_assets").select("kind,storage_key").eq("campaign_id", id).in("kind", ["product", "logo"]).order("created_at"),
  ]);
  const productKeys = (assets ?? []).filter((a) => a.kind === "product").slice(0, 3).map((a) => a.storage_key);
  const logoKey = (assets ?? []).find((a) => a.kind === "logo")?.storage_key ?? null;
  const keys = [...(photos ?? []).map((p) => p.storage_key), ...productKeys, ...(logoKey ? [logoKey] : [])];
  const { data: signed } = keys.length ? await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrls(keys, 600) : { data: [] };
  const url = new Map((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl]));

  const artist = Array.isArray(c.artists) ? c.artists[0] : (c.artists as { name: string } | null);
  const r = await fetch(`${env.workerUrl.replace(/\/$/, "")}/campaign-prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
    body: JSON.stringify({
      campaign_id: id,
      request: c.prompt,
      artist: artist?.name ?? null,
      product_name: c.product_name,
      product_description: c.product_description,
      brand_name: c.brand_name,
      aspect_ratio: c.aspect_ratio,
      duration_s: duration,
      extra,
      artist_images: (photos ?? []).map((p) => url.get(p.storage_key)).filter(Boolean),
      product_images: productKeys.map((k) => url.get(k)).filter(Boolean),
      logo_image: logoKey ? url.get(logoKey) ?? null : null,
    }),
    signal: AbortSignal.timeout(110_000),
  });
  const out = (await r.json().catch(() => null)) as
    | { title: string; duration_s: number; shots: number; video_prompt: string; summary_ro: string; detail?: string }
    | null;
  if (!r.ok || !out?.video_prompt) throw new HttpError(502, `worker /campaign-prompt ${r.status}: ${out?.detail ?? "fără prompt"}`);

  const meta = { title: out.title, duration_s: out.duration_s, shots: out.shots, summary_ro: out.summary_ro, edited: false, extra };
  const { error } = await sb
    .from("campaigns")
    .update({ video_prompt: out.video_prompt, video_prompt_meta: meta, video_prompt_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
  return NextResponse.json({ video_prompt: out.video_prompt, meta });
});

/** PATCH { video_prompt } -> salvează varianta editată de mână. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const body = (await req.json().catch(() => null)) as { video_prompt?: unknown } | null;
  const text = typeof body?.video_prompt === "string" ? body.video_prompt.trim().slice(0, 12000) : "";
  if (text.length < 20) throw new HttpError(400, "video_prompt too short");

  const { data: c } = await sb.from("campaigns").select("video_prompt_meta").eq("id", id).maybeSingle();
  if (!c) throw new HttpError(404, "campaign not found");
  const meta = { ...((c.video_prompt_meta as object | null) ?? {}), edited: true };
  const { error } = await sb.from("campaigns").update({ video_prompt: text, video_prompt_meta: meta, video_prompt_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  return NextResponse.json({ video_prompt: text, meta });
});
