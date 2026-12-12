-- Bucket hookfactory-private: one top-level folder per kind of file.
--   tracks/<user_id>/<track_id>/original.<ext>      app (browser upload), owner only
--   assets/<user_id>/<track_id>/<asset_id>.<ext>    app (browser upload), owner only
--   clips/<track_id>/<clip_id>.mp4                  worker (S3 keys), readable by whoever can read the track
--   previews/<track_id>/<wm_id>.mp3                 worker (AudioSeal), readable by whoever can read the track
--   demo/...                                        shared demo files, read-only
-- clips/ and previews/ keep the worker's existing keys (contracts/README.md). Writes there
-- come only from the worker's S3 keys / secret key, which bypass these policies.

DROP POLICY IF EXISTS "hf read own or demo" ON storage.objects;
DROP POLICY IF EXISTS "hf upload own" ON storage.objects;
DROP POLICY IF EXISTS "hf update own" ON storage.objects;
DROP POLICY IF EXISTS "hf delete own" ON storage.objects;

CREATE POLICY "hf read" ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'hookfactory-private' AND (
    ((storage.foldername(name))[1] IN ('tracks', 'assets') AND (storage.foldername(name))[2] = (SELECT auth.uid())::text)
    OR ((storage.foldername(name))[1] IN ('clips', 'previews') AND (SELECT public.can_read_track((storage.foldername(name))[2])))
    OR (storage.foldername(name))[1] = 'demo'
  )
);

CREATE POLICY "hf upload own" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'hookfactory-private'
  AND (storage.foldername(name))[1] IN ('tracks', 'assets')
  AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  AND (SELECT public.owns_track((storage.foldername(name))[3]))
);

CREATE POLICY "hf delete own" ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'hookfactory-private'
  AND (storage.foldername(name))[1] IN ('tracks', 'assets')
  AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
);

-- Demo rows follow the same layout.
UPDATE public.tracks SET storage_key = 'demo/trk_demo01/original.wav' WHERE id = 'trk_demo01';
UPDATE public.clips SET storage_key = 'clips/trk_demo01/' || id || '.mp4' WHERE track_id = 'trk_demo01' AND storage_key IS NOT NULL;

-- Make the folders visible in the dashboard (same placeholder the dashboard creates).
INSERT INTO storage.objects (bucket_id, name, metadata)
SELECT 'hookfactory-private', f || '/.emptyFolderPlaceholder', '{"size": 0, "mimetype": "application/octet-stream"}'::jsonb
FROM unnest(ARRAY['tracks', 'assets', 'clips', 'previews', 'demo']) AS f
ON CONFLICT DO NOTHING;
