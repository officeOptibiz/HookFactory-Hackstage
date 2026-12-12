/** Shapes of the worker's POST /trends answer (worker/README.md), as kept in tracks.trends. */
export type Trend = {
  type: "hashtag" | "sound" | "format"; name: string; author?: string | null; rank?: number | null;
  trend?: string | null; videos?: number | null; views?: number | null; url?: string | null; generic?: boolean;
};
export type TrendConcept = {
  id: string; segment_id: string; template: "karaoke" | "pov" | "beat_montage";
  on_screen_text: string; description: string; hashtags: string[]; trend?: string;
};
export type TrendMatch = {
  trend: string; tip: string; segment_id: string; scor: number; de_ce: string; idee: string;
  text_pe_ecran?: string; template: string; hashtags?: string[]; url?: string | null; rank?: number | null;
  concept: TrendConcept;
};
export type TrendsData = {
  source: string; region: string; period: number; fetched_at: string | null; note: string | null;
  trends: Trend[]; matches: TrendMatch[];
};

/** Stable concept id per trend + hook, so rendering the same match twice reuses one concept. */
export function trendConceptId(m: TrendMatch) {
  const slug = `${m.trend}-${m.segment_id}-${m.concept.template}`.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return `con_tr_${slug}`.slice(0, 60);
}
