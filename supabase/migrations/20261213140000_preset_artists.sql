-- Artiști presetați (demo): Alina Eremia, Inna. Vizibili pentru orice user logat, read-only.
-- Pozele lor se pun DOAR din dashboard-ul Supabase, în bucketul hookfactory-campaigns:
--   presets/alina-eremia/<fișier>.jpg|png|webp|avif
--   presets/inna/<fișier>.jpg|png|webp|avif
-- sync_preset_artist_photos() (chemat la fiecare deschidere a listei) ține artist_photos la zi cu folderul.
-- Userii nu pot urca în presets/ (politica de upload cere primul folder = user id) și nu pot adăuga
-- rânduri în artist_photos pentru ei (WITH CHECK cere artist propriu).

ALTER TABLE public.artists ALTER COLUMN owner_id DROP NOT NULL;           -- NULL = artist presetat
ALTER TABLE public.artists ADD COLUMN slug text UNIQUE CHECK (slug IS NULL OR slug ~ '^[a-z0-9-]+$');
ALTER TABLE public.artist_photos ALTER COLUMN owner_id DROP NOT NULL;     -- NULL = poză de artist presetat

INSERT INTO public.artists (id, owner_id, name, slug)
VALUES ('art_alina', NULL, 'Alina Eremia', 'alina-eremia'),
       ('art_inna',  NULL, 'Inna',         'inna')
ON CONFLICT (id) DO NOTHING;

-- Citire: presetații pentru oricine e logat.
CREATE POLICY "artists preset read" ON public.artists FOR SELECT TO authenticated
  USING (owner_id IS NULL);
CREATE POLICY "artist_photos preset read" ON public.artist_photos FOR SELECT TO authenticated
  USING (owner_id IS NULL AND EXISTS (SELECT 1 FROM public.artists a WHERE a.id = artist_id AND a.owner_id IS NULL));

-- O campanie poate folosi un artist propriu sau unul presetat.
DROP POLICY "campaigns own" ON public.campaigns;
CREATE POLICY "campaigns own" ON public.campaigns FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND (artist_id IS NULL OR EXISTS (
      SELECT 1 FROM public.artists a WHERE a.id = artist_id AND (a.owner_id = (SELECT auth.uid()) OR a.owner_id IS NULL)))
  );

-- Storage: oricine logat poate citi presets/ (pentru URL-uri semnate). Scrierea rămâne doar din dashboard.
CREATE POLICY "cmp read presets" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'hookfactory-campaigns' AND (storage.foldername(name))[1] = 'presets');

-- Folderele, vizibile în dashboard.
INSERT INTO storage.objects (bucket_id, name, metadata)
SELECT 'hookfactory-campaigns', f || '/.emptyFolderPlaceholder', '{"size": 0, "mimetype": "application/octet-stream"}'::jsonb
FROM unnest(ARRAY['presets/alina-eremia', 'presets/inna']) AS f
ON CONFLICT DO NOTHING;

-- Folder -> artist_photos (adaugă ce e nou, scoate ce a fost șters din bucket).
CREATE FUNCTION public.sync_preset_artist_photos() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.artist_photos (artist_id, owner_id, storage_key)
  SELECT a.id, NULL, o.name
  FROM storage.objects o
  JOIN public.artists a ON a.owner_id IS NULL AND a.slug IS NOT NULL AND o.name LIKE 'presets/' || a.slug || '/%'
  WHERE o.bucket_id = 'hookfactory-campaigns' AND lower(o.name) ~ '\.(jpe?g|png|webp|avif)$'
  ON CONFLICT (storage_key) DO NOTHING;

  DELETE FROM public.artist_photos p
  USING public.artists a
  WHERE p.artist_id = a.id AND a.owner_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'hookfactory-campaigns' AND o.name = p.storage_key);
$$;
REVOKE ALL ON FUNCTION public.sync_preset_artist_photos() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_preset_artist_photos() TO authenticated;
