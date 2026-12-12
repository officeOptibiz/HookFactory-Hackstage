-- Private bucket. Layout (first folder = owner's user id):
--   <owner_id>/<track_id>/original.<ext>
--   <owner_id>/<track_id>/assets/<asset_id>.<ext>
--   <owner_id>/<track_id>/clips/<clip_id>.mp4          (worker, service role)
--   <owner_id>/<track_id>/previews/<wm_id>.mp3         (worker, service role)
--   demo/trk_demo01/...                                 (shared demo, read-only)
-- Never public: files leave only through signed URLs that expire.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hookfactory-private', 'hookfactory-private', false,
  52428800, -- 50 MB, the Free plan's per-file cap
  ARRAY['audio/*', 'image/*', 'video/*', 'text/plain', 'application/json']
)
ON CONFLICT (id) DO UPDATE SET public = false,
  file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "hf read own or demo" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'hookfactory-private'
         AND (storage.foldername(name))[1] IN ((SELECT auth.uid())::text, 'demo'));

CREATE POLICY "hf upload own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'hookfactory-private'
              AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "hf update own" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'hookfactory-private' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id = 'hookfactory-private' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "hf delete own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'hookfactory-private' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
