-- "Refă cu comentariul": a reviewer's comment becomes a new clip (worker POST /revise),
-- linked to the commented one through clips.revision_of, shown again for approval.

-- Opens the new clip in RENDERING. Allowed for the track owner (desk) or a valid magic link.
CREATE FUNCTION public.start_revision(p_clip_id text, p_feedback text, p_token text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old   public.clips;
  v_link  public.magic_links;
  v_actor text;
  v_id    text := 'clp_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
BEGIN
  SELECT * INTO v_old FROM public.clips WHERE id = p_clip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_token IS NOT NULL THEN
    v_link := public._magic_link(p_token);
    IF v_link.token_hash IS NULL OR v_link.track_id <> v_old.track_id THEN
      RAISE EXCEPTION 'magic link invalid or expired' USING ERRCODE = '28000';
    END IF;
    v_actor := v_link.recipient;
  ELSIF public.owns_track(v_old.track_id) THEN
    v_actor := coalesce((SELECT auth.jwt()) ->> 'email', (SELECT auth.uid())::text);
  ELSE
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(btrim(coalesce(p_feedback, ''))) < 2 THEN
    RAISE EXCEPTION 'feedback required' USING ERRCODE = '22023';
  END IF;
  IF v_old.status NOT IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED') OR v_old.storage_key IS NULL THEN
    RAISE EXCEPTION 'clip is not rendered' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clips WHERE revision_of = p_clip_id AND status = 'RENDERING') THEN
    RAISE EXCEPTION 'already revising' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.clips (id, track_id, segment_id, concept_id, template, status, subtitles, style, spec, revision_of, feedback)
  VALUES (v_id, v_old.track_id, v_old.segment_id, v_old.concept_id, v_old.template, 'RENDERING', v_old.subtitles,
          v_old.style, v_old.spec, v_old.id, left(btrim(p_feedback), 1000));
  INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
  VALUES (p_clip_id, v_actor, 'COMMENT', left(btrim(p_feedback), 1000), v_old.status, v_old.status),
         (v_id, v_actor, 'STATUS_CHANGE', 'Refă cu comentariul (revizie a ' || p_clip_id || ')', 'DRAFT', 'RENDERING');
  RETURN jsonb_build_object('clip_id', v_id, 'track_id', v_old.track_id, 'actor', v_actor);
END $$;
REVOKE EXECUTE ON FUNCTION public.start_revision(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_revision(text, text, text) TO anon, authenticated;

-- Records the worker's answer. Server only: track owner session or the service role
-- (magic-link reviewers have no session; the route uses the service client after start_revision).
--   ok + storage_key -> PENDING_APPROVAL, style/spec/template from the revision, summary in the journal
--   unchanged        -> the new clip is removed, the old one gets "nothing applicable: ..." in the journal
--   error            -> DRAFT with the error
CREATE FUNCTION public.finish_revision(
  p_clip_id text, p_outcome text, p_storage_key text DEFAULT NULL, p_duration_s numeric DEFAULT NULL,
  p_render_ms int DEFAULT NULL, p_template text DEFAULT NULL, p_style jsonb DEFAULT NULL, p_spec jsonb DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clip public.clips;
BEGIN
  SELECT * INTO v_clip FROM public.clips WHERE id = p_clip_id FOR UPDATE;
  IF NOT FOUND OR v_clip.revision_of IS NULL
     OR NOT ((SELECT auth.role()) = 'service_role' OR public.owns_track(v_clip.track_id)) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_clip.status <> 'RENDERING' THEN
    RAISE EXCEPTION 'clip is not rendering' USING ERRCODE = '22023';
  END IF;

  IF p_outcome = 'ok' THEN
    IF p_storage_key IS NULL OR p_storage_key NOT LIKE 'clips/' || v_clip.track_id || '/%' THEN
      RAISE EXCEPTION 'storage_key must be clips/<track_id>/...' USING ERRCODE = '22023';
    END IF;
    UPDATE public.clips SET
      status = 'PENDING_APPROVAL', storage_key = p_storage_key,
      duration_s = p_duration_s, render_ms = p_render_ms,
      template = CASE WHEN p_template IN ('karaoke', 'pov', 'beat_montage') THEN p_template::public.clip_template ELSE template END,
      style = CASE WHEN p_style IS NULL OR p_style = '{}'::jsonb THEN NULL ELSE p_style END,
      spec = coalesce(p_spec, spec)
    WHERE id = p_clip_id;
    INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
    VALUES (p_clip_id, 'revizie AI', 'STATUS_CHANGE', left(p_note, 1000), 'RENDERING', 'PENDING_APPROVAL'),
           (v_clip.revision_of, 'revizie AI', 'COMMENT', left('Refăcut ca ' || p_clip_id || ': ' || coalesce(p_note, ''), 1000), NULL, NULL);
  ELSIF p_outcome = 'unchanged' THEN
    DELETE FROM public.clips WHERE id = p_clip_id;
    INSERT INTO public.approval_log (clip_id, actor, action, comment)
    VALUES (v_clip.revision_of, 'revizie AI', 'COMMENT', left('Nimic de refăcut din comentariu: ' || coalesce(p_note, ''), 1000));
  ELSE
    UPDATE public.clips SET status = 'DRAFT' WHERE id = p_clip_id;
    INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
    VALUES (p_clip_id, 'worker', 'STATUS_CHANGE', left(p_note, 500), 'RENDERING', 'DRAFT');
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.finish_revision(text, text, text, numeric, int, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_revision(text, text, text, numeric, int, text, jsonb, jsonb, text) TO authenticated, service_role;
