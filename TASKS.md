# Hook Factory — task-uri (sincronizare A / B)

> **Cum folosim fișierul:** fiecare își bifează task-urile (`[x]`) și face commit pe `main` la sincronizările de 10 min (12, 14, 16, 18, 20, 22).
> **A** = worker media / AI (`/worker`) · **B** = aplicație / orchestrare / securitate (`/app`, `/n8n`).
> Ultima actualizare: sâmbătă 12 dec., ~17:10 (A).

## Termene

| Ora | Ce |
|---|---|
| **19:00** | **draft** — tag `draft-h10` pe `main`, flux cap-coadă pe piesa de demo |
| 23:00 | fără funcții noi după ora asta, doar ce e planificat |
| 05:00–08:30 | împreună: clipuri pre-generate, video de rezervă, pitch 4 min + variantă 60 s, 3 repetiții |
| **08:30** | cod înghețat, tag final |
| **09:30** | link trimis (repo + prototip + video); verificat din incognito |

## Sincronizare 17:10 (A → B)

**Am verificat codul tău contra worker-ului:** `/render` cu `style`, `/revise` (cu `track_words` + `track_duration_s`), `/watermark`, `/detect` (cu `candidates`) — toate se potrivesc cu ce așteaptă worker-ul. 👍

**Până la draft (19:00)**
1. **18:00 — test cap-coadă împreună** pe app-ul live, pe „Din trecut” (re-analizată, vezi mai jos): analiză → randare cu un stil ales → aprobare pe telefon → „Refă cu comentariul” → Buffer → preview cu watermark → detectare din fragment.
2. **B:** re-analizează „Din trecut” în app (hook-urile noi nu mai taie refrenul) înainte de test.
3. **B (dacă e timp):** secțiunea „Trenduri” (`/trends` merge pe date reale din RO, vezi `worker/README.md`). Altfel trece după draft.
4. **18:45 — înghețăm ce intră în draft; 19:00 tag `draft-h10` pe `main`** (îl pune A după merge-ul lui B).

**După draft (19:00–23:00) — propunere**
- **A:** fundaluri **Veo** din ideile de trend (doar fundaluri, fără fața / vocea artistului, eticheta AI obligatorie, pre-generate pentru demo) — cere cheie Google cu facturare (Răzvan). + watermark mai rapid pe Railway (acum 25–55 s / piesă; app-ul are timeout 110 s, încape, dar la limită pe prima cerere).
- **B:** QR pentru jurat, `kind` + `reason` pe hook și hook-ul pe forma de undă, eticheta AI / costul per clip, mutarea app-ului în **EU West** (acum e în `sfo`).
- **Amândoi:** pitch-ul (4 slide-uri + demo 60 s / 4 min).

**Nou de la A: cadre AI cu Gemini Omni Flash** — gata și testat în worker (cheia e pe Railway): b-roll generat din ideea trendului / versuri, tăiat pe beat printre cadrele reale; piesă fără videoclip → clip întreg din cadre AI; eticheta „Conținut generat cu AI” pe clip. Detalii: `worker/README.md` → „Cadre generate cu AI”.
- [x] **Răzvan:** `GEMINI_API_KEY` pe Railway (worker). Decizie: **Omni Flash**, nu Veo (Veo e retras din Gemini API și în retragere pe Google Cloud). ~1–2 min și ~0,62 $ / cadru de 6 s; la demo folosim cadre pre-generate.
- [x] **B (Mihnea)** *(gata: „Imagine” pe pagina piesei; 2 pași `/ai-shots` → `/render` cu `ai_shot_urls` + `ai_mode`, stare „Se generează cadrele AI…” pe clip și pe buton; cadrele se păstrează pe clip (`clips.ai_shots`) și se refolosesc la „Refă cu comentariul”; eticheta AI + costul estimat pe clip și la aprobare; clipurile cu AI sunt blocate în Buffer, cu „Descarcă mp4” pentru postare manuală; max 4 concepte „mix” / 2 „doar AI” pe cerere, din cauza plafonului de 20 cadre/zi; `idea` din Trenduri e acceptată de rută, se leagă când există secțiunea Trenduri)*: la randare, alegere „Imagine”: **Videoclip** (ca acum) · **Videoclip + cadre AI** (`mode: "mix"`) · **Doar AI** (`mode: "only"`, și pentru piese fără videoclip). Generarea durează minute → recomandat în 2 pași: `POST /ai-shots` (job în fundal, cu stare „se generează cadrele AI…”) → `/render` cu `ai_shot_urls` + `ai_mode`. Vechiul punct: comutator „Cadre AI” → `/render` cu `ai_visuals: {n: 3, idea}` (idea = ideea trendului, dacă vine din Trenduri); pe clip: eticheta AI (`ai_generated_background`) + costul; clipurile cu AI nu intră automat în Buffer.

**Lock-in (Răzvan, 17:50):** provocarea aleasă = **Jackpot – „Automated content for artists”** (sau Content & Production, dacă formularul nu are Jackpot). Descrierea trimisă promite publicare pe **TikTok, Instagram și YouTube Shorts**.
- [x] **Mihnea** *(gata în cod: Instagram pleacă ca **Reel**, opțional și în grila profilului; bifabil alături de TikTok / YouTube Shorts; de testat cu un clip aprobat)*: canal **Instagram** în Buffer (pe lângă TikTok și YouTube Shorts), testat cu un clip aprobat.
- Regulament: predare până duminică **10:00** (prototip + repo + video); jurizare Impact 30 / Funcționalitate 25 / Originalitate 20 / Aplicabilitate 15 / Prezentare 10; conținutul AI etichetat + lista tool-urilor AI la predare (art. 5.2, 9.2).

**De decis acum** (5 min, la sincronizare): AI Twin (HeyGen) — da / nu · template „fragment din videoclip” — da / nu · Veo după draft — da / nu.

## Decizii de luat acum (A + B)

- [x] **Trenduri TikTok** — făcut (A): `POST /trends`, Apify `automation-lab/tiktok-trends-scraper`, date reale RO. ~~Propunere inițială~~: top hashtag-uri / sunete pe România printr-un furnizor terț (Apify, date publice din TikTok Creative Center), salvate o dată pe zi + catalog de formate (POV, tranziție pe drop, lip-sync…) → AI-ul potrivește fiecare hook cu 2–3 trenduri, cu scor și explicație. Pitch: „în producție trecem pe API-ul oficial TikTok, aprobare în câteva săptămâni”. Cost ~câțiva $, ~1,5–2 h (A) + afișare în app (B). Contract: câmp nou opțional `trends` pe hook.
- [x] **Buffer și Scurgeri readuse în app** (`/buffer`, `/leaks`) ca machetă cu date exemplu (banner „Date exemplu”, date în `app/src/lib/placeholder.ts`). Se leagă azi: contul Buffer (B) și detecția watermark (A).
- [x] **Buffer legat (B)**: `/buffer` arată canalele și coada reală din Buffer (TikTok `optibizhackstage`); clipurile APPROVED se trimit din app (coadă / dată anume / acum) → SCHEDULED în jurnal. Metricile și Scurgeri rămân date exemplu.
- [ ] **AI Twin (HeyGen)**: îl facem? Cere cont HeyGen cu API (plătit) și **consimțământul artiștilor** (video de consimțământ). Fără el: avatar stoc + explicație pe scenă.
- [ ] **Template nou „fragment din videoclip”**: modificare de contract (`template`). Merită, sau rămânem la 3 template-uri?
- [ ] Juriul include **The Motans**, iar piesa de demo e a lor → de folosit în pitch (atenție la ton: e piesa lor, clipurile trebuie să arate bine).

## Gata ✅

- [x] Contracte, fixtures, structura repo (A+B)
- [x] **A** — analiză: librosa + transcriere OpenAI (whisper-1 + gpt-4o-transcribe) + corectare versuri cu LLM; versurile oficiale au prioritate
- [x] **A** — hook-uri pe tipuri (refren / drop / strofă), alese și explicate de LLM; câmp `kind` în contract
- [x] **A** — 3 concepte / hook (karaoke, POV, montaj), JSON validat după schemă
- [x] **A** — randare 9:16 cu subtitrări pe cuvânt, videoclipul oficial ca fundal sincronizat, fonturi incluse (Poppins / Anton)
- [x] **A** — worker pe **Railway** (Docker), adresă fixă, Supabase Storage; Mac + `cloudflared` ca rezervă
- [x] **B** — app Next.js: auth, încărcare în stocare privată, pagina piesei, randare prin worker, materiale artist, grilă de clipuri
- [x] **B** — aprobare pe telefon prin magic link, jurnal de aprobări
- [x] **A+B** — **flux cap-coadă verificat** pe „Din Trecut”: încărcare → analiză → 9 clipuri → aprobare de pe telefon
- [x] Railway: `WORKER_URL` + `SUPABASE_SECRET_KEY` setate pe serviciul app
- [x] **B** — app doar cu date reale: scoase mock-urile, piesa demo din Supabase (migrarea `remove_demo`) și costurile AI afișate
- [x] **B** — sesiune: logo-ul nu mai „delogează”; deconectare automată după 1 h de inactivitate
- [x] **B** — stări blocante: randarea / analiza nu mai pot fi pornite de două ori (nici după refresh), re-randarea cere confirmare; randările blocate > 20 min nu mai blochează
- [x] **B** — „Clipuri randate” pe pagina piesei + `/clips` (grilă pe piese) → `/clips/[id]` (grilă de randări cu player)
- [x] **B** — aprobare pe telefon în casetă 9:16; în „Aprobări” coada e pe piese, link-ul de jurat e pentru piesa afișată
- [x] **B** — **Buffer legat**: `/buffer` arată canalele (TikTok + YouTube Shorts) și coada reală; clipul APPROVED se trimite din app (coadă / dată anume / acum), cu descriere și tag-uri opționale → SCHEDULED în jurnal. **Testat: clipul a ajuns pe TikTok.**

## A — de făcut

**Până la draft (19:00)**
- [x] Randare mai bună: cuvântul cântat cu „pop” + casetă, zoom pe beat la montaj, bară de progres, zone sigure TikTok/Reels, stil mai distinct pe template
- [x] Concepte mai bune: text de ecran scurt și natural în română, fără emoji, call-to-action în descriere
- [x] Trenduri TikTok: integrare Apify + catalog de formate + potrivire cu AI + `trends` în contract
- [x] Clipuri de demo pre-generate, verificate cadru cu cadru
- [x] README: lista librăriilor și a tool-urilor AI, ce e generat de AI (pentru predare)
- [ ] Tag `draft-h10` la 19:00 (cu B)

**19:00–23:00**
- [x] Watermark audio per destinatar: `POST /watermark` + `POST /detect` (AudioSeal sau alternativă) — doar dacă B readuce pagina de detectare
- [ ] ~~Demucs~~ — renunțăm (nu e nevoie: transcrierea merge bine fără, iar pe Railway nu avem GPU)
- [ ] (dacă decidem) endpoint pentru scriptul teaserului AI Twin (`POST /teaser-script`)

**02:00–05:00**
- [ ] Variații din CSV cu metrici simulate (spunem deschis că sunt simulate)
- [ ] Fundaluri Veo 3 Fast (limită de cost în cod, ~$0.80 / fundal)

## B — de făcut

**Probleme găsite la testul de azi** (de la A)
- [x] Pagina de aprobare pe telefon: clipul 9:16 e afișat într-o casetă aproape pătrată → se vede doar mijlocul (textul de sus și versurile pot ieși din cadru). Caseta ar trebui să fie 9:16.
- [x] „Aprobări”: butonul „Link de aprobare pentru jurat” face linkul pentru piesa primului clip din coadă (coada amestecă piesele). Probabil rezolvat odată cu scoaterea demo-ului — de verificat.
- [x] De confirmat că migrarea `remove_demo` a șters și clipurile demo `clp_demo01–03` (nu au fișier video).

**Noi de la A (12 dec., ~15:45)**
- [x] **Stil per clip** *(B, gata: pe pagina piesei „Aspect text la randare” — versuri pe cuvânt / frază / fără, text mare / mic, culoare, font, poziție, bară, zoom, titlu; `clips.style jsonb`; re-randarea fără alegere nouă păstrează stilul ultimei randări a conceptului)*: worker-ul acceptă `style` opțional în `/render` (versuri da/nu, mărime text, culori, font, poziție, bară de progres, zoom) — tabelul în `worker/README.md`. În app: câteva opțiuni la randare / re-randare (ex. „fără versuri”, „text mare”, culoare) + coloană `style jsonb` pe `clips`, ca re-randarea să păstreze setările.
- [x] **POV implicit fără versuri** (doar caseta POV) — de știut la demo.
- [ ] Hook-urile pot avea acum până la ~26 s (refrenul nu mai e tăiat la jumătatea versului) — piesele analizate înainte trebuie re-analizate.
- [x] **A**: `POST /revise` — comentariu → modificări (concept / template / stil / tăiere) → randare nouă. Detalii în `worker/README.md`.
- [x] **B** *(gata: buton pe birou și pe telefon; `POST /api/clips/:id/revise` → `start_revision` / `finish_revision` în DB; clipul nou intră în coadă cu legătura la cel vechi; rezumatul apare în jurnal ca „REVIZIE AI”; la `changed: false` se arată ce nu se poate și nu rămâne niciun clip)*: buton „Refă cu comentariul” (la Respinge / Aprobă cu comentariu, și pe pagina de telefon) → `POST /revise` cu datele clipului + `track_words` din analiză → clip nou în `PENDING_APPROVAL`, legat de cel vechi (`revision_of`); `revision.summary` în jurnal; dacă `changed: false`, se afișează `unsupported`. DB: `clips.revision_of`, `clips.feedback`, `clips.style jsonb`.
- [x] Serviciul app e în US West, Supabase în EU → mutat app-ul în EU West (Railway → Settings → Region) = pagini mai rapide. *(B, mutat)*

- [x] **A**: `POST /watermark` + `POST /detect` (watermark audio per destinatar, rezistă la MP3/AAC și fragmente de 10–15 s). Detalii în `worker/README.md`.
- [x] **B** *(gata: `/leaks` — preview cu watermark per destinatar + detectare din fișierul găsit)*: pagina Scurgeri pe date reale: buton „Trimite preview” (destinatar) → `/watermark` → rând în `watermarks` + link semnat; upload fișier găsit → `/detect` cu `candidates` = toate `message_bits` ale piesei → arată destinatarul.

- [x] **A**: clipurile de demo pre-generate + kitul de test pentru scurgeri, în bucket (lista în `worker/README.md` → „Materiale de demo”). README-ul principal: lista completă de tool-uri AI, librării, licențe.
- [x] ~~**B**: rândurile de test în `watermarks`~~ — nu mai e nevoie: pagina Scurgeri creează preview-urile direct din app. La demo: creăm 2–3 preview-uri live, tăiem 15 s din unul și îl urcăm. (Kitul din bucket rămâne ca rezervă.) (valorile sunt în `worker/README.md`), ca pagina Scurgeri să arate destinatarul.

- [x] **A**: `POST /trends` — trenduri TikTok (Apify) + potrivire AI pe hook-uri, cu concept gata de randat. Detalii în `worker/README.md`.
- [x] **Răzvan**: `APIFY_TOKEN` pe Railway (worker) — trenduri reale din RO, testat.
- [x] **B** *(gata: secțiunea „Trenduri TikTok · România” pe pagina piesei — „Caută trenduri” / „Reîmprospătează” (~0,40 $), rezultatul se păstrează pe piesă (`tracks.trends`); carduri cu trendul, scor, hook, idee, de ce; „Randează din trend” → concept nou (`concepts.trend`) → randare cu „Imagine” / „Aspect text” și `idea` pentru cadrele AI; „exemplu” dacă `source == "example"`; top trenduri RO)*: secțiune „Trenduri” în workspace-ul piesei: carduri cu trendul, de ce se potrivește, ideea + buton „Randează din trend” (`/render` cu `match.concept`); eticheta „exemplu” dacă `source == "example"`. Eventual `APIFY_TOKEN` în `.env.example` (de anunțat).

**Din plan**
- [ ] Afișare `kind` (Refren / Drop / Strofă) și `reason` pe hook; hook-ul pe forma de undă
- [x] QR spre pagina de aprobare (pentru jurat, la demo) *(B: la „Link de aprobare” apare și codul QR, generat local în browser — tokenul nu pleacă la vreun serviciu de QR; click pe cod / „QR mare” = ecran complet pentru proiector)*
- [x] **B** — **panoul „Randează”** pe pagina piesei: un singur loc pentru alegeri, deschis din butonul mare, de pe concept și de pe trend: 1) ce randezi (toate / bifate / din trend) · 2) imagine (videoclip / + cadre AI / doar AI) · 3) aspect text (ca la ultima randare / implicit / personalizat) · 4) rezumat cu nr. clipuri, timp și cost estimat, cu plafonul AI arătat înainte. Plus „Re-randează (același aspect)” rapid. Setările „Imagine” / „Aspect text” de pe pagină au dispărut.
- [x] **B** — stare **Lansat / Nelansat** reală (`tracks.released`): bifă „Piesa e deja lansată” la încărcare + pe pagina piesei pastila cu buton „Marchează lansată / nelansată” (doar proprietarul, cu confirmare); filtrele din lista de piese o folosesc deja
- [ ] Eticheta AI și costul per clip afișate (scoase în `0310c37` — de decis dacă revin)
- [x] Buffer: clipul aprobat intră în coada contului de test (TikTok `optibizhackstage` + YouTube Shorts `Optibiz`, unul sau ambele deodată), cu descriere / tag-uri / titlu YouTube opționale
- [x] **Pagina de scurgeri legată (B)**: `/leaks` creează preview-uri mp3 cu watermark per destinatar (worker `/watermark` → `add_watermark` în DB → link 24 h) și detectează din fișierul găsit (worker `/detect` cu toate watermark-urile ca candidați → destinatarul). Fără date exemplu.
- [ ] (dacă decidem) Afișare trenduri pe hook
- [ ] (dacă decidem) Workflow n8n → HeyGen pentru AI Twin; export în `/n8n`
- [ ] Pitch: 4 slide-uri + demo 60 s / 4 min, răspunsuri pentru întrebări (drepturi, cost, scalare, om vs. AI)

## ✅ Cadre AI în aplicație — gata (Răzvan, 12 dec. ~21:00)

**De ce a eșuat randarea „Doar AI” pe `trk_1a1203da`:** worker-ul a generat toate cele 6 cadre (340 s, ~3,70 $, sunt în bucket), dar **Railway taie cererile HTTP care durează peste ~5 min** → aplicația a primit 502 fără corp → „worker /ai-shots 502: fără cadre”. Orice generare de peste ~5 min (6 cadre, plan-secvență) va eșua la fel cât timp aplicația așteaptă pe aceeași conexiune.

1. [x] **Job în fundal în loc de cerere lungă** (`app/src/app/api/tracks/[id]/render/route.ts`, la `fetch(`${worker}/ai-shots`)`):
   - trimite același corp + `"background": true` → răspunde imediat `{job_id, status: "running"}`;
   - apoi `GET /ai-shots/jobs/{job_id}` la ~10 s până la `status: "done"` (→ `result` = exact ce întorcea `/ai-shots` înainte: `{cost_usd, shots: [{storage_key, ce_arata}]}`) sau `"failed"` (→ `error`);
   - limită totală ~20 min; `404` = worker repornit în timpul generării → trimite din nou `/ai-shots` (aceeași cerere repetată primește același job, fără cost dublu, cât timp rulează sau în ultima oră).
2. [x] **A treia opțiune de imagine: „Plan-secvență AI”** (`mode: "secventa"`) — **asta voia Răzvan**: un singur cadru continuu pe tot hook-ul, fără tăieturi (~21 s, ~2,20 $, 6–10 min). În `ImagePicker.tsx` / `style-store.ts` / `AI_SHOTS` (`secventa: 1`), în `start_render` (`p_ai_mode`) și în `ClipGrid` (eticheta „AI · secvență”). La `/ai-shots` trimite `mode: "secventa"` + `duration_s` (= `end_s − start_s` al hook-ului); la `/render`: `ai_shot_urls: [url-ul singurului cadru]`, `ai_mode: "secventa"`. Exemplu: `worker/out/secventa_pov.mp4`. Recomandat ca opțiune implicită pentru „AI”.
3. [x] **Context pentru regizorul AI (LLM)** — la `/ai-shots` (și `/ai-plan`) trimite și:
   - `song`: `{"title", "artist", "versuri": <toate versurile din analysis.words, unite>, "tempo_bpm": analysis.tempo_bpm, "kind": seg.kind, "energy": seg.features.energy}`;
   - `trend` (când randezi din secțiunea Trenduri): `{"nume", "format", "idee"}` din match-ul ales.
   Cu ele, AI-ul înțelege întâi piesa (poveste, stare, ritm vizual), apoi scrie cadrele: câte unul pe vers, cu treceri fără salturi.
4. [x] **Propunerea AI înainte de cost** — `POST /ai-plan` (același corp ca `/ai-shots`, fără `background`; ~20–40 s, cenți) → `{mode, intelegere: {poveste_piesa, stare, ritm_vizual}, cadre: [{vers, ce_arata, prompt}] | secventa: {inceput, continuare, secunde, ce_arata}, cost_estimat_usd, minute_estimate: [min, max]}`. Ecran „Propunere AI”: arată ce a înțeles + cadrele (editabile: `prompt` / `ce_arata`, șterge / reordonează) + costul → buton „Generează (≈ X $)” → `/ai-shots` cu `"plan": {"cadre": [...]}` sau `{"secventa": {...}}` + `"background": true` → se generează EXACT propunerea editată.
5. [ ] **Recuperare `trk_1a1203da`:** cele 6 cadre deja plătite sunt în bucket (`ai/trk_1a1203da/`); Răzvan / A poate randa clipul din ele dacă e nevoie.

Tot gata: ștergerea clipurilor eșuate (pe clip și „Șterge eșuatele”, doar proprietarul), cadrele AI semnate cu cheia de server, redirect de login reparat.

Notă: `/render` cu `ai_visuals` (generare + randare într-un singur apel) are aceeași problemă de 5 min → folosiți doar fluxul în 2 pași (`/ai-shots` job → `/render` cu `ai_shot_urls`).

## Control mai mare înainte de randare (cerut de Răzvan, 12 dec.)

Principiu: utilizatorul vede și modifică totul **înainte** să consume credite (cadre AI) sau timp de randare.

1. **Hook-ul ajustabil pe waveform** — mânere de tras pentru început / sfârșit pe forma de undă (snap pe beat și pe începutul unui vers), lungime 6–30 s.
   - [x] **B (Mihnea)** *(gata: forma de undă reală (decodată din piesă în browser) cu mânere verzi pe hook-ul selectat, lipire pe beat / început de vers, 6–30 s, ← → pe mâner = 0,1 s; „Salvează hook-ul” → `tracks.hook_edits`; randarea, „Refă cu comentariul” și trendurile folosesc tăietura salvată, cu versurile recalculate din `analysis.words`; „Revino la tăietura din analiză”)*: mânere pe waveform + snap; la `/render` trimite `segment.start_s/end_s` noi + `words` tăiate din `track_words`.
   - [x] ~~**A:** endpoint `POST /snap` (opțional)~~ — nu mai e nevoie, lipirea pe beat / vers se face în browser: primește start/end aproximative → întoarce cele mai apropiate beat-uri / începuturi de vers.
2. **Ascultare înainte de randare** — buton ▶ care redă exact bucata selectată, ca să nu fie tăieturi greșite cu câteva secunde.
   - [x] **B** *(gata: „▶ Ascultă” redă exact bucata selectată, cu cursor pe forma de undă, se oprește singur la sfârșit)*: player audio pe interval (`currentTime = start`, oprire la `end`), din fișierul piesei; fără worker.
3. **Textul pe ecran: sugerat de AI, editabil** — unde apare (sus / mijloc / jos, momentul) și ce scrie (header + versuri / fraze cheie).
   - [ ] *(amânat după 23:00 — nu intră în demo)* **A:** `POST /text-plan` → `{header, cues: [{start_s, end_s, text, position}]}` din concept + versuri; `/render` acceptă `text_cues` care le înlocuiesc pe cele automate.
   - [ ] **B:** editor de text pe cronologie (modificare text, mutare, ștergere) + previzualizare cu poza / cadrul de fundal.
4. **Cadre AI: propunerea întâi, generarea după** — înainte de orice cost: regizorul AI arată ce a înțeles din piesă (poveste, stare, ritm), lista de cadre (vers → ce arată, loc, tip de plan) sau planul-secvență, plus costul și timpul estimate.
   - [x] **A:** `POST /ai-plan` (fără cost la Omni, doar LLM) → `{intelegere, cadre[{vers, ce_arata, prompt}], cost_estimat_usd, minute_estimate}`; `/ai-shots` acceptă planul editat (`prompts`) și generează exact acele cadre.
   - [x] **B** *(făcut de Răzvan: în panoul „Randează”, cu „Plan-secvență AI” implicit când nu există videoclip)*: ecran „Propunere AI”: utilizatorul editează / șterge / reordonează cadrele, alege mod (mix / doar AI / plan-secvență), vede costul → buton „Generează (≈3,70 $)”.

## Infrastructură (de știut)

| Ce | Unde |
|---|---|
| App | https://hookfactory-hackstage-production.up.railway.app (serviciul `HookFactory-Hackstage`, proiect Railway `bountiful-respect`) |
| Worker | https://worker-production-cd6a757f.up.railway.app (serviciul `worker`, Bearer `WORKER_TOKEN`) — detalii în [`worker/README.md`](worker/README.md) |
| Stocare | Supabase Storage, bucket privat `hookfactory-private` (`tracks/ assets/ clips/ previews/`) |
| Rezervă worker | Mac A + `cloudflared` → se schimbă doar `WORKER_URL` |
| Secrete | doar în `.env` (local) și în Railway → Variables; niciodată în repo sau în chat |
