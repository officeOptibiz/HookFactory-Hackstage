import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { listTracks } from "@/lib/data";
import { dataMode, env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => NextResponse.json({ tracks: await listTracks() }));

const AUDIO_EXT = new Set(["wav", "mp3", "aiff", "aif", "flac", "m4a", "ogg"]);

/**
 * POST { title, artist?, lyrics?, filename, released? }
 * Creates the track row (status UPLOADED) and returns where the browser uploads the file:
 * tracks/<user id>/<track id>/original.<ext> in the private bucket (storage RLS allows only the
 * user's own folder of a track they own). The file never passes through this server.
 */
export const POST = handle(async (req: Request) => {
  if (dataMode === "mock") throw new HttpError(503, "upload needs Supabase (mock mode)");
  const { sb, user } = await requireUser();
  const body = (await req.json().catch(() => null)) as { title?: unknown; artist?: unknown; lyrics?: unknown; filename?: unknown; released?: unknown } | null;

  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
  const filename = typeof body?.filename === "string" ? body.filename : "";
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (!title) throw new HttpError(400, "title required");
  if (!AUDIO_EXT.has(ext)) throw new HttpError(400, "audio file must be wav, mp3, aiff, flac, m4a or ogg");

  const id = `trk_${randomBytes(4).toString("hex")}`;
  const storage_key = `tracks/${user.id}/${id}/original.${ext}`;
  const { data, error } = await sb
    .from("tracks")
    .insert({
      id,
      owner_id: user.id,
      title,
      artist: typeof body?.artist === "string" && body.artist.trim() ? body.artist.trim().slice(0, 200) : null,
      lyrics: typeof body?.lyrics === "string" && body.lyrics.trim() ? body.lyrics.slice(0, 20000) : null,
      storage_key,
      released: body?.released === true,
    })
    .select("id,title,artist,status,created_at,updated_at")
    .single();
  if (error) throw error;
  return NextResponse.json({ track: data, upload: { bucket: env.storageBucket, path: storage_key } }, { status: 201 });
});
