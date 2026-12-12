# Hook Factory — HACKSTAGE 2026

Urci o piesă, AI-ul găsește hook-ul din semnalul audio și din versuri, propune concepte și randează clipuri 9:16 cu subtitrări din materialele artistului. Artistul sau labelul aprobă de pe telefon, iar clipurile aprobate intră în coada Buffer.

Pipeline gândit pentru piese nelansate: stocare privată, link-uri semnate care expiră, aprobare obligatorie, jurnal de aprobări, watermark audio per destinatar (AudioSeal).

Provocarea: Content & Production / Jackpot („Automated content for artists”).

## Structura

| Folder | Cine | Ce |
|---|---|---|
| `/worker` | A | Python (FastAPI): Demucs, mlx-whisper, librosa, LLM, ffmpeg, AudioSeal |
| `/app` | B | Next.js + Postgres: încărcare, pagina piesei, aprobare, Buffer |
| `/n8n` | B | workflow-uri exportate |
| `/contracts` | amândoi | scheme JSON, tabele DB, stări, endpoint-uri, fixtures |

## Pornire

```bash
cp .env.example .env   # valorile reale vin pe Signal
```

Detalii de rulare per componentă: TBD (se completează pe parcurs).

## Librării și tool-uri AI

TBD — lista completă, inclusiv ce e generat de AI, se completează până la draft (19:00).
