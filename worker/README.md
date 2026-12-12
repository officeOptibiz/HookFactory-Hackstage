# Worker (A) — analiză audio, hook-uri, concepte

## Setup (Mac Apple Silicon)

```bash
brew install ffmpeg python@3.11
cd worker && python3.11 -m venv venv && source venv/bin/activate && pip install -r requirements.txt
```

`.env` stă în **rădăcina repo-ului** (nu în `worker/`). Variabile folosite aici:

| Variabilă | Valori | Implicit |
|---|---|---|
| `TRANSCRIBE_PROVIDER` | `local` (mlx-whisper) / `openai` (whisper-1) / `none` | `local` |
| `LLM_PROVIDER` | `openai` / `none` | `openai` dacă există `OPENAI_API_KEY` |
| `LLM_MODEL` | model OpenAI (hook-uri, concepte) | `gpt-5.4-mini` |
| `LYRICS_FIX` | `1` / `0` — corectarea versurilor cu LLM | `1` (cu OpenAI) |
| `LYRICS_MODEL` | model pentru corectarea versurilor | `gpt-5.4` |
| `TRANSCRIBE_TEXT_MODEL` | a doua transcriere (doar text) | `gpt-4o-transcribe` |
| `WORKER_TOKEN` | token Bearer pentru API | nesetat = fără auth (doar local) |
| `VIDEO_ENCODER` | encoder ffmpeg | `h264_videotoolbox` (fallback `libx264`) |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | bucket privat (R2 / S3) | fără `S3_BUCKET` clipurile rămân în `worker/media/` |

## Linie de comandă

```bash
python analyze.py piesa.mp3 --track-id trk_demo01 --out segments.json   # hook-uri
python concepts.py segments.json --title "..." --artist "..." --out concepts.json
python render.py --audio piesa.mp3 --segments segments.json --concepts concepts.json --concept con_1_1 \
                 --assets assets/videoclip.mp4 --out out/con_1_1.mp4                      # clip 9:16
```

- `analyze.py`: candidați din semnal pe 3 tipuri — `chorus` (refren), `drop` (intrare bruscă de energie), `verse` (strofă) —, apoi LLM-ul alege 3 și explică (`--no-llm` = doar din semnal).
- `concepts.py`: 3 concepte per hook, câte unul pe template (`karaoke`, `pov`, `beat_montage`).
- `render.py`: 1080x1920, 30 fps, h264_videotoolbox (~8-10 s pe clip). Template-uri:
  - `karaoke` — fundal + versurile frazei curente, cuvintele cântate se colorează (`--subtitles word`) + textul conceptului sus
  - `pov` — cutie albă „POV: ...” sus + versurile jos
  - `beat_montage` — cadre din video / poze tăiate la fiecare 2 beat-uri + text mare
  - Fundal: dacă video-ul are aceeași durată ca piesa (videoclipul oficial), se iau exact cadrele de sub hook; altfel se rulează în buclă. Poze → slideshow. Fără asset-uri → fundal închis.
  - Textul e randat cu Pillow (ffmpeg din Homebrew nu are `drawtext` / `libass`).
- Versuri: whisper-1 dă timpii pe cuvânt, `gpt-4o-transcribe` un al doilea text, iar un LLM corectează vers cu vers (diacritice, cratime, refrene identice), cu versurile oficiale ca sursă principală dacă sunt date (`--lyrics versuri.txt|.lrc`, sau `lyrics` în `/analyze`). Fiecare vers corectat e aliniat doar peste timpii aceluiași vers (`align.py`, `lyrics.py`).
- Transcrierea se cache-uiește în `worker/tmp/` (nu se plătește din nou pe aceeași piesă).

## API

```bash
uvicorn server:app --host 0.0.0.0 --port 8000
```

- `GET /health`
- `POST /analyze` — `{ "track_id", "audio_url", "lyrics"?, "title"?, "artist"? }` → `{ segments, concepts, timings_ms }` (vezi `contracts/README.md`). `title` / `artist` / `lyrics` sunt opționale și îmbunătățesc conceptele.
- `POST /render` — ca în `contracts/README.md` → obiect `clip.schema.json` cu `status: PENDING_APPROVAL` și `storage_key`. `subtitles` implicit `word`; `segment.beats_s` opțional (altfel se calculează).
- `GET /files/{storage_key}` — doar fără bucket: descarcă clipul randat (cu token).

Timp pe o piesă de 3 min: ~15 s cu transcrierea din cache, ~45 s fără.
