-- Setările video ale campaniei (ca în Higgsfield: implicit 9:16, 20 s, 720p).
-- Workerul le adaptează la modelul activ (Kling O3: max 15 s, fără 21:9/auto; vezi worker/kling.py).
ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_aspect_ratio_check;
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_aspect_ratio_check CHECK (aspect_ratio IN ('auto', '21:9', '16:9', '1:1', '9:16', '4:5'));
ALTER TABLE public.campaigns
  ADD COLUMN duration_s integer NOT NULL DEFAULT 20 CHECK (duration_s BETWEEN 3 AND 30),
  ADD COLUMN resolution text NOT NULL DEFAULT '720p' CHECK (resolution IN ('720p', '1080p', '4k'));
