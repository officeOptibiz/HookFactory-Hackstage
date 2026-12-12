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
| `LLM_MODEL` | model OpenAI | `gpt-5.4-mini` |
| `WORKER_TOKEN` | token Bearer pentru API | nesetat = fără auth (doar local) |

## Linie de comandă

```bash
python analyze.py piesa.mp3 --track-id trk_demo01 --out segments.json   # hook-uri
python concepts.py segments.json --title "..." --artist "..." --out concepts.json
```

- `analyze.py`: candidați din semnal pe 3 tipuri — `chorus` (refren), `drop` (intrare bruscă de energie), `verse` (strofă) —, apoi LLM-ul alege 3 și explică (`--no-llm` = doar din semnal).
- `concepts.py`: 3 concepte per hook, câte unul pe template (`karaoke`, `pov`, `beat_montage`).
- Transcrierea se cache-uiește în `worker/tmp/` (nu se plătește din nou pe aceeași piesă).

## API

```bash
uvicorn server:app --host 0.0.0.0 --port 8000
```

- `GET /health`
- `POST /analyze` — `{ "track_id", "audio_url", "lyrics"?, "title"?, "artist"? }` → `{ segments, concepts, timings_ms }` (vezi `contracts/README.md`). `title` / `artist` / `lyrics` sunt opționale și îmbunătățesc conceptele.

Timp pe o piesă de 3 min: ~15 s cu transcrierea din cache, ~45 s fără.
