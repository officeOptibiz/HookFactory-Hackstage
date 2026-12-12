-- Shared demo track (owner_id NULL): every signed-in user sees it read-only,
-- so the jury demo works on a fresh account. Same ids as contracts/fixtures.

INSERT INTO public.tracks (id, owner_id, title, artist, storage_key, status, analysis, created_at, updated_at)
VALUES (
  'trk_demo01', NULL, 'Midnight Signal', 'Demo Artist', 'demo/trk_demo01/original.wav', 'ANALYZED',
  $json${
    "track_id": "trk_demo01",
    "duration_s": 192.0,
    "tempo_bpm": 124.0,
    "beats_s": [0.48, 0.97, 1.45, 1.94],
    "transcribe_provider": "local",
    "vocals_isolated": true,
    "words": [],
    "segments": [
      { "id": "seg_1", "rank": 1, "kind": "chorus", "start_s": 52.0, "end_s": 69.0, "score": 0.91,
        "features": { "energy": 0.88, "repetition": 0.95, "vocal_density": 0.72 },
        "lyrics": "Ține-mă aproape până se aprind luminile",
        "reason": "Refrenul apare de 4 ori, iar vocea izolată urcă cu 38% în energie față de strofă. Începe pe downbeat și se închide curat după 17 s, deci clipul face loop fără tăietură vizibilă." },
      { "id": "seg_2", "rank": 2, "kind": "verse", "start_s": 116.0, "end_s": 132.0, "score": 0.78,
        "features": { "energy": 0.81, "repetition": 0.70, "vocal_density": 0.64 },
        "lyrics": "Semnalul meu te strigă prin oraș",
        "reason": "Pre-refrenul construiește tensiune: densitate mare de onset-uri și o frază ușor de citit pe ecran. Bun pentru format POV cu text mare." },
      { "id": "seg_3", "rank": 3, "kind": "drop", "start_s": 153.0, "end_s": 169.0, "score": 0.66,
        "features": { "energy": 0.93, "repetition": 0.40, "vocal_density": 0.21 },
        "lyrics": "Doar noi doi și basul în piept",
        "reason": "Drop-ul are cea mai mare energie instrumentală, dar vocea e puțină. Potrivit pentru montaj de poze tăiat pe beat." }
    ]
  }$json$::jsonb,
  '2026-12-12T15:00:00Z', '2026-12-12T15:05:00Z'
);

INSERT INTO public.concepts (track_id, id, segment_id, template, on_screen_text, description, hashtags, creator_brief) VALUES
  ('trk_demo01', 'con_1_1', 'seg_1', 'karaoke',      'ține-mă APROAPE',        'Subtitrări la nivel de cuvânt peste fundal Veo abstract. Cuvântul cântat se aprinde.', ARRAY['#lyrics','#nouamuzica','#fyp'], 'Filmează-te cântând refrenul; folosește sunetul oficial.'),
  ('trk_demo01', 'con_1_2', 'seg_1', 'pov',          'POV: e 2 noaptea și…',   'Text mare pe hook, poză de artist din materiale, zoom lent pe beat.', ARRAY['#pov','#muzicaromaneasca'], NULL),
  ('trk_demo01', 'con_1_3', 'seg_1', 'beat_montage', 'doar noi doi',           '12 poze din kitul artistului, tăieturi pe fiecare beat de la librosa.', ARRAY['#behindthescenes','#newmusic'], NULL),
  ('trk_demo01', 'con_2_1', 'seg_2', 'karaoke',      'semnalul meu…',          'Aceeași formulă karaoke, pe pre-refren, pentru o variantă A/B.', ARRAY['#lyrics','#newmusic'], NULL),
  ('trk_demo01', 'con_2_2', 'seg_2', 'pov',          'POV: drumul spre casă',  'Text care apare pe fiecare frază a pre-refrenului.', ARRAY['#pov','#citylights'], NULL),
  ('trk_demo01', 'con_3_1', 'seg_3', 'beat_montage', '124 BPM',                'Montaj de poze tăiat pe beat, pe drop.', ARRAY['#behindthescenes'], NULL),
  ('trk_demo01', 'con_3_2', 'seg_3', 'pov',          'POV: basul în piept',    'POV pe drop, text scurt.', ARRAY['#pov'], NULL);

INSERT INTO public.clips (id, track_id, segment_id, concept_id, template, status, storage_key, duration_s, subtitles, cost_usd, render_ms, created_at, updated_at) VALUES
  ('clp_demo01', 'trk_demo01', 'seg_1', 'con_1_1', 'karaoke',      'PENDING_APPROVAL', 'demo/trk_demo01/clips/clp_demo01.mp4', 17.0, 'word',   0.82, 8200,  '2026-12-12T15:30:00Z', '2026-12-12T15:30:09Z'),
  ('clp_demo02', 'trk_demo01', 'seg_1', 'con_1_2', 'pov',          'PENDING_APPROVAL', 'demo/trk_demo01/clips/clp_demo02.mp4', 17.0, 'phrase', 0.04, 6100,  '2026-12-12T15:31:00Z', '2026-12-12T15:31:07Z'),
  ('clp_demo03', 'trk_demo01', 'seg_2', 'con_2_1', 'karaoke',      'PENDING_APPROVAL', 'demo/trk_demo01/clips/clp_demo03.mp4', 16.0, 'word',   0.82, 8900,  '2026-12-12T15:32:00Z', '2026-12-12T15:32:09Z'),
  ('clp_demo04', 'trk_demo01', 'seg_1', 'con_1_3', 'beat_montage', 'APPROVED',         'demo/trk_demo01/clips/clp_demo04.mp4', 17.0, 'phrase', 0.03, 4200,  '2026-12-12T15:20:00Z', '2026-12-12T15:40:00Z'),
  ('clp_demo05', 'trk_demo01', 'seg_3', 'con_3_2', 'pov',          'REJECTED',         'demo/trk_demo01/clips/clp_demo05.mp4', 16.0, 'phrase', 0.04, 5900,  '2026-12-12T15:21:00Z', '2026-12-12T15:41:00Z'),
  ('clp_demo06', 'trk_demo01', 'seg_3', 'con_3_1', 'beat_montage', 'DRAFT',            NULL,                                   16.0, 'phrase', 0.03, NULL,  '2026-12-12T15:33:00Z', '2026-12-12T15:33:00Z'),
  ('clp_demo07', 'trk_demo01', 'seg_2', 'con_2_2', 'pov',          'RENDERING',        NULL,                                   16.0, 'phrase', 0.04, NULL,  '2026-12-12T15:34:00Z', '2026-12-12T15:34:00Z');

INSERT INTO public.approval_log (clip_id, actor, action, comment, from_status, to_status, created_at) VALUES
  ('clp_demo04', 'Andrei M. (A&R)', 'APPROVE', NULL,               'PENDING_APPROVAL', 'APPROVED', '2026-12-12T15:40:00Z'),
  ('clp_demo05', 'Andrei M. (A&R)', 'REJECT',  'text prea lung',   'PENDING_APPROVAL', 'REJECTED', '2026-12-12T15:41:00Z');
