import { NextResponse } from "next/server";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/clips/:id/video[?token=<magic link>] -> 302 to a short-lived signed URL.
 * Signed-in users: storage RLS decides. Magic-link visitors: the token must be valid
 * for this clip's track (get_review), then the URL is signed with the secret key.
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(404, "no video in mock mode");
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token");
  const sb = await supabaseServer();
  const ttl = Math.min(env.signedUrlTtl, 900);

  let signed: string | null = null;
  if (token) {
    const { data: review } = await sb.rpc("get_review", { p_token: token });
    const clip = (review as { clips?: { id: string; storage_key?: string }[] } | null)?.clips?.find((c) => c.id === id);
    if (!clip) throw new HttpError(404, "clip not found");
    const admin = supabaseAdmin();
    if (!admin) throw new HttpError(404, "preview unavailable");
    const { data: row } = await admin.from("clips").select("storage_key").eq("id", id).maybeSingle();
    if (!row?.storage_key) throw new HttpError(404, "clip not rendered");
    const { data } = await admin.storage.from(env.storageBucket).createSignedUrl(row.storage_key, ttl);
    signed = data?.signedUrl ?? null;
  } else {
    const { data: row } = await sb.from("clips").select("storage_key").eq("id", id).maybeSingle();
    if (!row?.storage_key) throw new HttpError(404, "clip not found");
    const { data } = await sb.storage.from(env.storageBucket).createSignedUrl(row.storage_key, ttl);
    signed = data?.signedUrl ?? null;
    if (!signed) {
      // RLS already allowed reading this clip row: sign with the secret key if the storage policy refused.
      const admin = supabaseAdmin();
      const { data: d2 } = admin ? await admin.storage.from(env.storageBucket).createSignedUrl(row.storage_key, ttl) : { data: null };
      if (!d2?.signedUrl) console.error("video: cannot sign", id, row.storage_key);
      signed = d2?.signedUrl ?? null;
    }
  }
  if (!signed) throw new HttpError(404, "file missing in storage");
  return NextResponse.redirect(signed, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
});
