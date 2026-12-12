import type { Clip, Track } from "./types";

// Demo data, consistent with /contracts/fixtures (trk_demo01 / clp_demo01).
export const mockTracks: Track[] = [
  {
    id: "trk_demo01",
    title: "Midnight Signal",
    artist: "Demo Artist",
    status: "ANALYZED",
    created_at: "2026-12-12T15:00:00Z",
    updated_at: "2026-12-12T15:05:00Z",
  },
];

export const mockClips: Clip[] = [
  {
    id: "clp_demo01",
    track_id: "trk_demo01",
    segment_id: "seg_1",
    concept_id: "con_1_1",
    template: "karaoke",
    status: "PENDING_APPROVAL",
    storage_key: "clips/trk_demo01/clp_demo01.mp4",
    duration_s: 15.7,
    width: 1080,
    height: 1920,
    subtitles: "phrase",
    ai_generated_background: false,
    cost_usd: 0.004,
    render_ms: 8200,
    buffer_post_id: null,
    created_at: "2026-12-12T15:30:00Z",
    updated_at: "2026-12-12T15:30:09Z",
  },
];
