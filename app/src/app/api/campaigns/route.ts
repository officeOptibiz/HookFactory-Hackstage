import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { listCampaigns } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => NextResponse.json({ campaigns: await listCampaigns() }));

const RATIOS = new Set(["auto", "21:9", "16:9", "1:1", "9:16"]);
const RESOLUTIONS = new Set(["720p", "1080p", "4k"]);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * POST { id, name, artist_id, artist_photo_ids[], product_name, product_description?, brand_name?,
 *        prompt, aspect_ratio?, assets: [{ kind: "product" | "logo", key }] }
 * Fișierele sunt deja urcate de browser în <user>/campaigns/<id>/<kind>/ (bucket hookfactory-campaigns).
 * Id-ul vine de la client ca să existe folderul înaintea rândului.
 */
export const POST = handle(async (req: Request) => {
  if (dataMode === "mock") throw new HttpError(503, "campaigns need Supabase (mock mode)");
  const { sb, user } = await requireUser();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) throw new HttpError(400, "json body required");

  const id = typeof b.id === "string" && /^cmp_[0-9a-f]{8}$/.test(b.id) ? b.id : null;
  const name = str(b.name, 160);
  const productName = str(b.product_name, 160);
  const prompt = str(b.prompt, 4000);
  const artistId = str(b.artist_id, 40);
  const ratio = typeof b.aspect_ratio === "string" && RATIOS.has(b.aspect_ratio) ? b.aspect_ratio : "9:16";
  const resolution = typeof b.resolution === "string" && RESOLUTIONS.has(b.resolution) ? b.resolution : "720p";
  const duration = typeof b.duration_s === "number" && b.duration_s >= 3 && b.duration_s <= 30 ? Math.round(b.duration_s) : 20;
  if (!id) throw new HttpError(400, "invalid campaign id");
  if (!name || !productName || !prompt) throw new HttpError(400, "name, product_name and prompt required");
  if (!artistId) throw new HttpError(400, "artist required");

  const photoIds = Array.isArray(b.artist_photo_ids) ? b.artist_photo_ids.filter((x): x is string => typeof x === "string").slice(0, 30) : [];
  if (!photoIds.length) throw new HttpError(400, "pick at least one artist photo");
  const { data: owned } = await sb.from("artist_photos").select("id").eq("artist_id", artistId).in("id", photoIds);
  if ((owned ?? []).length !== photoIds.length) throw new HttpError(400, "photos do not belong to this artist");

  const assets = (Array.isArray(b.assets) ? b.assets : [])
    .map((a) => a as { kind?: unknown; key?: unknown })
    .filter((a): a is { kind: "product" | "logo"; key: string } => (a.kind === "product" || a.kind === "logo") && typeof a.key === "string");
  if (assets.some((a) => !a.key.startsWith(`${user.id}/campaigns/${id}/${a.kind}/`) || a.key.includes(".."))) {
    throw new HttpError(400, "asset key outside the campaign folder");
  }
  if (!assets.some((a) => a.kind === "product")) throw new HttpError(400, "at least one product image required");
  if (assets.filter((a) => a.kind === "logo").length > 1) throw new HttpError(400, "only one logo");

  const { data, error } = await sb
    .from("campaigns")
    .insert({
      id,
      owner_id: user.id,
      name,
      artist_id: artistId,
      artist_photo_ids: photoIds,
      product_name: productName,
      product_description: str(b.product_description, 2000),
      brand_name: str(b.brand_name, 160),
      prompt,
      aspect_ratio: ratio,
      duration_s: duration,
      resolution,
      status: "DRAFT",
    })
    .select("id")
    .single();
  if (error) throw error;

  const { error: aerr } = await sb
    .from("campaign_assets")
    .insert(assets.map((a) => ({ campaign_id: id, owner_id: user.id, kind: a.kind, storage_key: a.key })));
  if (aerr) {
    await sb.from("campaigns").delete().eq("id", id);
    throw aerr;
  }
  return NextResponse.json({ campaign: data }, { status: 201 });
});
