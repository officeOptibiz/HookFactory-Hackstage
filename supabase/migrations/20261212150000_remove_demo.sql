-- Remove the shared demo track (owner_id NULL) seeded by 20261212120300_seed_demo.sql.
-- The app now shows only real, user-owned data.
DELETE FROM public.clips WHERE track_id IN (SELECT id FROM public.tracks WHERE owner_id IS NULL);
DELETE FROM public.tracks WHERE owner_id IS NULL;
