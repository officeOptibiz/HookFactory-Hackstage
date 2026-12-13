/**
 * Campanii: separat de piese/clipuri. Tabele artists, artist_photos, campaigns, campaign_assets
 * (supabase/migrations/20261213120000_campaigns.sql), fișiere în bucketul privat hookfactory-campaigns.
 * Toate citirile trec prin RLS-ul userului logat (owner only).
 */
import { dataMode, env } from "./env";
import { supabaseServer } from "./supabase/server";

export const CAMPAIGN_BUCKET = "hookfactory-campaigns";

export type CampaignStatus = "DRAFT" | "QUEUED" | "GENERATING" | "READY" | "FAILED";
export type AspectRatio = "auto" | "21:9" | "16:9" | "1:1" | "9:16" | "4:5";
export type Resolution = "720p" | "1080p" | "4k";

export type ArtistPhoto = { id: string; storage_key: string; url: string | null };
/** preset = artist fix (demo), owner_id NULL, poze doar din bucket: presets/<folder>/ */
export type Artist = { id: string; name: string; is_self: boolean; preset: boolean; folder: string | null; photos: ArtistPhoto[] };

export type CampaignAsset = { id: string; kind: "product" | "logo" | "output"; storage_key: string; url: string | null; status?: string | null };
export type Campaign = {
  id: string;
  name: string;
  artist_id: string | null;
  artist_name: string | null;
  artist_photo_ids: string[];
  product_name: string;
  product_description: string | null;
  brand_name: string | null;
  prompt: string;
  aspect_ratio: AspectRatio;
  duration_s: number;
  resolution: Resolution;
  status: CampaignStatus;
  created_at: string;
  video_prompt: string | null;
  video_prompt_meta: VideoPromptMeta | null;
  video_prompt_at: string | null;
  result: Record<string, unknown> | null;
};
export type VideoPromptMeta = { title?: string; duration_s?: number; aspect_ratio?: string; shots?: number; summary_ro?: string; edited?: boolean; extra?: string | null };
export type CampaignDetail = Campaign & { photos: ArtistPhoto[]; assets: CampaignAsset[] };
export type CampaignCard = Campaign & { cover: string | null; photo_count: number; product_count: number; has_logo: boolean; pending_count: number; approved_count: number };

type Sb = Awaited<ReturnType<typeof supabaseServer>>;

async function sign(sb: Sb, keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const { data } = await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrls(keys, env.signedUrlTtl);
  for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl);
  return out;
}

const CAMPAIGN_COLS =
  "id,name,artist_id,artist_photo_ids,product_name,product_description,brand_name,prompt,aspect_ratio,duration_s,resolution,status,created_at,video_prompt,video_prompt_meta,video_prompt_at,result,artists(name)";

type CampaignRow = Omit<Campaign, "artist_name"> & { artists: { name: string } | { name: string }[] | null };
function toCampaign(r: CampaignRow): Campaign {
  const a = Array.isArray(r.artists) ? r.artists[0] : r.artists;
  const { artists: _drop, ...rest } = r;
  return { ...rest, artist_name: a?.name ?? null };
}

/** Artiștii userului, cu pozele semnate (pentru alegerea din listă). */
export async function listArtists(): Promise<Artist[]> {
  if (dataMode === "mock") return [];
  const sb = await supabaseServer();
  await sb.rpc("sync_preset_artist_photos"); // pozele puse din dashboard în presets/<slug>/
  const { data, error } = await sb
    .from("artists")
    .select("id,name,is_self,owner_id,slug,artist_photos(id,storage_key,created_at)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  type Row = { id: string; name: string; is_self: boolean; owner_id: string | null; slug: string | null; artist_photos: { id: string; storage_key: string; created_at: string }[] };
  const rank = (r: Row) => (r.owner_id === null ? 0 : r.is_self ? 1 : 2);
  const rows = ((data ?? []) as Row[]).sort((a, b) => rank(a) - rank(b) || (a.owner_id === null ? a.name.localeCompare(b.name) : 0));
  for (const r of rows) r.artist_photos.sort((a, b) => a.storage_key.localeCompare(b.storage_key));
  const urls = await sign(sb, rows.flatMap((r) => r.artist_photos.map((p) => p.storage_key)));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    is_self: r.is_self,
    preset: r.owner_id === null,
    folder: r.owner_id === null && r.slug ? `presets/${r.slug}/` : null,
    photos: r.artist_photos.map((p) => ({ id: p.id, storage_key: p.storage_key, url: urls.get(p.storage_key) ?? null })),
  }));
}

export async function listCampaigns(): Promise<CampaignCard[]> {
  if (dataMode === "mock") return [];
  const sb = await supabaseServer();
  const { data, error } = await sb.from("campaigns").select(`${CAMPAIGN_COLS},campaign_assets(kind,storage_key,status)`).order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as unknown as (CampaignRow & { campaign_assets: { kind: string; storage_key: string; status: string | null }[] })[];

  // Copertă: prima poză de artist aleasă, altfel prima poză de produs.
  const photoIds = [...new Set(rows.flatMap((r) => r.artist_photo_ids.slice(0, 1)))];
  const { data: photos } = photoIds.length
    ? await sb.from("artist_photos").select("id,storage_key").in("id", photoIds)
    : { data: [] as { id: string; storage_key: string }[] };
  const photoKey = new Map((photos ?? []).map((p) => [p.id, p.storage_key]));
  const coverKey = (r: (typeof rows)[number]) =>
    photoKey.get(r.artist_photo_ids[0]) ?? r.campaign_assets.find((a) => a.kind === "product")?.storage_key ?? null;
  const urls = await sign(sb, rows.map(coverKey).filter((k): k is string => !!k));

  return rows.map((r) => {
    const key = coverKey(r);
    return {
      ...toCampaign(r),
      cover: key ? urls.get(key) ?? null : null,
      photo_count: r.artist_photo_ids.length,
      product_count: r.campaign_assets.filter((a) => a.kind === "product").length,
      has_logo: r.campaign_assets.some((a) => a.kind === "logo"),
      pending_count: r.campaign_assets.filter((a) => a.kind === "output" && a.status === "PENDING_APPROVAL").length,
      approved_count: r.campaign_assets.filter((a) => a.kind === "output" && (a.status === "APPROVED" || a.status === "SCHEDULED")).length,
    };
  });
}

export async function getCampaign(id: string): Promise<CampaignDetail | null> {
  if (dataMode === "mock") return null;
  const sb = await supabaseServer();
  const { data, error } = await sb.from("campaigns").select(CAMPAIGN_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const c = toCampaign(data as unknown as CampaignRow);

  const [{ data: photos }, { data: assets }] = await Promise.all([
    c.artist_photo_ids.length
      ? sb.from("artist_photos").select("id,storage_key").in("id", c.artist_photo_ids)
      : Promise.resolve({ data: [] as { id: string; storage_key: string }[] }),
    sb.from("campaign_assets").select("id,kind,storage_key,status").eq("campaign_id", id).order("created_at"),
  ]);
  const urls = await sign(sb, [...(photos ?? []), ...(assets ?? [])].map((x) => x.storage_key));
  return {
    ...c,
    photos: (photos ?? []).map((p) => ({ ...p, url: urls.get(p.storage_key) ?? null })),
    assets: ((assets ?? []) as Omit<CampaignAsset, "url">[]).map((a) => ({ ...a, url: urls.get(a.storage_key) ?? null })),
  };
}
