-- Approvals: magic links and audited clip decisions.
-- The app needs only the publishable key: magic-link visitors (anon) can do
-- exactly what these functions allow with a valid, unexpired token, nothing else.

-- Internal: one audited transition. Not callable by clients.
CREATE FUNCTION public._apply_decision(
  p_clip_id text, p_action text, p_actor text, p_comment text, p_ip inet
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_from public.clip_status;
  v_to   public.clip_status;
  v_log  text;
  v_row  public.approval_log;
BEGIN
  SELECT status INTO v_from FROM public.clips WHERE id = p_clip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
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
    UPDATE public.clips SET status = v_to WHERE id = p_clip_id;
  END IF;

  INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status, ip)
  VALUES (p_clip_id, p_actor, v_log, NULLIF(left(p_comment, 1000), ''), v_from, coalesce(v_to, v_from), p_ip)
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END $$;
REVOKE EXECUTE ON FUNCTION public._apply_decision(text, text, text, text, inet) FROM PUBLIC, anon, authenticated;

-- Internal: token -> live magic link.
CREATE FUNCTION public._magic_link(p_token text) RETURNS public.magic_links
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ml.* FROM public.magic_links ml
  WHERE ml.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    AND ml.expires_at > now()
    AND ml.revoked_at IS NULL;
$$;
REVOKE EXECUTE ON FUNCTION public._magic_link(text) FROM PUBLIC, anon, authenticated;

-- Signed-in user creates a link for a track they can read. Returns the raw token once.
CREATE FUNCTION public.create_magic_link(p_track_id text, p_recipient text, p_ttl_minutes int DEFAULT 60)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_token   text := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires timestamptz := now() + make_interval(mins => least(greatest(coalesce(p_ttl_minutes, 60), 5), 60 * 24 * 7));
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.can_read_track(p_track_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_recipient), '') = '' THEN
    RAISE EXCEPTION 'recipient required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.magic_links (token_hash, recipient, track_id, created_by, expires_at)
  VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(trim(p_recipient), 200), p_track_id, (SELECT auth.uid()), v_expires);
  RETURN jsonb_build_object('token', v_token, 'expires_at', v_expires);
END $$;
REVOKE EXECUTE ON FUNCTION public.create_magic_link(text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_magic_link(text, text, int) TO authenticated;

-- Magic-link page: what the recipient may see.
CREATE FUNCTION public.get_review(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.magic_links;
BEGIN
  v_link := public._magic_link(p_token);
  IF v_link.token_hash IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'recipient', v_link.recipient,
      'expires_at', v_link.expires_at,
      'track', jsonb_build_object('id', t.id, 'title', t.title, 'artist', t.artist, 'analysis', t.analysis),
      'clips', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'segment_id', c.segment_id, 'template', c.template, 'status', c.status,
          'duration_s', c.duration_s, 'cost_usd', c.cost_usd,
          'on_screen_text', k.on_screen_text, 'description', k.description, 'hashtags', k.hashtags
        ) ORDER BY c.created_at)
        FROM public.clips c
        JOIN public.concepts k ON k.track_id = c.track_id AND k.id = c.concept_id
        WHERE c.track_id = t.id AND c.status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
      ), '[]'::jsonb)
    )
    FROM public.tracks t WHERE t.id = v_link.track_id
  );
END $$;
REVOKE EXECUTE ON FUNCTION public.get_review(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_review(text) TO anon, authenticated;

-- Magic-link decision. The clip must belong to the link's track.
CREATE FUNCTION public.decide_by_token(
  p_token text, p_clip_id text, p_action text, p_comment text DEFAULT NULL, p_ip inet DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.magic_links;
BEGIN
  v_link := public._magic_link(p_token);
  IF v_link.token_hash IS NULL THEN
    RAISE EXCEPTION 'magic link invalid or expired' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clips WHERE id = p_clip_id AND track_id = v_link.track_id) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.magic_links SET used_at = coalesce(used_at, now()) WHERE token_hash = v_link.token_hash;
  RETURN public._apply_decision(p_clip_id, p_action, v_link.recipient, p_comment, p_ip);
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_by_token(text, text, text, text, inet) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_by_token(text, text, text, text, inet) TO anon, authenticated;

-- Desk decision by a signed-in user (own tracks and the shared demo track).
CREATE FUNCTION public.decide_clip(
  p_clip_id text, p_action text, p_comment text DEFAULT NULL, p_ip inet DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_track text;
BEGIN
  SELECT track_id INTO v_track FROM public.clips WHERE id = p_clip_id;
  IF v_track IS NULL OR (SELECT auth.uid()) IS NULL OR NOT public.can_read_track(v_track) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public._apply_decision(
    p_clip_id, p_action,
    coalesce((SELECT auth.jwt()) ->> 'email', (SELECT auth.uid())::text),
    p_comment, p_ip
  );
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_clip(text, text, text, inet) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_clip(text, text, text, inet) TO authenticated;

-- Revoke a link (owner of the track).
CREATE FUNCTION public.revoke_magic_links(p_track_id text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n int;
BEGIN
  IF NOT public.can_read_track(p_track_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.magic_links SET revoked_at = now()
  WHERE track_id = p_track_id AND revoked_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.revoke_magic_links(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_magic_links(text) TO authenticated;
