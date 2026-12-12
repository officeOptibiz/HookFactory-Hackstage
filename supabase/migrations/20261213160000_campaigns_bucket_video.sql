-- Video-urile generate (Kling) se salvează în același bucket: <user>/campaigns/<id>/output/*.mp4
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/avif', 'video/mp4'],
    file_size_limit = 524288000
WHERE id = 'hookfactory-campaigns';
