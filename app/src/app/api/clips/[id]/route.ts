import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";
import { STALE_RENDER_MS } from "@/lib/live";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/clips/:id -> 200 { ok }. Removes a clip whose render failed (status DRAFT, no video):
 * nothing can be done with it. RLS (clips_delete) allows it only for the track's owner.
 */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const { data: c } = await sb.from("clips").select("id,status,storage_key,updated_at").eq("id", id).maybeSingle();
  if (!c) throw new HttpError(404, "clip not found");
  const stuck = c.status === "RENDERING" && Date.now() - new Date(c.updated_at).getTime() > STALE_RENDER_MS;
  if (!(c.status === "DRAFT" || stuck) || c.storage_key) throw new HttpError(409, "se pot șterge doar clipurile eșuate");
  const { error, count } = await sb.from("clips").delete({ count: "exact" }).eq("id", id);
  if (error) throw error;
  if (!count) throw new HttpError(403, "doar proprietarul piesei poate șterge clipul");
  return NextResponse.json({ ok: true });
});
