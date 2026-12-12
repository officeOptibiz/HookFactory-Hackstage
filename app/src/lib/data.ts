/**
 * The only place pages and API routes get data from.
 *
 * Today everything comes from demo content (./demo, ./mock). Backend work goes
 * HERE: when dataMode === "live", read Postgres (contracts/db.sql) and the
 * worker, and return the same shapes. Pages and route handlers don't change.
 */
import * as demo from "./demo";
import { dataMode } from "./env";
import { mockClips, mockTracks } from "./mock";
import type { Clip, Track } from "./types";

export class NotImplemented extends Error {
  constructor(what: string) {
    super(`${what}: live data source not implemented yet`);
  }
}

/* ---------- API (contract shapes) ---------- */

export async function listTracks(): Promise<Track[]> {
  if (dataMode === "live") throw new NotImplemented("listTracks");
  return mockTracks;
}

export async function getTrack(id: string): Promise<Track | null> {
  if (dataMode === "live") throw new NotImplemented("getTrack");
  return mockTracks.find((t) => t.id === id) ?? null;
}

export async function listClips(trackId: string): Promise<Clip[]> {
  if (dataMode === "live") throw new NotImplemented("listClips");
  return mockClips.filter((c) => c.track_id === trackId);
}

/* ---------- Screen view-models (demo until the backend lands) ---------- */
// TODO(backend): replace each body with a real query; keep the return type.

export async function getTrackRows() {
  return demo.trackRows;
}

/** Workspace for one track. Unknown ids fall back to the demo track (demo mode). */
export async function getWorkspace(trackId: string) {
  const row = demo.trackRows.find((t) => t.id === trackId);
  if (!row) return null;
  return { ...demo.workspace, trackId, title: row.title };
}

export async function getClipBoard(trackId: string) {
  const row = demo.trackRows.find((t) => t.id === trackId);
  if (!row) return null;
  return { trackId, title: row.title, columns: demo.clipBoard, stats: demo.clipStats };
}

export async function getReviewQueue() {
  return { track: demo.workspace.title, items: demo.reviewQueue };
}

export async function getBufferWeek() {
  return { ...demo.bufferWeek, variations: demo.variations };
}

export async function getLeaks(trackId: string) {
  const row = demo.trackRows.find((t) => t.id === trackId);
  if (!row) return null;
  return { trackId, title: row.title, result: demo.leakResult, rows: demo.leakRows };
}

export async function getJournal() {
  return { rows: demo.journalRows, stats: demo.journalStats };
}

export async function getSettings() {
  return {
    providers: demo.providers,
    integrations: demo.integrations,
    team: demo.team,
    costs: demo.costLimits,
  };
}

/** Magic-link review. Backend TODO: hash token -> magic_links, check expires_at/used_at. */
export async function getMobileReview(token: string) {
  if (!token) return null;
  return demo.mobileReview;
}
