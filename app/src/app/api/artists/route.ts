import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { CAMPAIGN_BUCKET, listArtists } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => NextResponse.json({ artists: await listArtists() }));

/**
 * POST { name, is_self? } -> creează artistul și întoarce folderul unde browserul urcă pozele:
 * <user id>/artists/<artist id>/ în bucketul hookfactory-campaigns.
 * Un singur artist "eu" (is_self) per user: dacă există deja, e refolosit.
 */
export const POST = handle(async (req: Request) => {
  if (dataMode === "mock") throw new HttpError(503, "campaigns need Supabase (mock mode)");
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => null)) as { name?: unknown; is_self?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
  const isSelf = body?.is_self === true;
  if (!name) throw new HttpError(400, "name required");

  if (isSelf) {
    const { data: existing } = await sb.from("artists").select("id,name,is_self").eq("is_self", true).limit(1).maybeSingle();
    if (existing) {
      if (existing.name !== name) await sb.from("artists").update({ name }).eq("id", existing.id);
      return NextResponse.json({ artist: { ...existing, name }, upload: { bucket: CAMPAIGN_BUCKET, prefix: `${user.id}/artists/${existing.id}/` } });
    }
  }

  const id = `art_${randomBytes(4).toString("hex")}`;
  const { data, error } = await sb.from("artists").insert({ id, owner_id: user.id, name, is_self: isSelf }).select("id,name,is_self").single();
  if (error) throw error;
  return NextResponse.json({ artist: data, upload: { bucket: CAMPAIGN_BUCKET, prefix: `${user.id}/artists/${id}/` } }, { status: 201 });
});
