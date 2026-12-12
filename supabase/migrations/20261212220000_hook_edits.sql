-- Hook adjusted by hand on the waveform: { "<segment_id>": { "start_s": 24.1, "end_s": 41.6 } }.
-- The analysis stays as the worker wrote it; renders, revisions and trend matching use the edit.
ALTER TABLE public.tracks ADD COLUMN hook_edits jsonb;
