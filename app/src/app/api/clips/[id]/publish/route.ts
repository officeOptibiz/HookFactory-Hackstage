import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { buildCaption, defaultDescription, defaultYoutubeTitle, normalizeTags } from "@/lib/caption";
import { createVideoPost, listChannels, uploadVideoFromUrl, type PublishMode, type YoutubePrivacy } from "@/lib/buffer";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST { channel_ids: [...], mode: "queue" | "now" | "at", due_at?, text?, tags?, yt_title?, yt_privacy?, ig_feed? }
 * Instagram goes out as a Reel (ig_feed: also in the profile grid, default true).
 *   -> 200 { posts: [{ channel, id, dueAt }], failed: [] } (207 when some channels failed)
 * Sends an APPROVED clip of the user's own track to Buffer: Buffer downloads the mp4
 * from a short-lived signed URL, the post is created on the channel, then
 * schedule_clip() moves the clip to SCHEDULED (audited).
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { channel_id?: unknown; channel_ids?: unknown; mode?: unknown; due_at?: unknown; text?: unknown; tags?: unknown; yt_title?: unknown; yt_privacy?: unknown; ig_feed?: unknown };
  const mode: PublishMode = body.mode === "now" || body.mode === "at" ? body.mode : "queue";
  let dueAt: string | null = null;
  if (mode === "at") {
    const t = typeof body.due_at === "string" ? new Date(body.due_at) : null;
    if (!t || Number.isNaN(t.getTime()) || t.getTime() < Date.now() + 60_000) throw new HttpError(400, "alege o dată din viitor");
    dueAt = t.toISOString();
  }

  const { data: clip } = await sb
    .from("clips")
    .select("id,track_id,status,storage_key,ai_generated_background,concepts(on_screen_text,description,hashtags),tracks(owner_id,title,artist)")
    .eq("id", id)
    .maybeSingle();
  const c = clip as unknown as {
    id: string; track_id: string; status: string; storage_key: string | null; ai_generated_background: boolean;
    concepts: { on_screen_text: string; description: string; hashtags: string[] } | null;
    tracks: { owner_id: string | null; title: string; artist: string | null } | null;
  } | null;
  if (!c || c.tracks?.owner_id !== user.id) throw new HttpError(404, "clip not found");
  if (c.status === "SCHEDULED") throw new HttpError(409, "clipul e deja în Buffer");
  if (c.status !== "APPROVED") throw new HttpError(409, "doar clipurile aprobate merg în Buffer");
  // Platforms' AI label cannot be set through Buffer's API: AI clips are posted by hand.
  if (c.ai_generated_background) throw new HttpError(409, "clip cu cadre AI: nu pleacă automat în Buffer — descarcă-l și postează-l manual, cu eticheta „Conținut generat cu AI”");
  if (!c.storage_key) throw new HttpError(409, "clipul nu are fișier video");

  const all = await listChannels();
  const wanted = Array.isArray(body.channel_ids) ? body.channel_ids.filter((x): x is string => typeof x === "string") : typeof body.channel_id === "string" ? [body.channel_id] : [];
  const channels = wanted.length ? all.filter((ch) => wanted.includes(ch.id)) : all.length === 1 ? all : [];
  if (!channels.length) throw new HttpError(400, "alege cel puțin un canal Buffer");
  const off = channels.find((ch) => ch.isDisconnected);
  if (off) throw new HttpError(409, `canalul ${off.name} e deconectat în Buffer`);

  // Empty fields fall back to the concept: on-screen text + "artist — title", and its hashtags.
  const base = { overlay: c.concepts?.on_screen_text, artist: c.tracks?.artist, title: c.tracks?.title };
  const description = typeof body.text === "string" && body.text.trim() ? body.text.trim().slice(0, 2000) : defaultDescription(base);
  const tags = typeof body.tags === "string" && body.tags.trim() ? normalizeTags(body.tags) : normalizeTags(c.concepts?.hashtags ?? []);
  const text = buildCaption(description, tags);
  const youtube = {
    title: (typeof body.yt_title === "string" && body.yt_title.trim() ? body.yt_title.trim() : defaultYoutubeTitle(base)).slice(0, 100),
    privacy: (body.yt_privacy === "unlisted" || body.yt_privacy === "private" ? body.yt_privacy : "public") as YoutubePrivacy,
  };

  const { data: signed } = await sb.storage.from(env.storageBucket).createSignedUrl(c.storage_key, 600);
  if (!signed?.signedUrl) throw new HttpError(409, "fișierul video lipsește din stocare");

  // Upload once, attach the same asset to one post per channel.
  const assetId = await uploadVideoFromUrl(signed.signedUrl, `${c.id}.mp4`);
  const done: { channel: string; id: string; dueAt: string | null }[] = [];
  const failed: { channel: string; error: string }[] = [];
  for (const channel of channels) {
    try {
      const post = await createVideoPost({ channel, text, assetId, mode, dueAt, aiGenerated: c.ai_generated_background, youtube, instagram: { shareToFeed: body.ig_feed !== false } });
      done.push({ channel: channel.service, id: post.id, dueAt: post.dueAt ?? dueAt });
    } catch (e) {
      failed.push({ channel: channel.service, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!done.length) throw new HttpError(502, failed.map((f) => `${f.channel}: ${f.error}`).join(" · "));

  const { error } = await sb.rpc("schedule_clip", { p_clip_id: c.id, p_buffer_post_id: done.map((d) => d.id).join(","), p_due_at: done[0].dueAt });
  if (error) throw error;
  return NextResponse.json({ ok: true, posts: done, failed }, { status: failed.length ? 207 : 200 });
});
