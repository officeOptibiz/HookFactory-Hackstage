# Hook Factory — HACKSTAGE 2026

Urci o piesă, AI-ul găsește hook-ul din semnalul audio și din versuri, propune concepte și randează clipuri 9:16 cu subtitrări din materialele artistului. Artistul sau labelul aprobă de pe telefon, iar clipurile aprobate intră în coada Buffer.

Pipeline gândit pentru piese nelansate: stocare privată, link-uri semnate care expiră, aprobare obligatorie, jurnal de aprobări, watermark audio per destinatar (AudioSeal).

Provocarea: Content & Production / Jackpot („Automated content for artists”).

## Structura

| Folder | Cine | Ce |
|---|---|---|
| `/worker` | A | Python (FastAPI): Demucs, mlx-whisper, librosa, LLM, ffmpeg, AudioSeal |
| `/app` | B | Next.js: UI-ul complet (din Claude Design) + API. Merge în modul **mock** până vine backend-ul |
| `/n8n` | B | workflow-uri exportate |
| `/contracts` | amândoi | scheme JSON, tabele DB, stări, endpoint-uri, fixtures |
| `/design` | B | sursele Claude Design + exportul HTML static (doar referință, nu se servește) |

## Pornire

```bash
cp .env.example .env   # valorile reale vin pe Signal
```

### Aplicația (`/app`)

```bash
cd app
npm install
npm run dev            # http://localhost:3000
npm run build && npm run start   # ca în producție
```

Node ≥ 20.9. Config local în `app/.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). Fără ele, aplicația rulează cu date demo (`/api/health` arată `"mode": "mock"`).

### Worker (`/worker`)

Vezi [`worker/README.md`](worker/README.md): setup, rulare, API și **modificările față de plan + indicațiile pentru B**. Contractul: `contracts/README.md` (endpoint-urile `/analyze`, `/render`, `/watermark`, `/detect`, `/health`).

## Aplicația web

Next.js 16 (App Router, React 19, TypeScript). Ecranele din Claude Design sunt rescrise ca pagini React reale, **responsive**:
- **Peste 960px:** sidebar fix.
- **Sub 960px:** bară sus cu meniu glisant (drawer); tabelele devin carduri pe telefon, iar board-urile (clipuri, săptămâna Buffer) se derulează orizontal.
- Paginile de aprobare sunt gândite pentru mobil.

### Pagini

| Rută | Ecran | Ce face | Fișier |
|---|---|---|---|
| `/` | Landing | prezentare + login cu magic link | `src/components/landing/Landing.tsx` |
| `/tracks` | Piese | upload, setări piesă nouă, tabel cu căutare și filtre | `src/app/(app)/tracks/page.tsx` |
| `/tracks/:id` | Workspace piesă | pipeline, waveform cu hook-urile, „de ce acest hook”, concepte | `src/app/(app)/tracks/[id]/page.tsx` |
| `/tracks/:id/clips` | Clipuri | board pe stări (DRAFT → SCHEDULED), cost per clip | `src/app/(app)/tracks/[id]/clips/page.tsx` |
| `/tracks/:id/leaks` | Scurgeri | detecție watermark, din ce link a scăpat | `src/app/(app)/tracks/[id]/leaks/page.tsx` |
| `/approvals` | Aprobări (desktop) | coadă, preview 9:16, aprobă / respinge / anulează | `src/app/(app)/approvals/` |
| `/a/:token` | Aprobare pe telefon | pagina din magic link (QR pentru jurați) | `src/app/a/[token]/` |
| `/buffer` | Coada Buffer | săptămâna programată, variații din metrici simulate | `src/app/(app)/buffer/page.tsx` |
| `/journal` | Jurnal aprobări | audit cu filtre | `src/app/(app)/journal/` |
| `/settings` | Setări | local vs cloud per etapă, integrări, costuri, echipă | `src/app/(app)/settings/` |

Track-ul de demo e `trk_demo01` (la fel ca în `/contracts/fixtures`). Ecranele din `(app)` au sidebar-ul comun (`src/components/AppShell.tsx`); navigația e în `src/lib/routes.ts`.

### API

| Metodă | Rută | Acum (mock) | Ce trebuie în backend |
|---|---|---|---|
| GET | `/api/health` | `{ ok, mode, configured }` | — (healthcheck Railway) |
| GET | `/api/tracks` | piesa demo | `SELECT` din `tracks` |
| GET | `/api/tracks/:id` | piesa demo / 404 | `tracks` + `analysis` |
| GET | `/api/tracks/:id/clips` | clipul demo | `clips` pe track |
| POST | `/api/approvals` | validează și răspunde cu intrarea de jurnal | magic link → tranziție clip → `approval_log`, într-o tranzacție |

`POST /api/approvals` primește `{ token, clip_id, action: "APPROVE" | "REJECT" | "UNDO", comment }`. Paginile `/approvals` și `/a/:token` îl apelează deja. Interfața se actualizează imediat și revine la starea anterioară dacă cererea eșuează.

### Backend: Supabase

Proiect Supabase `hackstage` (eu-west-1). Ține tot: conturi (Auth), Postgres, fișiere (Storage).

- **Conturi:** email + parolă sau magic link (cardul de login de pe `/`). `src/proxy.ts` reîmprospătează sesiunea și trimite pe `/` pe cine nu e logat. Callback-ul de email e `/auth/callback`.
- **DB:** tabelele din `contracts/db.sql`, aplicate din `supabase/migrations/`. RLS pe toate: fiecare user vede doar piesele lui (`tracks.owner_id`), plus piesa demo `trk_demo01` (fără owner, doar citire).
- **Fișiere:** bucket privat `hookfactory-private`, câte un folder pe tip:

  | Folder | Cine scrie | Cine citește |
  |---|---|---|
  | `tracks/<user_id>/<track_id>/original.<ext>` | browserul (upload) | proprietarul |
  | `assets/<user_id>/<track_id>/<asset_id>.<ext>` | browserul (poze / video artist) | proprietarul |
  | `clips/<track_id>/<clip_id>.mp4` | worker-ul (chei S3) | cine poate citi piesa |
  | `previews/<track_id>/<wm_id>.mp3` | worker-ul (AudioSeal) | cine poate citi piesa |
  | `demo/…` | — | toți userii logați |

  Maxim 50 MB per fișier. Fișierele ies doar prin link-uri semnate care expiră.
- **Aprobări:** funcții Postgres (`create_magic_link`, `get_review`, `decide_by_token`, `decide_clip`) verifică token-ul (stocat doar ca sha256) sau userul, validează tranziția și scriu în `approval_log` în aceeași tranzacție. Aplicația folosește doar cheia publishable.
- **Worker:** aplicația îl cheamă cu `Authorization: Bearer $WORKER_TOKEN`:
  - `POST /api/tracks/:id/analyze` → worker `POST /analyze` (link semnat spre piesă) → `tracks.analysis` + `concepts`.
  - `POST /api/tracks/:id/render` → pentru fiecare concept: `start_render()` (clip în `RENDERING`) → worker `POST /render` (piesă + materiale ca link-uri semnate) → worker urcă `clips/<track>/<clip>.mp4` în bucket → `finish_render()` (clip în `PENDING_APPROVAL`, sau înapoi în `DRAFT` dacă a eșuat). Totul intră în jurnal.
  - Preview video: `GET /api/clips/:id/video` dă un link semnat de 15 min. Pe pagina de magic link merge doar dacă app-ul are `SUPABASE_SECRET_KEY` (server).

### Worker live (Mac + tunel)

Worker-ul rulează pe Mac (h264_videotoolbox; transcrierea și AI-ul prin OpenAI). Railway îl apelează printr-un tunel HTTPS (urmează mutarea worker-ului pe Railway, vezi `worker/README.md`):

```bash
cd worker && source venv/bin/activate && uvicorn server:app --host 127.0.0.1 --port 8000
cloudflared tunnel --url http://127.0.0.1:8000      # dă un https://….trycloudflare.com
```

Pe Railway (serviciul app): `WORKER_URL` = adresa tunelului, `WORKER_TOKEN` = același ca în `.env` de pe Mac. În `.env` de pe Mac: `WORKER_TOKEN` și `S3_*` (cheie S3 din Supabase → Storage → S3 Configuration), ca worker-ul să urce clipurile în bucket. Adresa `trycloudflare` se schimbă la fiecare pornire: actualizează `WORKER_URL`.

Tot ce citește interfața trece prin `src/lib/data.ts`: fără variabilele Supabase merge pe date demo (`mock`), cu ele citește din `src/lib/live.ts`.

Încă doar interfață: export CSV/PDF, comutatoarele din Setări, Buffer și detecția de scurgeri (vin din worker / n8n).

### Securitate în aplicație

- Pagina din magic link (`/a/:token`): `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `Cache-Control: no-store`, ca token-ul să nu scape prin Referer, indexare sau cache.
- Pe tot site-ul: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, fără header `X-Powered-By`.
- `/api/health` arată doar *dacă* e configurat ceva, niciodată valori.
- Erorile neașteptate din API întorc `500 internal error`, fără detalii.

### Design

Culori: fundal `#0A0A0C`, accent `#C8FF2E`, secundar `#9B8CFF`. Fonturi: Space Grotesk (titluri), Inter (text), JetBrains Mono (cifre, cod). Sursele și capturile sunt în `/design` (vezi `design/README.md`).

## Deploy (Railway)

- Proiect Railway, serviciul `HookFactory-Hackstage`, environment `production`.
- Sursa: branch-ul `main` din acest repo, **Root Directory `/app`**.
- Builder: Railpack detectează Next.js (`npm run build`, apoi `npm run start`; `PORT` îl dă Railway).
- Healthcheck: `/api/health`.
- Variabile: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `APP_BASE_URL` (setate înainte de build, `NEXT_PUBLIC_*` intră în bundle).
- Flux: lucrăm pe branch-uri (`Mihnea`, `Razvan`), apoi merge în `main` → deploy automat.

## Librării și tool-uri AI

- **Aplicație:** Next.js 16, React 19, TypeScript, `@supabase/supabase-js`, `@supabase/ssr`.
- **Design:** ecranele au fost făcute în Claude Design (exportul e în `/design`).
- **Cod generat cu AI:** UI-ul din `/app` (conversia ecranelor în React, stilurile, stratul de date și API-ul mock) e scris cu Claude Code.
- **Worker:** vezi `worker/requirements.txt`.
- Lista completă se completează până la draft (19:00).
