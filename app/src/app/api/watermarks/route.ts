import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Download link handed to the recipient: long enough to be useful, still expiring. */
const SHARE_TTL_S = 24 * 60 * 60;

/**
 * POST { track_id, recipient } -> 201 { id, recipient, url, expires_at }
 * The worker makes a preview mp3 with an inaudible watermark unique to this recipient
 * (POST /watermark), add_watermark() records it, and the owner gets a signed link to send.
 */
export const POST = handle(async (req: Request) => {
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { track_id?: unknown; recipient?: unknown };
  const trackId = typeof body.track_id === "string" ? body.track_id : "";
  const recipient = typeof body.recipient === "string" ? body.recipient.trim().slice(0, 200) : "";
  if (!trackId || !recipient) throw new HttpError(400, "alege piesa și scrie destinatarul");

  const { data: t } = await sb.from("tracks").select("id,owner_id,storage_key").eq("id", trackId).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const bucket = sb.storage.from(env.storageBucket);
  const { data: audio } = await bucket.createSignedUrl(t.storage_key, 900);
  if (!audio?.signedUrl) throw new HttpError(409, "fișierul audio lipsește din stocare");

  // message_bits is UNIQUE: on the rare collision ask the worker for new random bits.
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/watermark`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
      body: JSON.stringify({ track_id: trackId, audio_url: audio.signedUrl, recipient }),
      signal: AbortSignal.timeout(110_000),
    });
    const out = (await res.json().catch(() => null)) as
      | { watermark_id?: string; message_bits?: string; storage_key?: string; detail?: string }
      | null;
    if (!res.ok || !out?.watermark_id || !out.message_bits || !out.storage_key) {
      throw new HttpError(502, `worker /watermark ${res.status}: ${out?.detail ?? "răspuns incomplet"}`);
    }
    const { error } = await sb.rpc("add_watermark", {
      p_id: out.watermark_id, p_track_id: trackId, p_recipient: recipient, p_message_bits: out.message_bits, p_storage_key: out.storage_key,
    });
    if (error?.code === "23505") continue;
    if (error) throw error;
    const { data: share } = await bucket.createSignedUrl(out.storage_key, SHARE_TTL_S, { download: `${recipient.replace(/[^\w.-]+/g, "_")}.mp3` });
    return NextResponse.json(
      { id: out.watermark_id, recipient, url: share?.signedUrl ?? null, expires_at: new Date(Date.now() + SHARE_TTL_S * 1000).toISOString() },
      { status: 201 },
    );
  }
  throw new HttpError(409, "nu s-a putut genera un watermark unic, încearcă din nou");
});
