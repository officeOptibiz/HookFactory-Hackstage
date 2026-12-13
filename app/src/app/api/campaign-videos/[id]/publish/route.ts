import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { buildCaption, normalizeTags } from "@/lib/caption";
import { createVideoPost, listChannels, uploadVideoFromUrl, type PublishMode, type YoutubePrivacy } from "@/lib/buffer";
import { AI_LABEL_SERVICES, campaignCaption } from "@/lib/campaign-review";
import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST { channel_ids, mode: "queue" | "now" | "at", due_at?, text?, tags?, yt_title?, yt_privacy?, ig_feed? }
 * Sends an APPROVED campaign video to Buffer (marked AI-generated), then
 * schedule_campaign_video() moves it to SCHEDULED (audited). Same flow as /api/clips/:id/publish.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { channel_ids?: unknown; mode?: unknown; due_at?: unknown; text?: unknown; tags?: unknown; yt_title?: unknown; yt_privacy?: unknown; ig_feed?: unknown };
  const mode: PublishMode = body.mode === "now" || body.mode === "at" ? body.mode : "queue";
  let dueAt: string | null = null;
  if (mode === "at") {
    const t = typeof body.due_at === "string" ? new Date(body.due_at) : null;
    if (!t || Number.isNaN(t.getTime()) || t.getTime() < Date.now() + 60_000) throw new HttpError(400, "alege o dată din viitor");
    dueAt = t.toISOString();
  }

  const { data } = await sb
    .from("campaign_assets")
    .select("id,owner_id,status,storage_key,campaigns(name,product_name,brand_name,artists(name))")
    .eq("id", id)
    .eq("kind", "output")
    .maybeSingle();
  const v = data as unknown as {
    id: string; owner_id: string | null; status: string | null; storage_key: string;
    campaigns: { name: string; product_name: string; brand_name: string | null; artists: { name: string } | null } | null;
  } | null;
  if (!v || v.owner_id !== user.id) throw new HttpError(404, "video not found");
  if (v.status === "SCHEDULED") throw new HttpError(409, "video-ul e deja în Buffer");
  if (v.status !== "APPROVED") throw new HttpError(409, "doar video-urile aprobate merg în Buffer");

  const all = await listChannels();
  const wanted = Array.isArray(body.channel_ids) ? body.channel_ids.filter((x): x is string => typeof x === "string") : [];
  const channels = all.filter((ch) => wanted.includes(ch.id));
  if (!channels.length) throw new HttpError(400, "alege cel puțin un canal Buffer");
  const noLabel = channels.find((ch) => !AI_LABEL_SERVICES.has(ch.service));
  if (noLabel) throw new HttpError(409, `${noLabel.service}: eticheta „generat cu AI” nu se poate pune prin Buffer — postează manual`);
  const off = channels.find((ch) => ch.isDisconnected);
  if (off) throw new HttpError(409, `canalul ${off.name} e deconectat în Buffer`);

  const c = v.campaigns;
  const base = campaignCaption({ campaign: c?.name ?? "Campanie", artist: c?.artists?.name ?? "—", product: c?.product_name ?? "—", brand: c?.brand_name ?? null });
  const description = typeof body.text === "string" && body.text.trim() ? body.text.trim().slice(0, 2000) : base.defaultText;
  const tags = typeof body.tags === "string" && body.tags.trim() ? normalizeTags(body.tags) : "";
  const text = buildCaption(description, tags);
  const youtube = {
    title: (typeof body.yt_title === "string" && body.yt_title.trim() ? body.yt_title.trim() : base.defaultYtTitle).slice(0, 100),
    privacy: (body.yt_privacy === "unlisted" || body.yt_privacy === "private" ? body.yt_privacy : "public") as YoutubePrivacy,
  };

  const { data: signed } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrl(v.storage_key, 600);
  if (!signed?.signedUrl) throw new HttpError(409, "fișierul video lipsește din stocare");

  const assetId = await uploadVideoFromUrl(signed.signedUrl, `${v.id}.mp4`);
  const done: { channel: string; id: string; dueAt: string | null }[] = [];
  const failed: { channel: string; error: string }[] = [];
  for (const channel of channels) {
    try {
      const post = await createVideoPost({ channel, text, assetId, mode, dueAt, aiGenerated: true, youtube, instagram: { shareToFeed: body.ig_feed !== false } });
      done.push({ channel: channel.service, id: post.id, dueAt: post.dueAt ?? dueAt });
    } catch (e) {
      failed.push({ channel: channel.service, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!done.length) throw new HttpError(502, failed.map((f) => `${f.channel}: ${f.error}`).join(" · "));

  const { error } = await sb.rpc("schedule_campaign_video", { p_asset_id: v.id, p_buffer_post_id: done.map((d) => d.id).join(","), p_due_at: done[0].dueAt });
  if (error) throw error;
  return NextResponse.json({ ok: true, posts: done, failed }, { status: failed.length ? 207 : 200 });
});
