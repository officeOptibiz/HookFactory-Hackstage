-- Campanii: aprobări și Buffer, la fel ca la piese.
-- Unitatea aprobată = un video generat (campaign_assets kind='output'):
--   PENDING_APPROVAL -> APPROVED | REJECTED (UNDO înapoi) -> SCHEDULED (trimis în Buffer)
-- Fiecare tranziție e auditată în campaign_approval_log, prin funcții (ca _apply_decision la clipuri).
-- Link magic pentru jurat: campaign_magic_links (sha256 din token), per campanie.

ALTER TABLE public.campaign_assets
  ADD COLUMN status         public.clip_status,
  ADD COLUMN buffer_post_id text,
  ADD COLUMN updated_at     timestamptz NOT NULL DEFAULT now();
UPDATE public.campaign_assets SET status = 'PENDING_APPROVAL' WHERE kind = 'output' AND status IS NULL;
CREATE TRIGGER campaign_assets_touch BEFORE UPDATE ON public.campaign_assets FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE INDEX campaign_assets_status_idx ON public.campaign_assets(status) WHERE kind = 'output';

CREATE TABLE public.campaign_approval_log (
  id           bigserial PRIMARY KEY,
  asset_id     text NOT NULL REFERENCES public.campaign_assets(id) ON DELETE CASCADE,
  campaign_id  text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  actor        text NOT NULL,
  action       text NOT NULL CHECK (action IN ('APPROVE', 'REJECT', 'COMMENT', 'SCHEDULE', 'STATUS_CHANGE')),
  comment      text,
  from_status  public.clip_status,
  to_status    public.clip_status,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaign_approval_log_asset_idx ON public.campaign_approval_log(asset_id);
CREATE INDEX campaign_approval_log_campaign_idx ON public.campaign_approval_log(campaign_id);

CREATE TABLE public.campaign_magic_links (
  token_hash   text PRIMARY KEY,
  recipient    text NOT NULL,
  campaign_id  text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaign_magic_links_campaign_idx ON public.campaign_magic_links(campaign_id);
CREATE INDEX campaign_magic_links_created_by_idx ON public.campaign_magic_links(created_by);

ALTER TABLE public.campaign_approval_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_magic_links  ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.owns_campaign(p_campaign_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.campaigns c WHERE c.id = p_campaign_id AND c.owner_id = (SELECT auth.uid()));
$$;
REVOKE EXECUTE ON FUNCTION public.owns_campaign(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owns_campaign(text) TO authenticated;

-- Doar citire pentru proprietar; scrierea numai prin funcțiile de mai jos.
CREATE POLICY "campaign log read own" ON public.campaign_approval_log FOR SELECT TO authenticated
  USING ((SELECT public.owns_campaign(campaign_id)));
CREATE POLICY "campaign links read own" ON public.campaign_magic_links FOR SELECT TO authenticated
  USING ((SELECT public.owns_campaign(campaign_id)));

-- Intern: o tranziție auditată.
CREATE FUNCTION public._apply_campaign_decision(
  p_asset_id text, p_action text, p_actor text, p_comment text, p_ip inet
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_from public.clip_status;
  v_to   public.clip_status;
  v_cmp  text;
  v_log  text;
  v_row  public.campaign_approval_log;
BEGIN
  SELECT status, campaign_id INTO v_from, v_cmp FROM public.campaign_assets
  WHERE id = p_asset_id AND kind = 'output' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'video not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_action = 'APPROVE' AND v_from = 'PENDING_APPROVAL' THEN
    v_to := 'APPROVED'; v_log := 'APPROVE';
  ELSIF p_action = 'REJECT' AND v_from = 'PENDING_APPROVAL' THEN
    v_to := 'REJECTED'; v_log := 'REJECT';
  ELSIF p_action = 'UNDO' AND v_from IN ('APPROVED', 'REJECTED') THEN
    v_to := 'PENDING_APPROVAL'; v_log := 'STATUS_CHANGE';
  ELSIF p_action = 'COMMENT' THEN
    v_to := NULL; v_log := 'COMMENT';
  ELSE
    RAISE EXCEPTION 'transition % from % not allowed', p_action, v_from USING ERRCODE = '22023';
  END IF;

  IF v_to IS NOT NULL THEN
    UPDATE public.campaign_assets SET status = v_to WHERE id = p_asset_id;
  END IF;

  INSERT INTO public.campaign_approval_log (asset_id, campaign_id, actor, action, comment, from_status, to_status, ip)
  VALUES (p_asset_id, v_cmp, p_actor, v_log, NULLIF(left(p_comment, 1000), ''), v_from, coalesce(v_to, v_from), p_ip)
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END $$;
REVOKE EXECUTE ON FUNCTION public._apply_campaign_decision(text, text, text, text, inet) FROM PUBLIC, anon, authenticated;

-- Video nou generat -> intră la aprobare (auditat). Proprietarul campaniei.
CREATE FUNCTION public.submit_campaign_video(p_campaign_id text, p_storage_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text;
BEGIN
  IF NOT public.owns_campaign(p_campaign_id) THEN
    RAISE EXCEPTION 'campaign not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_storage_key NOT LIKE (SELECT auth.uid())::text || '/campaigns/' || p_campaign_id || '/output/%' THEN
    RAISE EXCEPTION 'bad storage key' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_id FROM public.campaign_assets WHERE storage_key = p_storage_key;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('asset_id', v_id, 'created', false);
  END IF;
  INSERT INTO public.campaign_assets (campaign_id, owner_id, kind, storage_key, status)
  VALUES (p_campaign_id, (SELECT auth.uid()), 'output', p_storage_key, 'PENDING_APPROVAL')
  RETURNING id INTO v_id;
  INSERT INTO public.campaign_approval_log (asset_id, campaign_id, actor, action, comment, from_status, to_status)
  VALUES (v_id, p_campaign_id, 'worker', 'STATUS_CHANGE', 'video Kling generat', 'RENDERING', 'PENDING_APPROVAL');
  RETURN jsonb_build_object('asset_id', v_id, 'created', true);
END $$;
REVOKE EXECUTE ON FUNCTION public.submit_campaign_video(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_campaign_video(text, text) TO authenticated;

-- Intern: token -> link activ.
CREATE FUNCTION public._campaign_magic_link(p_token text) RETURNS public.campaign_magic_links
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ml.* FROM public.campaign_magic_links ml
  WHERE ml.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    AND ml.expires_at > now() AND ml.revoked_at IS NULL;
$$;
REVOKE EXECUTE ON FUNCTION public._campaign_magic_link(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_campaign_magic_link(p_campaign_id text, p_recipient text, p_ttl_minutes int DEFAULT 60)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_token   text := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires timestamptz := now() + make_interval(mins => least(greatest(coalesce(p_ttl_minutes, 60), 5), 60 * 24 * 7));
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.owns_campaign(p_campaign_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_recipient), '') = '' THEN
    RAISE EXCEPTION 'recipient required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.campaign_magic_links (token_hash, recipient, campaign_id, created_by, expires_at)
  VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(trim(p_recipient), 200), p_campaign_id, (SELECT auth.uid()), v_expires);
  RETURN jsonb_build_object('token', v_token, 'expires_at', v_expires);
END $$;
REVOKE EXECUTE ON FUNCTION public.create_campaign_magic_link(text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_campaign_magic_link(text, text, int) TO authenticated;

-- Pagina juratului: ce are voie să vadă.
CREATE FUNCTION public.get_campaign_review(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.campaign_magic_links;
BEGIN
  v_link := public._campaign_magic_link(p_token);
  IF v_link.token_hash IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'recipient', v_link.recipient,
      'expires_at', v_link.expires_at,
      'campaign', jsonb_build_object('id', c.id, 'name', c.name, 'brand_name', c.brand_name, 'product_name', c.product_name,
                                     'aspect_ratio', c.aspect_ratio, 'duration_s', c.duration_s,
                                     'artist', (SELECT a.name FROM public.artists a WHERE a.id = c.artist_id)),
      'videos', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'created_at', x.created_at) ORDER BY x.created_at)
        FROM public.campaign_assets x
        WHERE x.campaign_id = c.id AND x.kind = 'output' AND x.status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
      ), '[]'::jsonb)
    )
    FROM public.campaigns c WHERE c.id = v_link.campaign_id
  );
END $$;
REVOKE EXECUTE ON FUNCTION public.get_campaign_review(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_campaign_review(text) TO anon, authenticated;

CREATE FUNCTION public.decide_campaign_by_token(
  p_token text, p_asset_id text, p_action text, p_comment text DEFAULT NULL, p_ip inet DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.campaign_magic_links;
BEGIN
  v_link := public._campaign_magic_link(p_token);
  IF v_link.token_hash IS NULL THEN
    RAISE EXCEPTION 'magic link invalid or expired' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.campaign_assets WHERE id = p_asset_id AND kind = 'output' AND campaign_id = v_link.campaign_id) THEN
    RAISE EXCEPTION 'video not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.campaign_magic_links SET used_at = coalesce(used_at, now()) WHERE token_hash = v_link.token_hash;
  RETURN public._apply_campaign_decision(p_asset_id, p_action, v_link.recipient, p_comment, p_ip);
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_campaign_by_token(text, text, text, text, inet) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_campaign_by_token(text, text, text, text, inet) TO anon, authenticated;

CREATE FUNCTION public.decide_campaign_video(
  p_asset_id text, p_action text, p_comment text DEFAULT NULL, p_ip inet DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cmp text;
BEGIN
  SELECT campaign_id INTO v_cmp FROM public.campaign_assets WHERE id = p_asset_id AND kind = 'output';
  IF v_cmp IS NULL OR (SELECT auth.uid()) IS NULL OR NOT public.owns_campaign(v_cmp) THEN
    RAISE EXCEPTION 'video not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public._apply_campaign_decision(
    p_asset_id, p_action, coalesce((SELECT auth.jwt()) ->> 'email', (SELECT auth.uid())::text), p_comment, p_ip);
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_campaign_video(text, text, text, inet) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_campaign_video(text, text, text, inet) TO authenticated;

-- Buffer: APPROVED -> SCHEDULED (auditat).
CREATE FUNCTION public.schedule_campaign_video(p_asset_id text, p_buffer_post_id text, p_due_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.campaign_assets;
BEGIN
  SELECT * INTO v FROM public.campaign_assets WHERE id = p_asset_id AND kind = 'output' FOR UPDATE;
  IF NOT FOUND OR NOT public.owns_campaign(v.campaign_id) THEN
    RAISE EXCEPTION 'video not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'only APPROVED videos can be scheduled' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_buffer_post_id, '') = '' THEN
    RAISE EXCEPTION 'buffer post id required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.campaign_assets SET status = 'SCHEDULED', buffer_post_id = p_buffer_post_id WHERE id = p_asset_id;
  INSERT INTO public.campaign_approval_log (asset_id, campaign_id, actor, action, comment, from_status, to_status)
  VALUES (p_asset_id, v.campaign_id, coalesce((SELECT auth.jwt()) ->> 'email', 'app'), 'SCHEDULE',
          'Buffer ' || p_buffer_post_id || CASE WHEN p_due_at IS NULL THEN '' ELSE ' · ' || to_char(p_due_at AT TIME ZONE 'Europe/Bucharest', 'DD.MM HH24:MI') END,
          'APPROVED', 'SCHEDULED');
  RETURN jsonb_build_object('asset_id', p_asset_id, 'buffer_post_id', p_buffer_post_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.schedule_campaign_video(text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_campaign_video(text, text, timestamptz) TO authenticated;

CREATE FUNCTION public.revoke_campaign_magic_links(p_campaign_id text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n int;
BEGIN
  IF NOT public.owns_campaign(p_campaign_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.campaign_magic_links SET revoked_at = now()
  WHERE campaign_id = p_campaign_id AND revoked_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.revoke_campaign_magic_links(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_campaign_magic_links(text) TO authenticated;
