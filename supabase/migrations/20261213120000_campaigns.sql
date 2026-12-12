-- Campanii: total separat de piese/clipuri.
--   artists          artiști salvați de user (el însuși sau alții), cu poze profesionale
--   artist_photos    pozele unui artist (bucket hookfactory-campaigns)
--   campaigns        campania: artist + poze alese, produs, logo brand (opțional), prompt
--   campaign_assets  fișierele campaniei: poze produs, logo
--
-- Bucket privat hookfactory-campaigns, primul folder = user id:
--   <user_id>/artists/<artist_id>/<file>
--   <user_id>/campaigns/<campaign_id>/product/<file>
--   <user_id>/campaigns/<campaign_id>/logo/<file>
--   <user_id>/campaigns/<campaign_id>/output/<file>      (generator, mai târziu)

CREATE TYPE public.campaign_status AS ENUM ('DRAFT', 'QUEUED', 'GENERATING', 'READY', 'FAILED');

CREATE TABLE public.artists (
  id          text PRIMARY KEY DEFAULT ('art_' || substr(gen_random_uuid()::text, 1, 8)),
  owner_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  is_self     boolean NOT NULL DEFAULT false,      -- "eu" (artistul care folosește contul)
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX artists_owner_idx ON public.artists(owner_id);

CREATE TABLE public.artist_photos (
  id          text PRIMARY KEY DEFAULT ('aph_' || substr(gen_random_uuid()::text, 1, 8)),
  artist_id   text NOT NULL REFERENCES public.artists(id) ON DELETE CASCADE,
  owner_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  storage_key text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX artist_photos_artist_idx ON public.artist_photos(artist_id);
CREATE INDEX artist_photos_owner_idx ON public.artist_photos(owner_id);

CREATE TABLE public.campaigns (
  id                  text PRIMARY KEY DEFAULT ('cmp_' || substr(gen_random_uuid()::text, 1, 8)),
  owner_id            uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  artist_id           text REFERENCES public.artists(id) ON DELETE SET NULL,
  artist_photo_ids    text[] NOT NULL DEFAULT '{}',   -- pozele alese pentru campania asta
  product_name        text NOT NULL CHECK (length(product_name) BETWEEN 1 AND 160),
  product_description text,
  brand_name          text,
  prompt              text NOT NULL CHECK (length(prompt) BETWEEN 1 AND 4000),
  aspect_ratio        text NOT NULL DEFAULT '9:16' CHECK (aspect_ratio IN ('9:16', '1:1', '4:5', '16:9')),
  status              public.campaign_status NOT NULL DEFAULT 'DRAFT',
  result              jsonb,                           -- output generator (mai târziu)
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaigns_owner_idx ON public.campaigns(owner_id);
CREATE INDEX campaigns_artist_idx ON public.campaigns(artist_id);

CREATE TABLE public.campaign_assets (
  id          text PRIMARY KEY DEFAULT ('cas_' || substr(gen_random_uuid()::text, 1, 8)),
  campaign_id text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  owner_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  kind        text NOT NULL CHECK (kind IN ('product', 'logo', 'output')),
  storage_key text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaign_assets_campaign_idx ON public.campaign_assets(campaign_id);
CREATE INDEX campaign_assets_owner_idx ON public.campaign_assets(owner_id);

CREATE TRIGGER artists_touch   BEFORE UPDATE ON public.artists   FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE TRIGGER campaigns_touch BEFORE UPDATE ON public.campaigns FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- RLS: fiecare user vede/scrie doar rândurile lui.
ALTER TABLE public.artists         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artist_photos   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_assets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "artists own" ON public.artists FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid())) WITH CHECK (owner_id = (SELECT auth.uid()));

CREATE POLICY "artist_photos own" ON public.artist_photos FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.artists a WHERE a.id = artist_id AND a.owner_id = (SELECT auth.uid()))
  );

CREATE POLICY "campaigns own" ON public.campaigns FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND (artist_id IS NULL OR EXISTS (SELECT 1 FROM public.artists a WHERE a.id = artist_id AND a.owner_id = (SELECT auth.uid())))
  );

CREATE POLICY "campaign_assets own" ON public.campaign_assets FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.campaigns c WHERE c.id = campaign_id AND c.owner_id = (SELECT auth.uid()))
  );

-- Storage: bucket privat, doar imagini, 20 MB / fișier.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('hookfactory-campaigns', 'hookfactory-campaigns', false, 20971520,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/avif'])
ON CONFLICT (id) DO UPDATE SET public = false,
  file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "cmp read own" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'hookfactory-campaigns' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "cmp upload own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'hookfactory-campaigns'
              AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
              AND (storage.foldername(name))[2] IN ('artists', 'campaigns'));

CREATE POLICY "cmp delete own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'hookfactory-campaigns' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
