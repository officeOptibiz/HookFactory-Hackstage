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

---

## Modificări față de plan (A, 12 dec.)

Ce s-a schimbat față de documentul „Hook Factory @ HACKSTAGE — plan și detalii” și de ce.

| Zonă | Plan | Acum | De ce |
|---|---|---|---|
| Piesa de demo | royalty-free (CC0 / CC BY) | **The Motans feat. Alina Eremia – „Din Trecut”** + videoclipul oficial ca asset | drepturile au fost clarificate cu organizatorii: putem folosi orice materiale |
| Transcriere | mlx-whisper local, OpenAI ca rezervă | **OpenAI**: `whisper-1` (timpi pe cuvânt) + `gpt-4o-transcribe` (al doilea text) | internet prea lent pentru modelul local de 1,6 GB |
| Versuri | Whisper brut | **corectare cu LLM** (`gpt-5.4`), vers cu vers; **versurile oficiale** (câmpul `lyrics`, .txt sau .lrc) au prioritate | Whisper greșea vizibil pe ecran (ex. „t am” în loc de „ți-am”); cu versurile oficiale textul e exact |
| Hook-uri | 3 candidați din librosa, ordonați de LLM | candidați pe **tipuri**: refren / drop / strofă; LLM-ul alege **câte unul din fiecare tip** și explică | înainte ieșea același refren de 3 ori |
| Contract `segments` | — | câmp nou, opțional: `kind: "chorus" \| "drop" \| "verse"` | ca aplicația să afișeze tipul hook-ului |
| LLM | Gemini / „LLM-ul ales” | **OpenAI**: `gpt-5.4-mini` (hook-uri, concepte), `gpt-5.4` (versuri) | cheia OpenAI era deja activă |
| Demucs | voce izolată înainte de transcriere | **amânat** | descărcarea modelului e prea lentă; versurile oficiale rezolvă calitatea textului |
| Text pe video | subtitrări ffmpeg | text randat cu **Pillow** (PNG-uri suprapuse) | ffmpeg din Homebrew nu are `drawtext` / `libass` |
| Subtitrări | pe fraze, apoi pe cuvânt | **pe cuvânt** implicit (cuvântul cântat se colorează), câte un vers pe ecran | arată mult mai bine |
| Fundal | poze / Veo | **videoclipul oficial, sincronizat**: dacă video-ul are aceeași durată ca piesa, se iau exact cadrele de sub hook | |
| Stocare | R2 sau Supabase | **Supabase Storage prin S3** (path-style), `clips/<track_id>/<clip_id>.mp4` | B a ales Supabase |
| n8n | orchestrează tot fluxul | aplicația **cheamă worker-ul direct**; n8n rămâne pentru HeyGen (vezi mai jos) | mai puține piese mobile |
| Unde rulează worker-ul | Mac + tunel, Railway ca rezervă | **serviciu Docker pe Railway** (adresă fixă); Mac + `cloudflared` rămâne rezervă | adresa tunelului se schimbă la fiecare repornire; Railway merge și cu laptopul închis |

Cost per piesă (OpenAI): transcriere + corectare + hook-uri + concepte ≈ câțiva cenți. Randarea e locală, deci `cost_usd = 0`.

## Indicații pentru B

### Conectare
- `WORKER_URL` + `WORKER_TOKEN` pe Railway (serviciul app). `WORKER_TOKEN` e identic cu cel din `.env`-ul worker-ului.
- Până mutăm worker-ul pe Railway: adresa `https://….trycloudflare.com` **se schimbă la fiecare repornire a tunelului**; A trimite adresa nouă pe Signal.
- După mutare: `WORKER_URL=http://worker.railway.internal:8000` (rețea internă, fără tunel). Anunțăm când e gata.
- `GET /health` arată providerii, encoderul și dacă worker-ul ajunge la bucket (`storage.ok`).

### `/analyze`
- Trimiteți mereu **`lyrics`, `title`, `artist`** (faceți deja). Cu versurile oficiale, textul de pe clipuri e exact; fără ele, e corectat de AI, dar pot rămâne cuvinte nesigure.
- Versurile pot fi `.txt` sau `.lrc`; etichetele „Strofa 1”, „Refren”, „[Chorus]” sunt ignorate.
- Durează ~45–60 s pe o piesă nouă (transcrierea e cache-uită pe conținutul fișierului; a doua oară e ~15 s).
- În pagina piesei, pentru fiecare hook:
  - **eticheta** din `kind`: `chorus` → „Refren”, `drop` → „Drop”, `verse` → „Strofă”;
  - **„de ce acest hook”** din `reason` (scris de AI, în română, pe baza semnalului);
  - **poziția pe waveform** din `start_s` / `end_s` raportat la `duration_s`;
  - versurile din `lyrics`, cu timpi pe cuvânt în `words`.
- Concepte: 3 pe hook, câte unul pe template, cu id-uri `con_<hook>_<1|2|3>` = `karaoke` / `pov` / `beat_montage`. `on_screen_text` poate conține emoji (aplicația le poate afișa; la randare sunt scoase, fontul nu le are).

### `/render`
- `subtitles: "word"` (implicit) — cuvintele se colorează pe rând; `"phrase"` doar fraza.
- Trimiteți `segment.beats_s` (faceți deja) — montajul taie pe beat fără să recalculeze.
- **Urcați videoclipul oficial ca asset**: dacă are aceeași durată ca piesa (±2 s), fundalul e exact cadrul de sub hook. Alte video-uri rulează în buclă; pozele devin slideshow.
- Timp: ~4–10 s pe clip pe Mac (encoder hardware); pe Railway (CPU) estimăm ~15–30 s.
- Răspunsul e `clip.schema.json` cu `status: PENDING_APPROVAL` și `storage_key`; erorile au `detail` (401 token, 502 descărcare eșuată, 500 randare).

### Ce urmează (A) și ce vă atinge
- **Worker pe Railway** (Docker): serviciu nou în același proiect, din folderul `worker/`. Variabile: `OPENAI_API_KEY`, `WORKER_TOKEN`, `S3_*`. Apoi schimbăm `WORKER_URL` din serviciul app.
- **Randare mai bună**: fonturi incluse în repo, animații pe cuvânt, zone sigure TikTok/Reels.
- **Template nou „fragment din videoclip”** și, pentru HeyGen, **„ai_twin”**: **modificare de contract** (`template` în `concepts` / `clip` și enum-ul `clip_template` din DB). O anunțăm înainte.
- **Watermark** `/watermark` + `/detect` (după contract) pentru pagina de scurgeri.

### AI Twin (HeyGen prin n8n) — propunere de împărțire
- **A (worker)**: scriptul teaserului, în vocea artistului, generat din hook + versuri (endpoint nou, ex. `POST /teaser-script`).
- **B (n8n)**: workflow → HeyGen API (avatar + voce) → așteaptă video-ul → îl urcă în bucket → clip nou în `PENDING_APPROVAL`.
- **Obligatoriu**:
  - **consimțământul artiștilor**: HeyGen cere pentru Digital Twin un video de consimțământ înregistrat chiar de persoana respectivă. Fără el, în demo folosim un avatar stoc și spunem pe scenă că devine twin-ul artistului doar cu acordul lui;
  - clipurile AI Twin au `ai_generated_background = true` (sau un câmp nou), primesc **eticheta AI** și **nu se trimit prin Buffer** (regula din contract: eticheta AI nu se poate seta prin API);
  - cont HeyGen cu acces la API (plan plătit).

## Worker pe Railway (12 dec., 14:00)

- Serviciul **`worker`** din proiectul Railway `bountiful-respect`, construit din `worker/Dockerfile` (contextul e rădăcina repo-ului; variabila `RAILWAY_DOCKERFILE_PATH=worker/Dockerfile`).
- Adresa: `https://worker-production-cd6a757f.up.railway.app` (fixă). În serviciul app: `WORKER_URL` = adresa asta, `WORKER_TOKEN` = același ca la worker.
- Variabile worker: `OPENAI_API_KEY`, `WORKER_TOKEN`, `S3_*`, `TRANSCRIBE_PROVIDER=openai`, `VIDEO_ENCODER=libx264`, `X264_PRESET=ultrafast`, `PORT=8000`.
- Deploy nou din Mac: `railway up --service worker --detach` (din rădăcina repo-ului). Log-uri: `railway logs --service worker`.
- **Regiunea**: worker-ul rulează în **EU West (Amsterdam)**, lângă bucket-ul Supabase (eu-west-1). În US West upload-ul unui clip dura ~20 s; acum ~1,5 s.
- Timpi măsurați: `/analyze` ~90 s pe o piesă nouă; `/render` ~20–27 s pe clip (randare CPU + upload). Piesa și videoclipul se descarcă o singură dată pe piesă (cache 6 h în `tmp/cache`).
- Log per clip: `render clp_… [template]: descărcare … ms, randare … ms, upload … ms`.
- Fonturile sunt în `worker/fonts/` (Poppins, Anton; licență OFL), deci clipurile arată la fel pe Mac și pe Railway.
- Rezervă: worker-ul de pe Mac + `cloudflared` (secțiunea de mai sus) — se schimbă doar `WORKER_URL`.

## Aspectul textului (`style` în `/render`, opțional)

Fără `style`, fiecare template are aspectul lui implicit. Cu `style`, aplicația poate schimba textul per clip:

| Câmp | Valori | Implicit |
|---|---|---|
| `lyrics` | `word` (karaoke pe cuvânt) · `phrase` · `none` (fără versuri) | karaoke / montaj: `subtitles`; **POV: `none`** (doar caseta POV) |
| `header` | `true` / `false` — textul conceptului (titlu / caseta POV / titlul mare din montaj) | `true` |
| `text_scale` | 0.6 – 1.6 | 1.0 |
| `accent` | `#RRGGBB` — caseta cuvântului cântat + bara de progres | karaoke / montaj `#FFD60A`, POV `#C6F24E` |
| `text_color` | `#RRGGBB` | `#FFFFFF` |
| `font` | `poppins` · `anton` (condensat, majuscule) | `poppins` (montaj: Anton) |
| `position` | `top` · `middle` · `bottom` — unde stau versurile | după template |
| `progress_bar` | `true` / `false` | `true` |
| `beat_zoom` | `true` / `false` — zoom pe beat (montaj, POV) | `true` |

Exemplu: `"style": {"lyrics": "none", "accent": "#FF3B7F", "font": "anton", "text_scale": 1.3}`.
Valorile invalide sunt ignorate (se folosește implicitul), deci un `style` greșit nu strică randarea.

CLI: `python render.py ... --style '{"lyrics":"none","accent":"#FF3B7F"}'`.

## Re-randare din comentarii: `POST /revise`

Comentariul de la aprobare / respingere („text mai mare”, „fără versuri”, „scoate ultimul vers”, „mai energic”,
„culori roz, textul la mijloc”) → AI-ul alege modificări **doar dintr-o listă fixă** (concept, template, `style`,
tăiere pe versuri sau ±4 s la capete) → aplicarea e deterministă → randare nouă, urcată în bucket.
AI-ul nu poate inventa versuri și nu poate muta hook-ul în altă parte a piesei.

**Cerere** = aceeași ca la `/render` (cu datele clipului comentat: `segment`, `concept`, `style`), plus:

| Câmp | |
|---|---|
| `clip_id` | id-ul clipului **nou** (versiunea revizuită) |
| `feedback` | comentariul, text liber |
| `revision_of` | id-ul clipului comentat (opțional, apare în răspuns) |
| `track_words`, `track_duration_s` | opțional: toate cuvintele piesei (`analysis.words`) — fără ele, hook-ul se poate doar scurta, nu și lungi |

**Răspuns**: `{"clip": <clip.schema, ca la /render> | null, "revision": {...}}`

```json
"revision": {
  "revision_of": "clp_123", "feedback": "scoate ultimul vers și fă textul mai mare",
  "summary": "Am scos ultimul vers și am mărit textul afișat pe ecran.",
  "changed": true, "unsupported": [],
  "concept": { ... conceptul nou ... }, "style": { "text_scale": 1.3 },
  "segment": { "id": "seg_1", "start_s": 24.242, "end_s": 41.66 }
}
```

- `changed: false` + `clip: null` → nimic din comentariu nu se poate aplica (ex. „alt videoclip cu Alina pe plajă”); `unsupported` spune ce anume. Aplicația afișează asta, fără randare.
- `summary` e scris pentru jurnalul de aprobări.
- Timp: ~2 s interpretarea + randarea obișnuită (~15–25 s pe Railway).

## Watermark audio per destinatar: `POST /watermark`, `POST /detect`

Fiecare preview trimis în afară (jurat, studio, radio) primește un watermark **inaudibil, unic** (16 biți).
Când piesa apare online, se urcă fișierul găsit și aflăm din ce link a scăpat.

Metodă proprie (spread-spectrum, fără ML, `worker/watermark.py`): variații de ±1.5 dB în benzi înguste între 1 și 9 kHz, cu semn
pseudo-aleator în timp, după cheia secretă `WATERMARK_KEY` (setată pe Railway). **Rezistă la** re-encodare MP3 / AAC,
tăieri (fragmente de 10–15 s), mono, schimbări de volum și EQ. Fără `WATERMARK_KEY` se folosește o cheie demo.
*(În plan era AudioSeal; l-am înlocuit: fără PyTorch în container, iar varianta proprie a ieșit mai robustă pe fragmente scurte.)*

**`POST /watermark`** (JSON) — ~7 s pe piesă întreagă
```json
{ "track_id": "trk_1", "audio_url": "<signed url>", "recipient": "jurat-1" }
```
→ `{ "watermark_id": "wm_ab12cd34", "track_id": "trk_1", "recipient": "jurat-1", "message_bits": "0011111100001110", "storage_key": "previews/trk_1/wm_ab12cd34.mp3" }`
Aplicația inserează rândul în `watermarks` (id, track_id, recipient, message_bits, storage_key) și dă destinatarului un link semnat
spre `storage_key`. Opțional se pot trimite `message_bits` / `watermark_id` proprii (la coliziune pe `message_bits UNIQUE`, se reapelează).

**`POST /detect`** (multipart) — < 1 s
- `file`: fișierul găsit (mp3, m4a, wav, chiar mp4 de pe TikTok)
- `candidates` (opțional, **recomandat**): `message_bits` cunoscute, separate prin virgulă — de ex. toate din `watermarks` pentru piesa respectivă.
→ `{ "detected": true, "confidence": 0.87, "message_bits": "0011111100001110", ... }` → aplicația caută `message_bits` în `watermarks` și arată destinatarul.
`detected: false` → fișierul nu are watermark-ul nostru (sau e prea scurt / prea distorsionat).

## Materiale de demo pre-generate (bucket `hookfactory-private`)

| Cheie | Ce e |
|---|---|
| `demo/din-trecut/piesa.mp3`, `demo/din-trecut/videoclip.mp4` | piesa și videoclipul de demo |
| `demo/din-trecut/clips/con_<hook>_<n>.mp4` | cele 9 clipuri (3 hook-uri × karaoke / POV / montaj), randate cu codul final — rezervă dacă randarea live pică |
| `previews/trk_railwaytest/wm_*.mp3` | 3 preview-uri cu watermark (făcute pe Railway, cu cheia de acolo): `jurat-1` 0000011011111011, `studio-mix` 0111110001000011, `radio-promo` 0110000111011101 |
| `demo/din-trecut/fisier_scurs_test.m4a` | 15 s din preview-ul `studio-mix`, re-encodat AAC → `/detect` trebuie să arate **studio-mix** (verificat: încredere 0.96) |

Copii locale (negitate): `worker/out/demo/` (+ `leak_kit.json` cu maparea).

## Trenduri TikTok: `POST /trends`

Trendurile actuale din regiune (hashtag-uri + sunete) → AI-ul alege ce se potrivește cu hook-urile piesei și dă, pentru fiecare,
ideea de clip și un **concept gata de trimis la `/render`**.

- **Sursa:** Apify, actorul `automation-lab/tiktok-trends-scraper` (date publice TikTok; pentru `RO` vin din Explore), două rulări în paralel (hashtag-uri + sunete), ~30 s, ~0,40 $ per reîmprospătare; cache 12 h. Sunetele „original sound” ale creatorilor sunt filtrate. Pe lângă trendurile reale, lista conține și câteva formate generice (`"generic": true`).
  (`eunit/tiktok-trends-scraper`, ales inițial, a picat la redesign-ul paginii de trenduri TikTok din 12 dec.; actorul se poate schimba cu `APIFY_TRENDS_ACTOR`.)
  Varianta oficială (TikTok Research / Commercial Content API) cere aprobare de câteva săptămâni; pentru demo folosim furnizorul terț.
- **Fără `APIFY_TOKEN`:** set de exemplu (formate + hashtag-uri generice, fără cifre), marcat `"source": "example"` → aplicația afișează „exemplu”.
- AI-ul (`gpt-5.4-mini`) poate alege doar trenduri din listă (verificat) și doar hook-uri existente; sunetele altor artiști sunt doar idee de format, audio-ul rămâne piesa noastră.

**Cerere**
```json
{ "region": "RO", "period": 7, "title": "Din trecut", "artist": "The Motans",
  "segments": [ { "id": "seg_1", "start_s": 24.2, "end_s": 44.4, "label": "chorus", "words": [ ... ] } ],
  "n": 5, "refresh": false }
```
Fără `segments` → doar lista de trenduri. `period`: 7 | 30 | 120 zile.

**Răspuns**
```json
{ "source": "apify:eunit/tiktok-trends-scraper" | "example", "region": "RO", "period": 7, "fetched_at": "...", "note": null,
  "trends": [ { "type": "hashtag|sound|format", "name": "...", "author": null, "rank": 1, "trend": "stable|rising|...",
                "videos": 3, "views": 13500000, "url": "https://www.tiktok.com/tag/...", "generic": false } ],
  "matches": [ { "trend": "nostalgia", "tip": "hashtag", "segment_id": "seg_3", "scor": 95,
                 "de_ce": "...", "idee": "...", "text_pe_ecran": "...", "template": "pov",
                 "hashtags": ["nostalgia", "muzicaromaneasca"], "url": "...", "rank": 4,
                 "concept": { "id": "con_tr_1", "segment_id": "seg_3", "template": "pov", "on_screen_text": "...",
                              "description": "...", "hashtags": [ ... ], "trend": "nostalgia" } } ] }
```
„Randează din trend” = `POST /render` cu `match.concept` și segmentul lui.

## Cadre generate cu AI (Gemini Omni Flash): `POST /ai-shots`, `ai_visuals` / `ai_shot_urls` în `/render`

**Decizie (12 dec.): folosim Gemini Omni Flash** (`VIDEO_AI_PROVIDER=omni`, cheia `GEMINI_API_KEY`). Veo a fost oprit în Gemini API pe 22 oct. 2026 și e în retragere și pe Google Cloud, cu Omni ca înlocuitor; codul pentru Veo rămâne, nefolosit.

Modelul generează cadre video scurte (≈6 s, 9:16, 1080p) din ideea clipului / a trendului și din versuri; randarea le taie **pe beat printre cadrele reale**
(b-roll), iar **fără alte materiale (piesă fără videoclip) tot clipul e din cadre AI**. Prompturile le scrie LLM-ul (în engleză, cu o paletă comună
ca să pară din același clip). Clipul primește eticheta „Conținut generat cu AI” și `ai_generated_background: true`.

**Furnizor (automat):** **Veo** prin Google Cloud dacă e setat `VERTEX_API_KEY` (cheie API din Google Cloud → Credentials, legată de contul de serviciu; merge și când politica organizației interzice cheile JSON) sau `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION` (`us-central1`) și `GOOGLE_CREDENTIALS_JSON` (cheia JSON a unui cont de serviciu cu rolul „Agent Platform User” / `roles/aiplatform.user`) — Veo nu mai merge cu cheia din AI Studio; altfel **Gemini Omni Flash** cu `GEMINI_API_KEY` (testat: 6 s 1080×1920, ~1–2 min / cadru, ~0,10 $/s; cererile simultane sunt refuzate, deci se generează pe rând, cu reîncercări). `VIDEO_AI_PROVIDER=veo|omni` forțează unul. `/health` → `"video_ai": "veo" | "omni" | null`.

**Fluxul recomandat (Railway taie cererile HTTP de peste ~5 min):**
1. `POST /ai-plan` → propunerea (doar LLM, ~30 s): `intelegere`, `cadre` sau `secventa`, `cost_estimat_usd`, `minute_estimate`.
2. `POST /ai-shots` cu `"plan": <propunerea editată>` și `"background": true` → `202 {job_id}`; cererea identică repetată → același job.
3. `GET /ai-shots/jobs/{job_id}` la ~10 s → `running` | `done` (`result` = `{cost_usd, shots}`) | `failed` (`error`). Starea e salvată și în bucket (`ai/jobs/`), deci supraviețuiește unui redeploy după terminare.
4. `/render` cu `ai_shot_urls` + `ai_mode`.

**Trei moduri** (`ai_visuals.mode`): `"mix"` (cadre AI printre materialele voastre), `"only"` (6 cadre, câte unul pe vers, fără repetiții), `"secventa"` (**plan-secvență**: un singur cadru continuu pe tot hook-ul, fără tăieturi — Omni generează ≤15 s + o continuare prin `previous_interaction_id`; testat: 12 s + 9 s → clip complet de 21 s în ~8 min, ~2,20 $).

**Context pentru regizorul AI** (recomandat, în `ai_visuals` sau `/ai-shots`): `"song": {"title", "artist", "versuri": <tot textul>, "tempo_bpm", "kind", "energy"}` și `"trend": {"nume", "format", "idee"}` (de la `/trends`). AI-ul scrie întâi ce a înțeles (poveste, stare, ritm vizual — apare în log), apoi cadrele, cu treceri fără salturi (match cut între cadre).

**Prompturile:** le scrie `gpt-5.4` (`LLM_CREATIVE_MODEL`) ca regizor: **un cadru pe vers** (versul cântat exact în fereastra cadrului, ca metaforă vizuală), cu **varietate verificată în cod** (alt tip de plan, alt loc la fiecare cadru, cel mult un clișeu de tip „stradă udă / mers din spate”), aceeași paletă pentru coerență. Dacă filtrul de siguranță Google blochează un cadru, se reîncearcă automat cu o formulare mai calmă. **În modul „doar AI”, fiecare cadru apare o singură dată** (bucăți de ~dur/n secunde, tăiate pe beat).

**Reguli (în prompt + negative prompt):** fără text în imagine, fără fețe identificabile (oameni doar din spate / siluete / mâini),
fără artistul sau persoane reale, fără voce. Clipurile cu AI nu pleacă automat prin Buffer.

**Variabile:** `GEMINI_API_KEY` (Google AI Studio, cu facturare), `VEO_QUALITY` = `best` (implicit: cel mai nou Veo standard — calitate maximă, ~0,40 $/s ≈ 7 $ / clip cu 3 cadre) | `fast` (~0,15 $/s) | `lite` (~0,05 $/s),
`VEO_MODEL` (forțează un model), `VEO_SECONDS` (6), `VEO_MAX_SHOTS_PER_DAY` (20 — plafon de cost). Per cerere: `"quality"` în `ai_visuals` / `/ai-shots`. Cadrele se păstrează în bucket la
`ai/<track_id>/<hash>.mp4`: același prompt nu se plătește de două ori. `/health` arată `"veo": true|false`.

**Două moduri** (`ai_visuals.mode`, sau `ai_mode` când trimiți `ai_shot_urls`):
- `"mix"` (implicit): cadrele AI tăiate pe beat printre materialele voastre (videoclip / poze); implicit 3 cadre.
- `"only"`: tot clipul din cadre AI, chiar dacă piesa are videoclip (materialele se ignoră); implicit 6 cadre, care spun o mini-poveste în ordine.

**Variante:**
1. **Într-un pas:** `/render` cu `"ai_visuals": {"mode": "mix" | "only", "idea": "<match.idee de la /trends>"}` → generează (~1–2 min / cadru, pe rând) și randează. Atenție la timeout: 3 cadre ≈ 4–6 min, 6 cadre ≈ 8–12 min.
2. **Pre-generat (recomandat):** `POST /ai-shots` (cu `"mode"` și `"n"`) → apoi `/render` cu `"ai_shot_urls": [<link-uri semnate spre shots[].storage_key>]` și `"ai_mode": "mix" | "only"`. Randarea e apoi ~15–25 s.

```json
POST /ai-shots
{ "track_id": "trk_1", "concept": { ... }, "words": [ ... ], "idea": "Before / after ...", "n": 3 }
→ { "model": "veo-...", "cost_usd": 2.7, "ai_generated": true,
    "shots": [ { "storage_key": "ai/trk_1/ab12….mp4", "prompt": "...", "ce_arata": "Picioare desculțe pe asfalt ud la apus", "cached": false } ] }
```
Răspunsul `/render` cu cadre AI are în plus `ai_shots` (ce arată fiecare) și `ai_windows` (secundele în care apar), iar `cost_usd` = estimarea Veo.

## Al doilea motor video: Seedance 2.5 (prin Higgsfield sau fal.ai)

`"engine": "seedance"` la `/ai-plan`, `/ai-shots` (și în `ai_visuals` la `/render`); implicit rămâne Omni (`VIDEO_AI_PROVIDER`).

- **Furnizor:** **Higgsfield** (ales de noi) cu `HIGGSFIELD_KEY` (cheia din console.higgsfield.ai, așa cum e dată: o singură cheie sau „id:secret”; merge și `HIGGSFIELD_API_KEY` + `HIGGSFIELD_API_SECRET`), endpoint-uri `bytedance/seedance-2.5/text-to-video` / `reference-to-video`; rezervă **fal.ai** cu `FAL_KEY`. `SEEDANCE_BACKEND=higgsfield|fal` forțează unul; altfel primul cu cheie (Higgsfield întâi). Rezoluție `SEEDANCE_RESOLUTION` (implicit `720p`). Sunetul generat e oprit, peste clip punem piesa.
- **Artistul în cadre:** `"ref_image_urls": [<poze semnate, max 9>]` → `reference-to-video`: artistul din poze devine personajul principal (doar cu acordul lui). În app: bifa „Artistul în cadre” (primele 3 poze încărcate la materiale). Cache separat (hash-ul referințelor intră în numele modelului).
- **Plan-secvență:** până la 30 s dintr-o singură generare → fără continuare, fără lipituri (`secunde: [22, 0]`).
- **Cost:** ~0,47 $/s la 720p (prețurile fal.ai; la Higgsfield costul exact: `POST https://api.higgsfield.ai/estimate/<endpoint>` cu același corp). Un plan-secvență de 22 s la 720p ≈ 10 $ (Omni 1080p ≈ 2,3 $). Generările eșuate / blocate nu se plătesc.
- Cadrele se generează în paralel (3). `/health` → `"seedance": "higgsfield" | "fal" | null`.

## AI Twin (HeyGen API v3): `POST /teaser-script`, `POST /twin`

Artistul (din poză + vocea clonată) spune un teaser de 15–25 s la cameră, 9:16. **Doar cu acordul artistului** (`consent: true` obligatoriu; pentru demo acordul e primit). Cheia: `HEYGEN_API_KEY`.

1. `POST /teaser-script` `{track_id, song, concept?, idea?, release?, lang: "ro"|"en"|"es"}` → `{titlu_intern, script, de_ce, limba, secunde_estimate}` (doar LLM, cenți; max 60 de cuvinte). Se arată și se editează.
2. `POST /twin` `{track_id, image_url, script, voice_sample_url? | voice_id?, lang, artist, consent: true}` → `{job_id: "twj_…"}`; apoi `GET /jobs/{job_id}` la ~10 s → `result: {storage_key: "twin/<track>/<hash>.mp4", voice_id, cached}`.
   - `image_url`: poză frontală, bine luminată (URL semnat); `voice_sample_url`: mostră curată de voce ~1 min (fără muzică) → clonare instant, `voice_id` păstrat în `twin/voices/` (o singură clonare per mostră).
   - Aceeași poză + script + voce = același fișier, fără cost nou. Dosarul `twin/` nu are regulă RLS → app-ul semnează cu cheia de server (ca la `ai/`).
- `/health` → `"twin": "heygen" | null`.

## Personaje în cadrele AI: `cast` (12 dec., noapte)

`"cast"` la `/ai-plan`, `/ai-shots`: **`oameni`** (implicit) — 1–2 personaje inventate (adulți), cu față și emoții reale, descrise identic în fiecare prompt ca să rămână aceiași, în locuri reale din România, ca un scurtmetraj; metaforele prin acțiuni și obiecte reale, fără efecte abstracte („lumină lichidă”). **`artist`** — artistul din `ref_image_urls` (doar Seedance, cu acordul lui). **`anonim`** — siluete, fără fețe (comportamentul vechi). Planul-secvență cu oameni: max 2 locuri, 3–4 acțiuni, prompturi ≤140 de cuvinte. În app: „Personaje” în panoul „Randează”.
