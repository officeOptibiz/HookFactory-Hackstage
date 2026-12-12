import { NextResponse } from "next/server";
import { listTracks } from "@/lib/data";
import { handle } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => NextResponse.json({ tracks: await listTracks() }));
