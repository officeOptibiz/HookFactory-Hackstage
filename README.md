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

Node ≥ 20.9. Fără `DATABASE_URL`, aplicația rulează cu date demo (`/api/health` arată `"mode": "mock"`).

### Worker (`/worker`)

Vezi `worker/requirements.txt` și `contracts/README.md` (endpoint-urile `/analyze`, `/render`, `/watermark`, `/detect`, `/health`).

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

### Cum se leagă backend-ul

Tot ce citește interfața trece printr-un singur fișier: **`app/src/lib/data.ts`**.

1. Setezi `DATABASE_URL` (și restul din `.env.example`) → `dataMode` devine `"live"` (`src/lib/env.ts`).
2. În `data.ts` înlocuiești corpul fiecărei funcții cu query-uri reale, păstrând tipul returnat:
   - `getTrackRows`, `getWorkspace`, `getClipBoard`, `getReviewQueue`, `getBufferWeek`, `getLeaks`, `getJournal`, `getSettings`, `getMobileReview` pentru ecrane;
   - `listTracks`, `getTrack`, `listClips` pentru API.
3. Implementezi ramura `live` din `src/app/api/approvals/route.ts`: hash token → `magic_links` (neexpirat, nefolosit), verifici tranziția, scrii în `clips` + `approval_log`.
4. Paginile și componentele nu se schimbă.

Ce e încă doar interfață (de legat): upload piesă, „Randează”, „Generează QR”, revocare link-uri, export CSV/PDF, comutatoarele local/cloud din Setări, login-ul cu magic link (`POST /api/auth/magic-link`).

Fișiere utile:
- `src/lib/types.ts` — tipuri care oglindesc `/contracts` (stări clip, acțiuni jurnal).
- `src/lib/demo.ts` — datele demo din design; dispare când datele vin din backend.
- `src/lib/client-api.ts` — apelurile din browser către `/api`.
- `src/app/globals.css` — tokens și componentele de stil (culori, fonturi, breakpoints).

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
- Flux: lucrăm pe branch-uri (`Mihnea`, `Razvan`), apoi merge în `main` → deploy automat.

## Librării și tool-uri AI

- **Aplicație:** Next.js 16, React 19, TypeScript. Fără alte dependențe la runtime.
- **Design:** ecranele au fost făcute în Claude Design (exportul e în `/design`).
- **Cod generat cu AI:** UI-ul din `/app` (conversia ecranelor în React, stilurile, stratul de date și API-ul mock) e scris cu Claude Code.
- **Worker:** vezi `worker/requirements.txt`.
- Lista completă se completează până la draft (19:00).
