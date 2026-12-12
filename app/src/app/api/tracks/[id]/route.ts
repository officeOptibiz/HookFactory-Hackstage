import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getTrack } from "@/lib/data";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const track = await getTrack(id);
  if (!track) return NextResponse.json({ error: "track not found" }, { status: 404 });
  return NextResponse.json({ track });
});

/** Deletes an own track: its files in the bucket, then the row (cascades to clips, concepts, links). */
export const DELETE = handle(async (_req, ctx: Ctx) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const { data: t } = await sb.from("tracks").select("id,owner_id").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");

  // Own folders only; clips/ and previews/ are written by the worker and kept for the audit trail.
  const keys: string[] = [];
  for (const dir of [`tracks/${user.id}/${id}`, `assets/${user.id}/${id}`]) {
    const { data } = await sb.storage.from(env.storageBucket).list(dir, { limit: 1000 });
    for (const f of data ?? []) if (f.id) keys.push(`${dir}/${f.name}`);
  }
  if (keys.length) await sb.storage.from(env.storageBucket).remove(keys);

  const { error } = await sb.from("tracks").delete().eq("id", id);
  if (error) throw error;
  return NextResponse.json({ ok: true, removed_files: keys.length });
});
