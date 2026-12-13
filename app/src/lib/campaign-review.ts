/**
 * Campanii: aprobări (desk + link pentru jurat) și Buffer, la fel ca la piese.
 * Unitatea = un video generat (campaign_assets kind=output) cu status PENDING_APPROVAL/APPROVED/REJECTED/SCHEDULED.
 * Tranzițiile trec doar prin funcțiile Postgres (decide_campaign_video, decide_campaign_by_token, schedule_campaign_video).
 */
import { CAMPAIGN_BUCKET } from "./campaigns";
import { supabaseServer } from "./supabase/server";
import type { ReviewState } from "./view";

/** Video Kling = conținut AI cu o persoană reală: doar canalele unde Buffer pune eticheta AI a platformei. */
export const AI_LABEL_SERVICES = new Set(["youtube", "instagram"]);

export type CampaignVideoStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "SCHEDULED";

const STATE: Record<string, ReviewState> = { PENDING_APPROVAL: "pending", APPROVED: "approved", REJECTED: "rejected" };
export const reviewState = (s: string | null | undefined): ReviewState => STATE[s ?? ""] ?? "pending";

const TZ = "Europe/Bucharest";
const when = (iso: string) => new Date(iso).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });

export type CampaignReviewItem = {
  assetId: string; campaignId: string; campaign: string; artist: string; product: string; brand: string | null;
  prompt: string; summary: string | null; ratio: string; duration: string; resolution: string; created: string;
  state: ReviewState; video: string | null;
};

type AssetRow = {
  id: string; campaign_id: string; storage_key: string; status: string | null; created_at: string;
  campaigns: {
    name: string; product_name: string; brand_name: string | null; prompt: string; aspect_ratio: string; duration_s: number | null;
    resolution: string | null; video_prompt_meta: { summary_ro?: string } | null; artists: { name: string } | null;
  } | null;
};

const ASSET_COLS =
  "id,campaign_id,storage_key,status,created_at,campaigns(name,product_name,brand_name,prompt,aspect_ratio,duration_s,resolution,video_prompt_meta,artists(name))";

async function signAll(sb: Awaited<ReturnType<typeof supabaseServer>>, keys: string[], ttl = 3600) {
  if (!keys.length) return new Map<string, string>();
  const { data } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrls(keys, ttl);
  return new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl]));
}

function toItem(r: AssetRow, url: string | null): CampaignReviewItem {
  const c = r.campaigns;
  return {
    assetId: r.id,
    campaignId: r.campaign_id,
    campaign: c?.name ?? "—",
    artist: c?.artists?.name ?? "—",
    product: c?.product_name ?? "—",
    brand: c?.brand_name ?? null,
    prompt: c?.prompt ?? "",
    summary: c?.video_prompt_meta?.summary_ro ?? null,
    ratio: c?.aspect_ratio ?? "9:16",
    duration: c?.duration_s ? `${c.duration_s} s` : "—",
    resolution: c?.resolution ?? "720p",
    created: when(r.created_at),
    state: reviewState(r.status),
    video: url,
  };
}

/** Coada de aprobare: video-urile campaniilor userului, cele în așteptare primele. */
export async function getCampaignReviewQueue() {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("campaign_assets")
    .select(ASSET_COLS)
    .eq("kind", "output")
    .in("status", ["PENDING_APPROVAL", "APPROVED", "REJECTED"])
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const rows = (data ?? []) as unknown as AssetRow[];
  rows.sort((a, b) => Number(b.status === "PENDING_APPROVAL") - Number(a.status === "PENDING_APPROVAL"));
  const urls = await signAll(sb, rows.map((r) => r.storage_key));
  const items = rows.map((r) => toItem(r, urls.get(r.storage_key) ?? null));
  const campaigns: { id: string; title: string; pending: number }[] = [];
  for (const i of items) {
    let t = campaigns.find((x) => x.id === i.campaignId);
    if (!t) campaigns.push((t = { id: i.campaignId, title: i.campaign, pending: 0 }));
    if (i.state === "pending") t.pending++;
  }
  return { items, campaigns };
}

export type CampaignPublishItem = CampaignReviewItem & { status: CampaignVideoStatus; bufferPostId: string | null; defaultText: string; defaultYtTitle: string };

/** Video-uri aprobate (de trimis în Buffer) + cele deja trimise. */
export async function getCampaignPublish(): Promise<CampaignPublishItem[]> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("campaign_assets")
    .select(`${ASSET_COLS},buffer_post_id`)
    .eq("kind", "output")
    .in("status", ["APPROVED", "SCHEDULED"])
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const rows = (data ?? []) as unknown as (AssetRow & { buffer_post_id: string | null })[];
  const urls = await signAll(sb, rows.map((r) => r.storage_key));
  return rows.map((r) => {
    const it = toItem(r, urls.get(r.storage_key) ?? null);
    return { ...it, status: r.status as CampaignVideoStatus, bufferPostId: r.buffer_post_id, ...campaignCaption(it) };
  });
}

/** Textul implicit al postării: artist × produs (brand). Eticheta AI se pune separat, pe platformă. */
export function campaignCaption(c: { artist: string; product: string; brand: string | null; campaign: string }) {
  const head = [c.artist !== "—" ? c.artist : null, c.brand || null].filter(Boolean).join(" × ");
  const defaultText = [head || c.campaign, c.product !== "—" ? c.product : null].filter(Boolean).join(" — ");
  return { defaultText, defaultYtTitle: defaultText.slice(0, 100) };
}

/* ---------- Link pentru jurat ---------- */

type ReviewRpc = {
  recipient: string; expires_at: string;
  campaign: { id: string; name: string; brand_name: string | null; product_name: string; aspect_ratio: string; duration_s: number | null; artist: string | null };
  videos: { id: string; status: string; created_at: string }[];
};

export type CampaignMobileReview = {
  assetId: string; position: string; campaign: string; title: string; expires: string; ratio: string; duration: string;
  signedAs: string; state: ReviewState; pendingLeft: number; video: string;
};

export async function getCampaignMobileReview(token: string): Promise<CampaignMobileReview | null> {
  if (!token) return null;
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("get_campaign_review", { p_token: token });
  if (error) throw error;
  const r = data as ReviewRpc | null;
  if (!r || r.videos.length === 0) return null;
  const idx = Math.max(0, r.videos.findIndex((v) => v.status === "PENDING_APPROVAL"));
  const v = r.videos[idx];
  const mins = Math.max(0, Math.round((new Date(r.expires_at).getTime() - Date.now()) / 60000));
  const c = r.campaign;
  return {
    assetId: v.id,
    position: `Video ${idx + 1} din ${r.videos.length}`,
    campaign: c.name,
    title: [c.artist, [c.brand_name, c.product_name].filter(Boolean).join(" · ")].filter(Boolean).join(" × "),
    expires: mins >= 120 ? `${Math.round(mins / 60)} h` : `${mins} min`,
    ratio: c.aspect_ratio === "auto" ? "auto" : c.aspect_ratio,
    duration: c.duration_s ? `${c.duration_s} s` : "—",
    signedAs: r.recipient,
    state: reviewState(v.status),
    pendingLeft: r.videos.filter((x) => x.status === "PENDING_APPROVAL").length,
    video: `/api/campaign-videos/${v.id}/video?token=${encodeURIComponent(token)}`,
  };
}
