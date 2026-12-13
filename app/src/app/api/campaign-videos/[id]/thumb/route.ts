import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { handle, HttpError } from "@/lib/http";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { thumbRedirect } from "@/lib/thumbs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/campaign-videos/:id/thumb[?token=<link jurat>] -> 302 to the video's cover (<…>/output/<x>.jpg).
 * Same access rules as /video. Older videos get a cover on first request (worker /thumbnail).
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token");
  const sb = await supabaseServer();
  const admin = supabaseAdmin();
  let key: string | null = null;
  if (token) {
    const { data: review } = await sb.rpc("get_campaign_review", { p_token: token });
    const ok = (review as { videos?: { id: string }[] } | null)?.videos?.some((v) => v.id === id);
    if (!ok || !admin) throw new HttpError(404, "video not found");
    const { data: row } = await admin.from("campaign_assets").select("storage_key").eq("id", id).eq("kind", "output").maybeSingle();
    key = row?.storage_key ?? null;
  } else {
    const { data: row } = await sb.from("campaign_assets").select("storage_key").eq("id", id).eq("kind", "output").maybeSingle();
    key = row?.storage_key ?? null;
  }
  if (!key) throw new HttpError(404, "video not found");
  return thumbRedirect((admin ?? sb).storage.from(CAMPAIGN_BUCKET), key, CAMPAIGN_BUCKET);
});
