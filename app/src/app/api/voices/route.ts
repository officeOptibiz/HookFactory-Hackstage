import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { callWorker } from "@/lib/campaign-worker";
import { handle } from "@/lib/http";

export const dynamic = "force-dynamic";

export type Voice = { voice_id: string; name: string | null; category: string | null; labels: Record<string, string>; preview_url: string | null };

/** GET -> vocile din contul ElevenLabs (cheia stă pe worker). */
export const GET = handle(async () => {
  await requireUser();
  return NextResponse.json(await callWorker<{ voices: Voice[]; model: string }>("/voices", undefined, 30_000));
});
