import { NextResponse } from "next/server";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const thumbKey = (videoKey: string) => videoKey.replace(/\.mp4$/i, ".jpg");

/**
 * GET /api/clips/:id/thumb[?token=<magic link>] -> 302 to a signed URL of the clip's cover (clips/<track>/<clip>.jpg).
 * Same access rules as /video. Clips rendered before covers existed get one on first request (worker /thumbnail).
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(404, "no thumbnail in mock mode");
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token");
  const sb = await supabaseServer();
  const admin = supabaseAdmin();

  let videoKey: string | null = null;
  if (token) {
    const { data: review } = await sb.rpc("get_review", { p_token: token });
    const ok = (review as { clips?: { id: string }[] } | null)?.clips?.some((c) => c.id === id);
    if (!ok || !admin) throw new HttpError(404, "clip not found");
    const { data: row } = await admin.from("clips").select("storage_key").eq("id", id).maybeSingle();
    videoKey = row?.storage_key ?? null;
  } else {
    // RLS on clips decides who may see this clip; signing then uses the secret key (same as /video's fallback)
    const { data: row } = await sb.from("clips").select("storage_key").eq("id", id).maybeSingle();
    videoKey = row?.storage_key ?? null;
  }
  if (!videoKey || !/\.mp4$/i.test(videoKey)) throw new HttpError(404, "clip not rendered");
  const store = (admin ?? sb).storage.from(env.storageBucket);
  const key = thumbKey(videoKey);

  let { data } = await store.createSignedUrl(key, 3600);
  if (!data?.signedUrl) {
    // no cover yet: ask the worker to make one from the mp4
    if (!env.workerUrl || !env.workerToken) throw new HttpError(404, "no thumbnail");
    const { data: v } = await store.createSignedUrl(videoKey, 600);
    if (!v?.signedUrl) throw new HttpError(404, "file missing in storage");
    const r = await fetch(`${env.workerUrl.replace(/\/$/, "")}/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
      body: JSON.stringify({ video_url: v.signedUrl, key }),
      signal: AbortSignal.timeout(50_000),
      cache: "no-store",
    }).catch(() => null);
    if (!r?.ok) throw new HttpError(404, "thumbnail unavailable");
    ({ data } = await store.createSignedUrl(key, 3600));
  }
  if (!data?.signedUrl) throw new HttpError(404, "thumbnail unavailable");
  // cover never changes for a clip id: let the browser keep the redirect for a while
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, max-age=1800", "Referrer-Policy": "no-referrer" } });
});
