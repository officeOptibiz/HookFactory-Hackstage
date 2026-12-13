/**
 * Coperte JPG pentru video-uri: stau lângă mp4 (aceeași cheie, .jpg). Worker-ul le face la randare;
 * pentru video-urile mai vechi le cerem la prima afișare (worker /thumbnail, ~1–2 s). Server only.
 */
import { NextResponse } from "next/server";
import { env } from "./env";
import { HttpError } from "./http";
import type { supabaseServer } from "./supabase/server";

type Store = ReturnType<Awaited<ReturnType<typeof supabaseServer>>["storage"]["from"]>;

/** Semnează coperta (o generează dacă lipsește) și întoarce redirectul 302 către ea. */
export async function thumbRedirect(store: Store, videoKey: string, bucket?: "hookfactory-campaigns") {
  if (!/\.mp4$/i.test(videoKey)) throw new HttpError(404, "no video");
  const key = videoKey.replace(/\.mp4$/i, ".jpg");
  let { data } = await store.createSignedUrl(key, 3600);
  if (!data?.signedUrl) {
    if (!env.workerUrl || !env.workerToken) throw new HttpError(404, "no thumbnail");
    const { data: v } = await store.createSignedUrl(videoKey, 600);
    if (!v?.signedUrl) throw new HttpError(404, "file missing in storage");
    const r = await fetch(`${env.workerUrl.replace(/\/$/, "")}/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
      body: JSON.stringify({ video_url: v.signedUrl, key, ...(bucket ? { bucket } : {}) }),
      signal: AbortSignal.timeout(50_000),
      cache: "no-store",
    }).catch(() => null);
    if (!r?.ok) throw new HttpError(404, "thumbnail unavailable");
    ({ data } = await store.createSignedUrl(key, 3600));
  }
  if (!data?.signedUrl) throw new HttpError(404, "thumbnail unavailable");
  // coperta unui video nu se schimbă: browserul poate păstra redirectul o vreme
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, max-age=1800", "Referrer-Policy": "no-referrer" } });
}
