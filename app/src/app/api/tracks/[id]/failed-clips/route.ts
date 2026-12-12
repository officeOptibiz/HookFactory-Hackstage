import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { STALE_RENDER_MS } from "@/lib/live";

export const dynamic = "force-dynamic";

/** DELETE /api/tracks/:id/failed-clips -> 200 { deleted }. Removes every failed render of the track (owner only, RLS). */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const { data: t } = await sb.from("tracks").select("owner_id").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const { error, count } = await sb.from("clips").delete({ count: "exact" })
    .eq("track_id", id).eq("status", "DRAFT").is("storage_key", null);
  if (error) throw error;
  // Renders interrupted long ago (shown as failed) go too.
  const cutoff = new Date(Date.now() - STALE_RENDER_MS).toISOString();
  const { error: e2, count: c2 } = await sb.from("clips").delete({ count: "exact" })
    .eq("track_id", id).eq("status", "RENDERING").is("storage_key", null).lt("updated_at", cutoff);
  if (e2) throw e2;
  return NextResponse.json({ deleted: (count ?? 0) + (c2 ?? 0) });
});
