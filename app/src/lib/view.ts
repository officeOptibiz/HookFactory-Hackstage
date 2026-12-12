/**
 * View-model shapes the screens render. live.ts builds them from Supabase.
 */
import type { ClipStatus } from "./types";

export const C = { violet: "#2B2350", brown: "#3A2218", green: "#1E2A12", navy: "#1A2230" };

export type TrackRow = {
  id: string; title: string; meta: string; cover: string; released: boolean;
  pipeline: { text: string; color: string }; clips: string; approved: string; activity: string;
};
export type Hook = {
  segmentId?: string; label: string; range: string; score: string; lyric: string; bars: [number, number]; why: string;
  /** effective cut (hand edit if any) and the analysis' original one */
  startS?: number; endS?: number; origStartS?: number; origEndS?: number; edited?: boolean;
};
export type Concept = { id?: string; segmentId?: string; kind: string; title: string; desc: string; tags: string; overlay: string; tint: string; trend?: string | null };
export type Workspace = {
  trackId: string; title: string; crumb: string; duration: string; bpm: number; linkExpires: string;
  steps: { name: string; meta: string; done: boolean }[];
  hooks: Hook[]; concepts: Concept[]; signals: { v: string; k: string }[]; axis: string[];
};

/** One clip of a track, as the grid / gallery shows it. */
export type ClipTile = {
  id: string; status: ClipStatus; kind: string; title: string; overlay: string; bg: string;
  duration: string; created: string; video?: string; error?: string;
  /** AI shots in the image: label "AI" + estimated cost; "se generează cadrele AI…" while generating */
  ai?: boolean; aiMode?: "mix" | "only" | null; cost?: string; aiPhase?: "shots" | "render" | null;
};

export type ReviewState = "pending" | "approved" | "rejected";
export type ReviewItem = {
  clipId: string; trackId: string; track: string; title: string; hook: string; range: string; kind: string; thumb: string; wm: string;
  overlay: string; desc: string; tags: string; duration: string; state: ReviewState; video?: string;
  /** set when this clip was re-rendered from a comment ("Refă cu comentariul") */
  revisionOf?: string | null; feedback?: string | null; revisionNote?: string | null;
  ai?: boolean; cost?: string;
  /** human label of clips.style, e.g. "fără versuri · text mare" */
  look?: string;
};
export type JournalKind = "approval" | "link" | "security" | "system";
export type JournalRow = { time: string; who: string; role: string; action: string; tone: string; kind: JournalKind; target: string; link: string; device: string };

export type MobileReview = {
  clipId: string; position: string; track: string; title: string; expires: string; wm: string; duration: string;
  tags: string[]; signedAs: string; overlay?: string; state?: ReviewState; pendingLeft?: number; video?: string;
};
