-- Hook Factory - schema on Supabase (Postgres 17).
-- Same tables as contracts/db.sql, plus:
--   * tracks.owner_id -> auth.users (NULL = shared demo track, read-only for every signed-in user)
--   * concepts keyed by (track_id, id), because concept ids (con_<seg>_<n>) repeat across tracks
--   * updated_at triggers, FK indexes, RLS on every table

CREATE TYPE public.track_status AS ENUM ('UPLOADED', 'ANALYZING', 'ANALYZED', 'FAILED');
CREATE TYPE public.clip_status  AS ENUM ('DRAFT', 'RENDERING', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SCHEDULED');
CREATE TYPE public.clip_template AS ENUM ('karaoke', 'pov', 'beat_montage');

CREATE TABLE public.tracks (
  id            text PRIMARY KEY DEFAULT ('trk_' || substr(gen_random_uuid()::text, 1, 8)),
  owner_id      uuid REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  artist        text,
  storage_key   text NOT NULL,              -- private bucket, never public
  lyrics        text,                       -- optional, user provided
  status        public.track_status NOT NULL DEFAULT 'UPLOADED',
  analysis      jsonb,                      -- segments.schema.json
  released      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracks_owner_idx ON public.tracks(owner_id);

CREATE TABLE public.assets (                -- artist photos / clips
  id            text PRIMARY KEY DEFAULT ('ast_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id      text NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('image', 'video')),
  storage_key   text NOT NULL,
  license       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_track_idx ON public.assets(track_id);

CREATE TABLE public.concepts (
  id             text NOT NULL,              -- con_<seg>_<n>, unique per track
  track_id       text NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
  segment_id     text NOT NULL,
  template       public.clip_template NOT NULL,
  on_screen_text text NOT NULL,
  description    text NOT NULL,
  hashtags       text[] NOT NULL,
  creator_brief  text,
  PRIMARY KEY (track_id, id)
);

CREATE TABLE public.clips (
  id              text PRIMARY KEY DEFAULT ('clp_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id        text NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
  segment_id      text NOT NULL,
  concept_id      text NOT NULL,
  template        public.clip_template NOT NULL,
  status          public.clip_status NOT NULL DEFAULT 'DRAFT',
  storage_key     text,
  duration_s      numeric,
  subtitles       text NOT NULL DEFAULT 'phrase' CHECK (subtitles IN ('word', 'phrase')),
  ai_generated_background boolean NOT NULL DEFAULT false,
  cost_usd        numeric NOT NULL DEFAULT 0,
  render_ms       integer,
  buffer_post_id  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (track_id, concept_id) REFERENCES public.concepts(track_id, id)
);
CREATE INDEX clips_track_idx ON public.clips(track_id);
CREATE INDEX clips_concept_idx ON public.clips(track_id, concept_id);
CREATE INDEX clips_status_idx ON public.clips(status);

CREATE TABLE public.magic_links (           -- expiring approval access
  token_hash    text PRIMARY KEY,           -- sha256 hex, never the token
  recipient     text NOT NULL,              -- name/email of approver
  track_id      text NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,                -- first decision made with this link
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX magic_links_track_idx ON public.magic_links(track_id);
CREATE INDEX magic_links_created_by_idx ON public.magic_links(created_by);

CREATE TABLE public.approval_log (          -- append-only audit trail
  id            bigserial PRIMARY KEY,
  clip_id       text NOT NULL REFERENCES public.clips(id) ON DELETE CASCADE,
  actor         text NOT NULL,              -- who
  action        text NOT NULL CHECK (action IN ('APPROVE', 'REJECT', 'COMMENT', 'SCHEDULE', 'STATUS_CHANGE')),
  comment       text,
  from_status   public.clip_status,
  to_status     public.clip_status,
  ip            inet,
  created_at    timestamptz NOT NULL DEFAULT now()  -- when
);
CREATE INDEX approval_log_clip_idx ON public.approval_log(clip_id);

CREATE TABLE public.watermarks (            -- AudioSeal per-recipient previews
  id            text PRIMARY KEY DEFAULT ('wm_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id      text NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
  recipient     text NOT NULL,
  message_bits  text NOT NULL UNIQUE,       -- 16-bit AudioSeal payload
  storage_key   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX watermarks_track_idx ON public.watermarks(track_id);

-- updated_at
CREATE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER tracks_touch BEFORE UPDATE ON public.tracks FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE TRIGGER clips_touch  BEFORE UPDATE ON public.clips  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Access helpers (SECURITY DEFINER so policies on child tables don't recurse through tracks RLS)
CREATE FUNCTION public.can_read_track(p_track_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tracks t
    WHERE t.id = p_track_id AND (t.owner_id IS NULL OR t.owner_id = (SELECT auth.uid()))
  );
$$;

CREATE FUNCTION public.owns_track(p_track_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tracks t
    WHERE t.id = p_track_id AND t.owner_id = (SELECT auth.uid())
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_read_track(text), public.owns_track(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_track(text), public.owns_track(text) TO authenticated;

-- RLS: anon sees nothing (magic-link pages go through the RPCs in the next migration).
ALTER TABLE public.tracks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concepts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clips        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.magic_links  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watermarks   ENABLE ROW LEVEL SECURITY;

-- tracks
CREATE POLICY tracks_select ON public.tracks FOR SELECT TO authenticated
  USING (owner_id IS NULL OR owner_id = (SELECT auth.uid()));
CREATE POLICY tracks_insert ON public.tracks FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY tracks_update ON public.tracks FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid())) WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY tracks_delete ON public.tracks FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()));

-- assets / concepts: read if track readable, write if track owned
CREATE POLICY assets_select ON public.assets FOR SELECT TO authenticated USING ((SELECT public.can_read_track(track_id)));
CREATE POLICY assets_write  ON public.assets FOR ALL    TO authenticated
  USING ((SELECT public.owns_track(track_id))) WITH CHECK ((SELECT public.owns_track(track_id)));

CREATE POLICY concepts_select ON public.concepts FOR SELECT TO authenticated USING ((SELECT public.can_read_track(track_id)));
CREATE POLICY concepts_write  ON public.concepts FOR ALL    TO authenticated
  USING ((SELECT public.owns_track(track_id))) WITH CHECK ((SELECT public.owns_track(track_id)));

-- clips: owners may create drafts and delete; status changes go through decide_clip() (audited)
CREATE POLICY clips_select ON public.clips FOR SELECT TO authenticated USING ((SELECT public.can_read_track(track_id)));
CREATE POLICY clips_insert ON public.clips FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.owns_track(track_id)) AND status = 'DRAFT');
CREATE POLICY clips_delete ON public.clips FOR DELETE TO authenticated USING ((SELECT public.owns_track(track_id)));

-- magic_links / watermarks: owners read; creation via RPC (links) or worker (watermarks)
CREATE POLICY magic_links_select ON public.magic_links FOR SELECT TO authenticated USING ((SELECT public.can_read_track(track_id)));
CREATE POLICY watermarks_select  ON public.watermarks  FOR SELECT TO authenticated USING ((SELECT public.can_read_track(track_id)));

-- approval_log: read-only for clients, append-only for everyone
CREATE POLICY approval_log_select ON public.approval_log FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.clips c WHERE c.id = clip_id AND (SELECT public.can_read_track(c.track_id))));
REVOKE UPDATE, DELETE, TRUNCATE ON public.approval_log FROM anon, authenticated, service_role;
