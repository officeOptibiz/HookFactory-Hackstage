import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { thumbRedirect } from "@/lib/thumbs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
  return thumbRedirect((admin ?? sb).storage.from(env.storageBucket), videoKey);
});
