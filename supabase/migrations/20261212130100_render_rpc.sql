-- Rendering: the app (as the track owner) opens a clip in RENDERING, calls the
-- worker's POST /render, then records the result. Status changes stay audited.

CREATE FUNCTION public.start_render(p_track_id text, p_concept_id text, p_subtitles text DEFAULT 'word')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_c public.concepts;
  v_id text := 'clp_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
BEGIN
  IF NOT public.owns_track(p_track_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_c FROM public.concepts WHERE track_id = p_track_id AND id = p_concept_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'concept not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clips WHERE track_id = p_track_id AND concept_id = p_concept_id AND status = 'RENDERING') THEN
    RAISE EXCEPTION 'already rendering' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clips (id, track_id, segment_id, concept_id, template, status, subtitles)
  VALUES (v_id, p_track_id, v_c.segment_id, v_c.id, v_c.template, 'RENDERING',
          CASE WHEN p_subtitles = 'phrase' THEN 'phrase' ELSE 'word' END);
  INSERT INTO public.approval_log (clip_id, actor, action, from_status, to_status)
  VALUES (v_id, coalesce((SELECT auth.jwt()) ->> 'email', 'app'), 'STATUS_CHANGE', 'DRAFT', 'RENDERING');
  RETURN jsonb_build_object('clip_id', v_id, 'segment_id', v_c.segment_id, 'template', v_c.template);
END $$;
REVOKE EXECUTE ON FUNCTION public.start_render(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_render(text, text, text) TO authenticated;

-- p_ok = true: worker uploaded the clip -> PENDING_APPROVAL. false -> DRAFT (can be retried).
CREATE FUNCTION public.finish_render(
  p_clip_id text, p_ok boolean, p_storage_key text DEFAULT NULL, p_duration_s numeric DEFAULT NULL,
  p_render_ms int DEFAULT NULL, p_cost_usd numeric DEFAULT 0, p_ai_background boolean DEFAULT false, p_error text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clip public.clips;
  v_to public.clip_status := CASE WHEN p_ok THEN 'PENDING_APPROVAL' ELSE 'DRAFT' END;
BEGIN
  SELECT * INTO v_clip FROM public.clips WHERE id = p_clip_id FOR UPDATE;
  IF NOT FOUND OR NOT public.owns_track(v_clip.track_id) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_clip.status <> 'RENDERING' THEN
    RAISE EXCEPTION 'clip is not rendering' USING ERRCODE = '22023';
  END IF;
  IF p_ok AND (p_storage_key IS NULL OR p_storage_key NOT LIKE 'clips/' || v_clip.track_id || '/%') THEN
    RAISE EXCEPTION 'storage_key must be clips/<track_id>/...' USING ERRCODE = '22023';
  END IF;
  UPDATE public.clips SET
    status = v_to,
    storage_key = CASE WHEN p_ok THEN p_storage_key ELSE storage_key END,
    duration_s = coalesce(p_duration_s, duration_s),
    render_ms = coalesce(p_render_ms, render_ms),
    cost_usd = coalesce(p_cost_usd, 0),
    ai_generated_background = coalesce(p_ai_background, false)
  WHERE id = p_clip_id;
  INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
  VALUES (p_clip_id, 'worker', 'STATUS_CHANGE', CASE WHEN p_ok THEN NULL ELSE left(p_error, 500) END, 'RENDERING', v_to);
END $$;
REVOKE EXECUTE ON FUNCTION public.finish_render(text, boolean, text, numeric, int, numeric, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_render(text, boolean, text, numeric, int, numeric, boolean, text) TO authenticated;
