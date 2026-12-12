/**
 * The only place pages and API routes get data from.
 *
 * mock mode (no Supabase env): demo content (./demo, ./mock).
 * live mode: Supabase Postgres with the signed-in user's RLS (./live).
 * Pages and route handlers don't care which.
 */
import * as demo from "./demo";
import { dataMode } from "./env";
import * as live from "./live";
import { mockClips, mockTracks } from "./mock";
import type { Clip, Track } from "./types";

const isLive = dataMode === "live";

export class NotImplemented extends Error {
  constructor(what: string) {
    super(`${what}: live data source not implemented yet`);
  }
}

/* ---------- API (contract shapes) ---------- */

export async function listTracks(): Promise<Track[]> {
  return isLive ? live.listTracks() : mockTracks;
}

export async function getTrack(id: string): Promise<Track | null> {
  if (isLive) return live.getTrack(id);
  return mockTracks.find((t) => t.id === id) ?? null;
}

export async function listClips(trackId: string): Promise<Clip[]> {
  if (isLive) return live.listClips(trackId);
  return mockClips.filter((c) => c.track_id === trackId);
}

/* ---------- Screen view-models ---------- */

export async function getTrackRows() {
  return isLive ? live.getTrackRows() : demo.trackRows;
}

/** Workspace for one track. */
export async function getWorkspace(trackId: string) {
  if (isLive) return live.getWorkspace(trackId);
  const row = demo.trackRows.find((t) => t.id === trackId);
  if (!row) return null;
  return { ...demo.workspace, trackId, title: row.title, status: "ANALYZED" as const, owned: false, assetCount: 0 };
}

export async function getClipBoard(trackId: string) {
  if (isLive) return live.getClipBoard(trackId);
  const row = demo.trackRows.find((t) => t.id === trackId);
  if (!row) return null;
  return { trackId, title: row.title, columns: demo.clipBoard, stats: demo.clipStats };
}

export async function getReviewQueue() {
  if (isLive) return live.getReviewQueue();
  return { track: demo.workspace.title, trackId: demo.workspace.trackId as string | null, items: demo.reviewQueue };
}

// Buffer and leak detection come from n8n / the worker; demo until those land.
export async function getBufferWeek() {
  return { ...demo.bufferWeek, variations: demo.variations };
}

export async function getLeaks(trackId: string) {
  const ws = isLive ? await live.getTrack(trackId) : demo.trackRows.find((t) => t.id === trackId);
  if (!ws) return null;
  return { trackId, title: ws.title, result: demo.leakResult, rows: demo.leakRows };
}

export async function getJournal() {
  return isLive ? live.getJournal() : { rows: demo.journalRows, stats: demo.journalStats };
}

export async function getSettings() {
  return {
    providers: demo.providers,
    integrations: demo.integrations,
    team: demo.team,
    costs: demo.costLimits,
  };
}

/** Magic-link review: token -> live link (hash lookup, expiry, revocation checked in Postgres). */
export async function getMobileReview(token: string): Promise<demo.MobileReview | null> {
  if (!token) return null;
  return isLive ? live.getMobileReview(token) : demo.mobileReview;
}
