import { NextResponse } from "next/server";
import { CAMPAIGN_BUCKET } from "@/lib/campaigns";
import { handle, HttpError } from "@/lib/http";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/campaign-videos/:id/video[?token=<link jurat>] -> 302 to a short-lived signed URL.
 * Owner: storage RLS decides. Juror: the token must be valid for this video's campaign
 * (get_campaign_review), then the URL is signed with the secret key.
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token");
  const sb = await supabaseServer();
  let signed: string | null = null;
  if (token) {
    const { data: review } = await sb.rpc("get_campaign_review", { p_token: token });
    const ok = (review as { videos?: { id: string }[] } | null)?.videos?.some((v) => v.id === id);
    if (!ok) throw new HttpError(404, "video not found");
    const admin = supabaseAdmin();
    if (!admin) throw new HttpError(404, "preview unavailable");
    const { data: row } = await admin.from("campaign_assets").select("storage_key").eq("id", id).eq("kind", "output").maybeSingle();
    if (!row?.storage_key) throw new HttpError(404, "video not found");
    const { data } = await admin.storage.from(CAMPAIGN_BUCKET).createSignedUrl(row.storage_key, 900);
    signed = data?.signedUrl ?? null;
  } else {
    const { data: row } = await sb.from("campaign_assets").select("storage_key").eq("id", id).eq("kind", "output").maybeSingle();
    if (!row?.storage_key) throw new HttpError(404, "video not found");
    const { data } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrl(row.storage_key, 900);
    signed = data?.signedUrl ?? null;
  }
  if (!signed) throw new HttpError(404, "file missing in storage");
  return NextResponse.redirect(signed, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
});
