-- Voiceover pe video-urile campaniilor: MP3-uri în <user>/campaigns/<id>/voice/*.mp3 (încărcate sau ElevenLabs).
-- Video-ul cu voce iese tot în .../output/*.mp4 și intră la aprobare ca orice video (submit_campaign_video).
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/avif', 'video/mp4',
                               'audio/mpeg', 'audio/mp3']
WHERE id = 'hookfactory-campaigns';
