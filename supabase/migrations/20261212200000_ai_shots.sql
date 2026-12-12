-- AI shots (worker POST /ai-shots, then /render with ai_shot_urls + ai_mode).
ALTER TABLE public.clips
  ADD COLUMN ai_mode  text CHECK (ai_mode IN ('mix', 'only')),        -- null = only the artist's video / photos
  ADD COLUMN ai_phase text CHECK (ai_phase IN ('shots', 'render')),   -- while RENDERING: generating AI shots / rendering
  ADD COLUMN ai_shots jsonb;                                          -- [{storage_key, ce_arata}] reused by revisions

DROP FUNCTION public.start_render(text, text, text, jsonb);
CREATE FUNCTION public.start_render(p_track_id text, p_concept_id text, p_subtitles text DEFAULT 'word', p_style jsonb DEFAULT NULL, p_ai_mode text DEFAULT NULL)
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
  INSERT INTO public.clips (id, track_id, segment_id, concept_id, template, status, subtitles, style, ai_mode, ai_phase)
  VALUES (v_id, p_track_id, v_c.segment_id, v_c.id, v_c.template, 'RENDERING',
          CASE WHEN p_subtitles = 'phrase' THEN 'phrase' ELSE 'word' END,
          CASE WHEN p_style IS NULL OR p_style = '{}'::jsonb THEN NULL ELSE p_style END,
          CASE WHEN p_ai_mode IN ('mix', 'only') THEN p_ai_mode END,
          CASE WHEN p_ai_mode IN ('mix', 'only') THEN 'shots' END);
  INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
  VALUES (v_id, coalesce((SELECT auth.jwt()) ->> 'email', 'app'), 'STATUS_CHANGE',
          CASE p_ai_mode WHEN 'mix' THEN 'Imagine: videoclip + cadre AI' WHEN 'only' THEN 'Imagine: doar AI' END, 'DRAFT', 'RENDERING');
  RETURN jsonb_build_object('clip_id', v_id, 'segment_id', v_c.segment_id, 'template', v_c.template);
END $$;
REVOKE EXECUTE ON FUNCTION public.start_render(text, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_render(text, text, text, jsonb, text) TO authenticated;

-- Progress of an AI clip while RENDERING (also refreshes updated_at, so a long generation is not "stale").
CREATE FUNCTION public.set_clip_ai(p_clip_id text, p_phase text, p_shots jsonb DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clip public.clips;
BEGIN
  SELECT * INTO v_clip FROM public.clips WHERE id = p_clip_id FOR UPDATE;
  IF NOT FOUND OR NOT ((SELECT auth.role()) = 'service_role' OR public.owns_track(v_clip.track_id)) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_clip.status <> 'RENDERING' THEN
    RAISE EXCEPTION 'clip is not rendering' USING ERRCODE = '22023';
  END IF;
  UPDATE public.clips SET
    ai_phase = CASE WHEN p_phase IN ('shots', 'render') THEN p_phase END,
    ai_shots = coalesce(p_shots, ai_shots)
  WHERE id = p_clip_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_clip_ai(text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_clip_ai(text, text, jsonb) TO authenticated, service_role;

-- finish_render clears the phase.
CREATE OR REPLACE FUNCTION public._clear_ai_phase() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'RENDERING' THEN NEW.ai_phase := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clips_clear_ai_phase BEFORE UPDATE OF status ON public.clips
  FOR EACH ROW EXECUTE FUNCTION public._clear_ai_phase();

-- A revision keeps the AI shots of the commented clip (the worker re-cuts the same shots).
CREATE OR REPLACE FUNCTION public._copy_ai_to_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.revision_of IS NOT NULL AND NEW.ai_mode IS NULL THEN
    SELECT ai_mode, ai_shots, ai_generated_background INTO NEW.ai_mode, NEW.ai_shots, NEW.ai_generated_background
      FROM public.clips WHERE id = NEW.revision_of;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clips_copy_ai_to_revision BEFORE INSERT ON public.clips
  FOR EACH ROW EXECUTE FUNCTION public._copy_ai_to_revision();
