-- Hook Factory - Postgres schema (contract). Announce before changing.
-- Runs on Supabase. Applied version (with RLS, RPCs, bucket, demo seed): /supabase/migrations.
-- 2026-12-12: + tracks.owner_id/released, concepts keyed by (track_id, id), magic_links.created_by/revoked_at.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE track_status AS ENUM ('UPLOADED', 'ANALYZING', 'ANALYZED', 'FAILED');
CREATE TYPE clip_status  AS ENUM ('DRAFT', 'RENDERING', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SCHEDULED');
CREATE TYPE clip_template AS ENUM ('karaoke', 'pov', 'beat_montage');

CREATE TABLE tracks (
  id            text PRIMARY KEY DEFAULT ('trk_' || substr(gen_random_uuid()::text, 1, 8)),
  owner_id      uuid REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(), -- NULL = shared demo
  title         text NOT NULL,
  artist        text,
  storage_key   text NOT NULL,              -- private bucket, never public
  lyrics        text,                       -- optional, user provided
  status        track_status NOT NULL DEFAULT 'UPLOADED',
  analysis      jsonb,                      -- segments.schema.json
  released      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assets (                       -- artist photos / clips
  id            text PRIMARY KEY DEFAULT ('ast_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id      text NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('image', 'video')),
  storage_key   text NOT NULL,
  license       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE concepts (
  id             text NOT NULL,              -- con_<seg>_<n>, unique per track
  track_id       text NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  segment_id     text NOT NULL,
  template       clip_template NOT NULL,
  on_screen_text text NOT NULL,
  description    text NOT NULL,
  hashtags       text[] NOT NULL,
  creator_brief  text,
  PRIMARY KEY (track_id, id)
);

CREATE TABLE clips (
  id              text PRIMARY KEY DEFAULT ('clp_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id        text NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  segment_id      text NOT NULL,
  concept_id      text NOT NULL,
  template        clip_template NOT NULL,
  status          clip_status NOT NULL DEFAULT 'DRAFT',
  storage_key     text,
  duration_s      numeric,
  subtitles       text NOT NULL DEFAULT 'phrase',
  ai_generated_background boolean NOT NULL DEFAULT false,
  cost_usd        numeric NOT NULL DEFAULT 0,
  render_ms       integer,
  buffer_post_id  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (track_id, concept_id) REFERENCES concepts(track_id, id)
);

CREATE TABLE magic_links (                  -- expiring approval access
  token_hash    text PRIMARY KEY,           -- sha256 hex of the token, never the token
  recipient     text NOT NULL,              -- name/email of approver
  track_id      text NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE approval_log (                 -- append-only audit trail
  id            bigserial PRIMARY KEY,
  clip_id       text NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  actor         text NOT NULL,              -- who
  action        text NOT NULL CHECK (action IN ('APPROVE', 'REJECT', 'COMMENT', 'SCHEDULE', 'STATUS_CHANGE')),
  comment       text,
  from_status   clip_status,
  to_status     clip_status,
  ip            inet,
  created_at    timestamptz NOT NULL DEFAULT now()  -- when
);

CREATE TABLE watermarks (                   -- AudioSeal per-recipient previews
  id            text PRIMARY KEY DEFAULT ('wm_' || substr(gen_random_uuid()::text, 1, 8)),
  track_id      text NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  recipient     text NOT NULL,
  message_bits  text NOT NULL UNIQUE,       -- 16-bit AudioSeal payload, e.g. '1010...'
  storage_key   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
