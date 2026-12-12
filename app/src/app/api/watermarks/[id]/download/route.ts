import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { handle, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET -> 302 to a fresh 24 h signed link of a watermarked preview (owner only). */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { sb, user } = await requireUser();
  const { data: w } = await sb.from("watermarks").select("id,recipient,storage_key,tracks(owner_id)").eq("id", id).maybeSingle();
  const row = w as unknown as { recipient: string; storage_key: string; tracks: { owner_id: string | null } | null } | null;
  if (!row || row.tracks?.owner_id !== user.id) throw new HttpError(404, "preview not found");
  const { data } = await sb.storage.from(env.storageBucket).createSignedUrl(row.storage_key, 24 * 60 * 60, { download: `${row.recipient.replace(/[^\w.-]+/g, "_")}.mp3` });
  if (!data?.signedUrl) throw new HttpError(404, "file missing in storage");
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
});
