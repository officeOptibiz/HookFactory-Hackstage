-- Per-clip look (worker /render `style`) and revisions from approval comments (worker /revise).
ALTER TABLE public.clips
  ADD COLUMN style       jsonb,                                                -- render look, kept on re-render
  ADD COLUMN revision_of text REFERENCES public.clips(id) ON DELETE SET NULL,  -- clip this one revises
  ADD COLUMN feedback    text,                                                 -- comment that produced it
  ADD COLUMN spec        jsonb;                                                -- concept + segment actually rendered (after a revision)
CREATE INDEX clips_revision_of_idx ON public.clips(revision_of);

-- start_render gains the style (stored on the clip, sent to the worker).
DROP FUNCTION public.start_render(text, text, text);
CREATE FUNCTION public.start_render(p_track_id text, p_concept_id text, p_subtitles text DEFAULT 'word', p_style jsonb DEFAULT NULL)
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
  INSERT INTO public.clips (id, track_id, segment_id, concept_id, template, status, subtitles, style)
  VALUES (v_id, p_track_id, v_c.segment_id, v_c.id, v_c.template, 'RENDERING',
          CASE WHEN p_subtitles = 'phrase' THEN 'phrase' ELSE 'word' END,
          CASE WHEN p_style IS NULL OR p_style = '{}'::jsonb THEN NULL ELSE p_style END);
  INSERT INTO public.approval_log (clip_id, actor, action, from_status, to_status)
  VALUES (v_id, coalesce((SELECT auth.jwt()) ->> 'email', 'app'), 'STATUS_CHANGE', 'DRAFT', 'RENDERING');
  RETURN jsonb_build_object('clip_id', v_id, 'segment_id', v_c.segment_id, 'template', v_c.template);
END $$;
REVOKE EXECUTE ON FUNCTION public.start_render(text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_render(text, text, text, jsonb) TO authenticated;
