-- Leak detection: the app (as the track owner) asks the worker for a watermarked
-- preview (POST /watermark), then records it here. watermarks has SELECT-only RLS.
CREATE FUNCTION public.add_watermark(
  p_id text, p_track_id text, p_recipient text, p_message_bits text, p_storage_key text
) RETURNS public.watermarks
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.watermarks;
BEGIN
  IF NOT public.owns_track(p_track_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_message_bits !~ '^[01]{16}$' THEN
    RAISE EXCEPTION 'message_bits must be 16 bits' USING ERRCODE = '22023';
  END IF;
  IF p_storage_key NOT LIKE 'previews/' || p_track_id || '/%' THEN
    RAISE EXCEPTION 'storage_key must be previews/<track_id>/...' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.watermarks (id, track_id, recipient, message_bits, storage_key)
  VALUES (p_id, p_track_id, left(btrim(p_recipient), 200), p_message_bits, p_storage_key)
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;
REVOKE EXECUTE ON FUNCTION public.add_watermark(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_watermark(text, text, text, text, text) TO authenticated;
