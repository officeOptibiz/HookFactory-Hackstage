import { NextResponse } from "next/server";
import { getTrack } from "@/lib/data";
import { handle } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const track = await getTrack(id);
  if (!track) return NextResponse.json({ error: "track not found" }, { status: 404 });
  return NextResponse.json({ track });
});
