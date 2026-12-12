# Contracts

Interfața dintre A (`/worker`), B (`/app`) și n8n (`/n8n`). **Se modifică doar după ce ne anunțăm.**

| Fișier | Ce e |
|---|---|
| `schemas/segments.schema.json` | analiza piesei + 3 hook-uri candidate (15–20 s) |
| `schemas/concepts.schema.json` | 3 concepte per hook (template, text pe ecran, descriere, hashtag-uri) |
| `schemas/clip.schema.json` | clipul randat și starea lui |
| `db.sql` | tabelele Postgres |
| `fixtures/` | date false, valide după scheme |

Toate timpii sunt în secunde, absoluți (timpul piesei). Fișierele stau doar în bucket privat (Supabase `hookfactory-private`: `tracks/`, `assets/`, `clips/<track_id>/<clip_id>.mp4`, `previews/`); între componente circulă `storage_key` sau link-uri semnate care expiră, niciodată URL-uri publice.

## Stările unui clip

```
DRAFT → RENDERING → PENDING_APPROVAL → APPROVED  → SCHEDULED
                                     ↘ REJECTED
```

Orice tranziție se scrie în `approval_log` (cine, ce, când). `SCHEDULED` doar din `APPROVED`. Clipurile cu `ai_generated_background = true` nu se trimit prin Buffer (eticheta AI nu se poate seta prin API).

## Endpoint-uri worker (A, FastAPI)

Auth: header `Authorization: Bearer $WORKER_TOKEN`.

### `POST /analyze`
```json
{ "track_id": "trk_demo01", "audio_url": "<signed url>", "lyrics": null }
```
→ `200`
```json
{ "segments": <segments.schema.json>, "concepts": <concepts.schema.json>, "timings_ms": { "separate": 0, "transcribe": 0, "analyze": 0, "llm": 0 } }
```

### `POST /render`
```json
{
  "clip_id": "clp_demo01",
  "track_id": "trk_demo01",
  "audio_url": "<signed url>",
  "segment": { "id": "seg_1", "start_s": 62.4, "end_s": 78.1, "words": [] },
  "concept": <un element din concepts[]>,
  "asset_urls": ["<signed url>"],
  "subtitles": "phrase"
}
```
→ `200` cu un obiect `clip.schema.json` (`status: "PENDING_APPROVAL"`, `storage_key` setat). Clipul e urcat de worker în bucket.

### `POST /watermark` (19:00+)
```json
{ "track_id": "trk_demo01", "audio_url": "<signed url>", "recipient": "jurat-1" }
```
→ `{ "watermark_id": "wm_...", "message_bits": "1011001110001101", "storage_key": "..." }`

### `POST /detect` (19:00+)
multipart `file` → `{ "detected": true, "confidence": 0.98, "message_bits": "1011001110001101" }`; aplicația caută `message_bits` în `watermarks` și arată destinatarul.

### `GET /health`
→ `{ "ok": true, "providers": { "transcribe": "local", "separate": "local" } }`
