// Mirrors /contracts/db.sql and /contracts/schemas/*.schema.json.
// Change the contract first (and tell the team), then these types.

export type TrackStatus = "UPLOADED" | "ANALYZING" | "ANALYZED" | "FAILED";
export type ClipStatus =
  | "DRAFT"
  | "RENDERING"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "SCHEDULED";
export type ApprovalAction = "APPROVE" | "REJECT" | "COMMENT" | "SCHEDULE" | "STATUS_CHANGE";

export interface Track {
  id: string;
  title: string;
  artist: string | null;
  status: TrackStatus;
  created_at: string;
  updated_at: string;
}

export interface Clip {
  id: string;
  track_id: string;
  segment_id: string;
  concept_id: string;
  template: "karaoke" | "pov" | "beat_montage";
  status: ClipStatus;
  storage_key: string | null;
  duration_s: number | null;
  width: number;
  height: number;
  subtitles: "word" | "phrase";
  ai_generated_background: boolean;
  cost_usd: number;
  render_ms: number | null;
  buffer_post_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApprovalLogEntry {
  id: number;
  clip_id: string;
  action: ApprovalAction;
  actor: string;
  from_status: ClipStatus | null;
  to_status: ClipStatus | null;
  comment: string | null;
  created_at: string;
}
