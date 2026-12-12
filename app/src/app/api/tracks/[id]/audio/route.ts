import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET -> 302 to a short-lived signed link of the track's audio (waveform + ▶ on the track page). */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const { data: t } = await sb.from("tracks").select("owner_id,storage_key").eq("id", id).maybeSingle();
  if (!t || t.owner_id !== user.id) throw new HttpError(404, "track not found");
  const { data } = await sb.storage.from(env.storageBucket).createSignedUrl(t.storage_key, 1800);
  if (!data?.signedUrl) throw new HttpError(404, "audio missing in storage");
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, max-age=600", "Referrer-Policy": "no-referrer" } });
});
