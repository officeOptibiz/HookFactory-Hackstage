-- Promptul video regizat, generat de worker (/campaign-prompt) din brief-ul liber al artistului. Editabil.
ALTER TABLE public.campaigns
  ADD COLUMN video_prompt      text CHECK (video_prompt IS NULL OR length(video_prompt) <= 12000),
  ADD COLUMN video_prompt_meta jsonb,          -- {title, duration_s, shots, summary_ro, edited}
  ADD COLUMN video_prompt_at   timestamptz;
