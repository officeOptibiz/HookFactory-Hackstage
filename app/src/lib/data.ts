/**
 * The only place pages and API routes get data from: Supabase Postgres with the
 * signed-in user's RLS (./live).
 */
import * as live from "./live";
import type { Clip, Track } from "./types";
import type { MobileReview } from "./view";

/* ---------- API (contract shapes) ---------- */

export const listTracks = (): Promise<Track[]> => live.listTracks();
export const getTrack = (id: string) => live.getTrack(id);
export const listClips = (trackId: string): Promise<Clip[]> => live.listClips(trackId);

/* ---------- Screen view-models ---------- */

export const getTrackRows = () => live.getTrackRows();
export const getWorkspace = (trackId: string) => live.getWorkspace(trackId);
export const getTrackClips = (trackId: string) => live.getTrackClips(trackId);
export const getClipGallery = () => live.getClipGallery();
export const getReviewQueue = () => live.getReviewQueue();
export const getJournal = () => live.getJournal();
export const getPublishClips = () => live.getPublishClips();

/** Magic-link review: token -> live link (hash lookup, expiry, revocation checked in Postgres). */
export async function getMobileReview(token: string): Promise<MobileReview | null> {
  if (!token) return null;
  return live.getMobileReview(token);
}
