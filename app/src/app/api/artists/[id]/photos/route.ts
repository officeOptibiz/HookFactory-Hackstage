import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST { keys: string[] } -> înregistrează pozele deja urcate în <user>/artists/<id>/. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => null)) as { keys?: unknown } | null;
  const prefix = `${user.id}/artists/${id}/`;
  const keys = Array.isArray(body?.keys) ? body.keys.filter((k): k is string => typeof k === "string") : [];
  if (!keys.length || keys.length > 30) throw new HttpError(400, "1-30 keys required");
  if (keys.some((k) => !k.startsWith(prefix) || k.includes(".."))) throw new HttpError(400, "key outside the artist folder");

  const { data: a } = await sb.from("artists").select("owner_id").eq("id", id).maybeSingle();
  if (!a) throw new HttpError(404, "artist not found");
  if (a.owner_id !== user.id) throw new HttpError(403, "preset artists are read-only (photos come from the bucket)");

  const { data, error } = await sb
    .from("artist_photos")
    .insert(keys.map((storage_key) => ({ artist_id: id, owner_id: user.id, storage_key })))
    .select("id,storage_key");
  if (error) throw error;
  return NextResponse.json({ photos: data }, { status: 201 });
});
