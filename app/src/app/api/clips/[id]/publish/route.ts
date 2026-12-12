import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { buildCaption, defaultDescription, normalizeTags } from "@/lib/caption";
import { createVideoPost, listChannels, uploadVideoFromUrl, type PublishMode } from "@/lib/buffer";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST { channel_id, mode: "queue" | "now" | "at", due_at?, text?, tags? } -> 200 { buffer_post_id, due_at }
 * Sends an APPROVED clip of the user's own track to Buffer: Buffer downloads the mp4
 * from a short-lived signed URL, the post is created on the channel, then
 * schedule_clip() moves the clip to SCHEDULED (audited).
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { channel_id?: unknown; mode?: unknown; due_at?: unknown; text?: unknown; tags?: unknown };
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
  if (!c.storage_key) throw new HttpError(409, "clipul nu are fișier video");

  const channels = await listChannels();
  const channel = channels.find((ch) => ch.id === body.channel_id) ?? (channels.length === 1 ? channels[0] : undefined);
  if (!channel) throw new HttpError(400, "alege un canal Buffer");
  if (channel.isDisconnected) throw new HttpError(409, `canalul ${channel.name} e deconectat în Buffer`);

  // Empty fields fall back to the concept: on-screen text + "artist — title", and its hashtags.
  const description = typeof body.text === "string" && body.text.trim()
    ? body.text.trim().slice(0, 2000)
    : defaultDescription({ overlay: c.concepts?.on_screen_text, artist: c.tracks?.artist, title: c.tracks?.title });
  const tags = typeof body.tags === "string" && body.tags.trim() ? normalizeTags(body.tags) : normalizeTags(c.concepts?.hashtags ?? []);
  const text = buildCaption(description, tags);

  const { data: signed } = await sb.storage.from(env.storageBucket).createSignedUrl(c.storage_key, 600);
  if (!signed?.signedUrl) throw new HttpError(409, "fișierul video lipsește din stocare");

  const assetId = await uploadVideoFromUrl(signed.signedUrl, `${c.id}.mp4`);
  const post = await createVideoPost({ channel, text, assetId, mode, dueAt, aiGenerated: c.ai_generated_background });

  const { error } = await sb.rpc("schedule_clip", { p_clip_id: c.id, p_buffer_post_id: post.id, p_due_at: post.dueAt ?? dueAt });
  if (error) throw error;
  return NextResponse.json({ ok: true, buffer_post_id: post.id, due_at: post.dueAt ?? dueAt });
});
