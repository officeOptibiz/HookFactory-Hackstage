import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

const IMG = new Set(["jpg", "jpeg", "png", "webp"]);
const VID = new Set(["mp4", "mov", "webm", "m4v"]);

/**
 * POST { filename, license? } -> { asset, upload: { bucket, path } }
 * Registers an artist photo/video for the track; the browser then uploads it to
 * assets/<user>/<track>/<asset>.<ext>. Render sends these to the worker as signed URLs.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") throw new HttpError(503, "mock mode");
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => null)) as { filename?: unknown; license?: unknown } | null;
  const ext = (typeof body?.filename === "string" ? body.filename.split(".").pop() : "")?.toLowerCase() ?? "";
  const kind = IMG.has(ext) ? "image" : VID.has(ext) ? "video" : null;
  if (!kind) throw new HttpError(400, "image (jpg, png, webp) or video (mp4, mov, webm)");

  const assetId = `ast_${randomBytes(4).toString("hex")}`;
  const storage_key = `assets/${user.id}/${id}/${assetId}.${ext}`;
  const { data, error } = await sb
    .from("assets")
    .insert({ id: assetId, track_id: id, kind, storage_key, license: typeof body?.license === "string" ? body.license.slice(0, 200) : null })
    .select("id,kind,storage_key")
    .single();
  if (error) throw error;
  return NextResponse.json({ asset: data, upload: { bucket: env.storageBucket, path: storage_key } }, { status: 201 });
});

/** GET -> assets of the track. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (dataMode === "mock") return NextResponse.json({ assets: [] });
  const { id } = await ctx.params;
  const { sb } = await requireUser();
  const { data, error } = await sb.from("assets").select("id,kind,storage_key,created_at").eq("track_id", id).order("created_at");
  if (error) throw error;
  return NextResponse.json({ assets: data });
});
