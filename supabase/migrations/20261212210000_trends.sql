-- TikTok trends for a track (worker POST /trends, ~0.40 $ per refresh): kept on the track so the
-- page does not ask the worker again on every visit. A trend match rendered from the app becomes a
-- concept (concepts.trend = trend name), so start_render / clips keep working unchanged.
ALTER TABLE public.tracks
  ADD COLUMN trends    jsonb,
  ADD COLUMN trends_at timestamptz;
ALTER TABLE public.concepts
  ADD COLUMN trend text;
