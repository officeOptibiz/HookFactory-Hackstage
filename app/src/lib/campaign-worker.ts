/**
 * Campanii ↔ worker: referințele (URL-uri semnate), transformarea promptului (/campaign-prompt, OpenAI)
 * și video-ul (/campaign-video, Kling prin Higgsfield). Server only.
 */
import { CAMPAIGN_BUCKET, type VideoPromptMeta } from "./campaigns";
import { env } from "./env";
import { HttpError } from "./http";
import type { supabaseServer } from "./supabase/server";

type Sb = Awaited<ReturnType<typeof supabaseServer>>;

export type CampaignRow = {
  id: string;
  prompt: string;
  product_name: string;
  product_description: string | null;
  brand_name: string | null;
  aspect_ratio: string;
  duration_s: number;
  resolution: string;
  status: string;
  artist_photo_ids: string[];
  video_prompt: string | null;
  video_prompt_meta: VideoPromptMeta | null;
  result: Record<string, unknown> | null;
  artists: { name: string } | { name: string }[] | null;
};

export const CAMPAIGN_ROW_COLS =
  "id,prompt,product_name,product_description,brand_name,aspect_ratio,duration_s,resolution,status,artist_photo_ids,video_prompt,video_prompt_meta,result,artists(name)";

export async function loadCampaign(sb: Sb, id: string): Promise<CampaignRow> {
  const { data } = await sb.from("campaigns").select(CAMPAIGN_ROW_COLS).eq("id", id).maybeSingle();
  if (!data) throw new HttpError(404, "campaign not found");
  return data as unknown as CampaignRow;
}

export function artistName(c: CampaignRow) {
  return (Array.isArray(c.artists) ? c.artists[0] : c.artists)?.name ?? null;
}

/** Toate pozele campaniei ca URL-uri semnate (le citesc OpenAI și Higgsfield): artist, produs, logo. */
export async function campaignRefs(sb: Sb, c: CampaignRow, ttl = 6 * 3600) {
  const [{ data: photos }, { data: assets }] = await Promise.all([
    c.artist_photo_ids.length
      ? sb.from("artist_photos").select("id,storage_key").in("id", c.artist_photo_ids)
      : Promise.resolve({ data: [] as { id: string; storage_key: string }[] }),
    sb.from("campaign_assets").select("kind,storage_key").eq("campaign_id", c.id).in("kind", ["product", "logo"]).order("created_at"),
  ]);
  // ordinea aleasă de user
  const order = new Map(c.artist_photo_ids.map((id, i) => [id, i]));
  const artistKeys = (photos ?? []).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)).map((p) => p.storage_key);
  const productKeys = (assets ?? []).filter((a) => a.kind === "product").map((a) => a.storage_key);
  const logoKey = (assets ?? []).find((a) => a.kind === "logo")?.storage_key ?? null;
  const keys = [...artistKeys, ...productKeys, ...(logoKey ? [logoKey] : [])];
  const { data: signed } = keys.length ? await sb.storage.from(CAMPAIGN_BUCKET).createSignedUrls(keys, ttl) : { data: [] };
  const url = new Map((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl]));
  const pick = (ks: string[]) => ks.map((k) => url.get(k)).filter((u): u is string => !!u);
  return { artist: pick(artistKeys), product: pick(productKeys), logo: logoKey ? url.get(logoKey) ?? null : null };
}

export async function callWorker<T>(path: string, body: unknown, timeoutMs = 110_000): Promise<T> {
  if (!env.workerUrl || !env.workerToken) throw new HttpError(503, "worker not configured (WORKER_URL / WORKER_TOKEN)");
  const r = await fetch(`${env.workerUrl.replace(/\/$/, "")}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.workerToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const out = (await r.json().catch(() => null)) as (T & { detail?: unknown }) | null;
  if (!r.ok || !out) {
    const d = out?.detail;
    throw new HttpError(502, `worker ${path} ${r.status}: ${typeof d === "string" ? d : d ? JSON.stringify(d).slice(0, 300) : "fără răspuns"}`);
  }
  return out;
}

type PromptOut = { title: string; duration_s: number; shots: number; video_prompt: string; summary_ro: string };

/** Brief liber → regie (OpenAI cu vision), salvată în campaigns.video_prompt. */
export async function generateVideoPrompt(sb: Sb, c: CampaignRow, opts: { duration?: number; extra?: string | null } = {}) {
  const refs = await campaignRefs(sb, c, 900);
  const duration = opts.duration ?? c.duration_s ?? 20;
  const out = await callWorker<PromptOut>("/campaign-prompt", {
    campaign_id: c.id,
    request: c.prompt,
    artist: artistName(c),
    product_name: c.product_name,
    product_description: c.product_description,
    brand_name: c.brand_name,
    aspect_ratio: c.aspect_ratio,
    duration_s: duration,
    extra: opts.extra ?? null,
    artist_images: refs.artist, // workerul alege aceleași poze, în aceeași ordine, ca la video (@image_N)
    product_images: refs.product,
    logo_image: refs.logo,
  });
  const meta: VideoPromptMeta = { title: out.title, duration_s: duration, aspect_ratio: c.aspect_ratio, shots: out.shots, summary_ro: out.summary_ro, edited: false, extra: opts.extra ?? null };
  const { error } = await sb.from("campaigns").update({ video_prompt: out.video_prompt, video_prompt_meta: meta, video_prompt_at: new Date().toISOString() }).eq("id", c.id);
  if (error) throw error;
  c.video_prompt = out.video_prompt;
  c.video_prompt_meta = meta;
  return { video_prompt: out.video_prompt, meta };
}

export type VideoLaunch = {
  dry_run?: boolean;
  job_id?: string;
  status?: string;
  reused?: boolean;
  endpoint: string;
  body: { prompt: string; image_urls: string[]; duration: number; aspect_ratio: string; resolution: string };
  prompt_chars: number;
  adjustments: string[];
  tags: { artist: string[]; product: string[]; logo: string[] };
  price_usd: number | null;
  refs: { artist: number; product: number; logo: number; dropped: number };
  output: string;
  live: boolean;
  has_key: boolean;
  estimate?: { usd?: string; error?: string };
};

export type WorkerJob = {
  // request_id e pus de worker încă de la trimitere (on_status), deci există și dacă jobul eșuează la salvare
  status: "running" | "done" | "failed";
  hf_status?: string;
  request_id?: string;
  error?: string;
  elapsed_s?: number;
  result?: { video_key: string; bucket: string; request_id: string; model: string; elapsed_s: number };
};
