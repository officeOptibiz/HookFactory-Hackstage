-- Publishing: the app (as the track owner) sends an APPROVED clip to Buffer, then
-- records the Buffer post here. APPROVED -> SCHEDULED, audited like every status change.
CREATE FUNCTION public.schedule_clip(p_clip_id text, p_buffer_post_id text, p_due_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clip public.clips;
BEGIN
  SELECT * INTO v_clip FROM public.clips WHERE id = p_clip_id FOR UPDATE;
  IF NOT FOUND OR NOT public.owns_track(v_clip.track_id) THEN
    RAISE EXCEPTION 'clip not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_clip.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'only APPROVED clips can be scheduled' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_buffer_post_id, '') = '' THEN
    RAISE EXCEPTION 'buffer post id required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.clips SET status = 'SCHEDULED', buffer_post_id = p_buffer_post_id WHERE id = p_clip_id;
  INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status)
  VALUES (p_clip_id, coalesce((SELECT auth.jwt()) ->> 'email', 'app'), 'SCHEDULE',
          'Buffer ' || p_buffer_post_id || CASE WHEN p_due_at IS NULL THEN '' ELSE ' · ' || to_char(p_due_at AT TIME ZONE 'Europe/Bucharest', 'DD.MM HH24:MI') END,
          'APPROVED', 'SCHEDULED');
  RETURN jsonb_build_object('clip_id', p_clip_id, 'buffer_post_id', p_buffer_post_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.schedule_clip(text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_clip(text, text, timestamptz) TO authenticated;
