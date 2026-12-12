import { NextResponse } from "next/server";
import { listClips } from "@/lib/data";
import { handle } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return NextResponse.json({ clips: await listClips(id) });
});
