import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BYTES = 100 * 1024 * 1024;

type Detect = { detected: boolean; confidence: number; message_bits: string | null; reason?: string; z_match?: number };

/**
 * POST multipart { file } -> { detected, confidence, match: { id, recipient, track, created_at } | null }
 * Sends the suspect file to the worker's POST /detect with every watermark the user
 * can see as candidates, then maps the bits back to the recipient.
 */
export const POST = handle(async (req: Request) => {
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const { sb } = await requireUser();
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) throw new HttpError(400, "alege un fișier audio sau video");
  if (file.size > MAX_BYTES) throw new HttpError(413, "fișier prea mare (max 100 MB)");

  const { data: rows, error } = await sb.from("watermarks").select("id,recipient,message_bits,created_at,track_id,tracks(title)").limit(1000);
  if (error) throw error;
  type Row = { id: string; recipient: string; message_bits: string; created_at: string; track_id: string; tracks: { title: string } | null };
  const known = (rows ?? []) as unknown as Row[];

  const fd = new FormData();
  fd.append("file", file, file.name || "fisier");
  if (known.length) fd.append("candidates", known.map((w) => w.message_bits).join(","));
  const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/detect`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.workerToken}` },
    body: fd,
    signal: AbortSignal.timeout(110_000),
  });
  const out = (await res.json().catch(() => null)) as (Detect & { detail?: string }) | null;
  if (!res.ok || !out) throw new HttpError(res.status === 400 ? 400 : 502, `detectare: ${out?.detail ?? res.statusText}`);

  const hit = out.detected && out.message_bits ? known.find((w) => w.message_bits === out.message_bits) : undefined;
  return NextResponse.json({
    detected: out.detected,
    confidence: out.confidence,
    reason: out.reason ?? null,
    candidates: known.length,
    file: { name: file.name, size: file.size },
    match: hit ? { id: hit.id, recipient: hit.recipient, track: hit.tracks?.title ?? "—", track_id: hit.track_id, created_at: hit.created_at } : null,
    unknown_bits: out.detected && !hit ? out.message_bits : null,
  });
});
