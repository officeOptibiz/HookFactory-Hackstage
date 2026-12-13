"""Cadre video generate cu Veo (Google Gemini API), din ideea clipului / a trendului și din versuri.

Folosire: b-roll tăiat pe beat printre cadrele reale, scenele cerute de trend („atunci” la before/after)
și clipuri întregi pentru piesele fără videoclip (nelansate).
Reguli: fără text în imagine, fără fețe identificabile / persoane reale / artistul, fără voce; clipul final
primește eticheta „Generat cu AI” și `ai_generated_background: true` (nu pleacă automat prin Buffer).

Variabile: GEMINI_API_KEY (sau GOOGLE_API_KEY), VEO_QUALITY = best (implicit: cel mai nou Veo standard, cea mai bună
calitate) | fast | lite, VEO_MODEL (forțează un model anume), VEO_SECONDS (6), VEO_MAX_SHOTS_PER_DAY (20 = plafon de cost).

Test:  python veo.py "stradă goală la apus, filmată din mers"  → tmp/veo_test.mp4
"""
import hashlib
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = HERE / "tmp" / "veo_usage.json"
SECONDS = int(os.getenv("VEO_SECONDS", "6"))
QUALITY = os.getenv("VEO_QUALITY", "best")           # best (Veo 3.1 standard) | fast | lite
USD_PER_S = {"best": 0.40, "fast": 0.15, "lite": 0.05}  # estimare (prețuri publice, 720p); VEO_USD_PER_S suprascrie
MAX_PER_DAY = int(os.getenv("VEO_MAX_SHOTS_PER_DAY", "20"))
NEGATIVE = ("text, letters, captions, subtitles, watermark, logo, identifiable face, celebrity, close-up of a face, "
            "deformed hands, distorted bodies, cartoon")
STYLE = ("Vertical 9:16 cinematic shot for a music video, shot on 35mm film, shallow depth of field, natural film grain, "
         "slow deliberate camera movement, moody and emotional, no text on screen.")
HUMAN_STYLE = " Realistic people, natural skin texture, subtle genuine facial expressions, real Romanian location."


def key():
    return os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")


def vertex():
    """Veo merge doar prin Google Cloud (Gemini Enterprise Agent Platform / Vertex AI), nu cu cheia din AI Studio.
    Variabile: VERTEX_API_KEY (cheie API din Google Cloud → Credentials, legată de un cont de serviciu cu rolul
    „Agent Platform User”), SAU GOOGLE_CLOUD_PROJECT + GOOGLE_CLOUD_LOCATION + GOOGLE_CREDENTIALS_JSON (cheie JSON)."""
    return bool(os.getenv("VERTEX_API_KEY") or
                (os.getenv("GOOGLE_CLOUD_PROJECT") and os.getenv("GOOGLE_CREDENTIALS_JSON")))


OMNI_MODEL = os.getenv("OMNI_MODEL", "gemini-omni-flash-preview")
OMNI_RES = os.getenv("OMNI_RESOLUTION", "1080p")
OMNI_USD_PER_S = {"360p": 0.023, "720p": 0.07, "1080p": 0.104, "4k": 0.209}


_tl = threading.local()


def use(engine, refs=None):
    """Motorul pentru firul curent (o cerere): omni | seedance | veo | None = implicit. `refs`: poze ale artistului
    (URL-uri semnate) ca referință — doar Seedance (reference-to-video)."""
    _tl.engine = engine if engine in ("omni", "seedance", "veo") else None
    _tl.refs = list(refs or [])[:9] if _tl.engine == "seedance" else []


def _refs():
    return getattr(_tl, "refs", None) or []


def provider():
    """veo (Google Cloud, dacă e configurat) | omni (Gemini Omni Flash, cu cheia din AI Studio) | seedance
    (Seedance 2.5 prin fal.ai, FAL_KEY) | None. `use()` pe cerere sau VIDEO_AI_PROVIDER forțează unul."""
    forced = getattr(_tl, "engine", None) or os.getenv("VIDEO_AI_PROVIDER")
    if forced in ("veo", "omni", "seedance"):
        return forced
    if vertex():
        return "veo"
    if key():
        return "omni"
    return None


def available():
    p = provider()
    if p == "seedance":
        import seedance
        return seedance.available()
    return p is not None


def _omni_client():
    from google import genai
    if "omni" not in _clients:
        _clients["omni"] = genai.Client(api_key=key())
    return _clients["omni"]


def omni_generate(prompt, out, seconds=SECONDS):
    """Un cadru cu Gemini Omni Flash (sincron, ~2 min). Fără sunet în prompt; audio-ul generat e ignorat la randare."""
    import base64
    t0 = time.time()
    it = _omni_client().interactions.create(
        model=OMNI_MODEL, input=prompt + " No dialogue, no music, no voice-over.",
        response_format={"type": "video", "aspect_ratio": "9:16", "duration": f"{int(seconds)}s", "resolution": OMNI_RES})
    data = getattr(getattr(it, "output_video", None), "data", None)
    if not data:
        raise RuntimeError("Omni Flash nu a întors video (posibil filtrat de politica de conținut)")
    Path(out).write_bytes(base64.b64decode(data))
    return {"model": OMNI_MODEL, "seconds": seconds, "elapsed_s": round(time.time() - t0, 1)}


_clients = {}


def _client():
    """Un singur client pe proces (clientul se închide dacă nu-l ținem în viață)."""
    from google import genai
    if "c" not in _clients and os.getenv("VERTEX_API_KEY"):
        # cheie API Google Cloud legată de Vertex AI (modul „express”) — fără cheie JSON de cont de serviciu
        _clients["c"] = genai.Client(vertexai=True, api_key=os.environ["VERTEX_API_KEY"])
    if "c" not in _clients:
        from google.oauth2 import service_account
        info = json.loads(os.environ["GOOGLE_CREDENTIALS_JSON"])
        creds = service_account.Credentials.from_service_account_info(
            info, scopes=["https://www.googleapis.com/auth/cloud-platform"])
        _clients["c"] = genai.Client(vertexai=True, project=os.environ["GOOGLE_CLOUD_PROJECT"],
                                     location=os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1"), credentials=creds)
    return _clients["c"]


# pe Vertex lista de modele nu include modelele Google publicate → încercăm în ordine, primul care merge rămâne
CANDIDATES = {
    "best": ["veo-3.1-generate-001", "veo-3.1-generate-preview", "veo-3.0-generate-001"],
    "fast": ["veo-3.1-fast-generate-001", "veo-3.1-fast-generate-preview", "veo-3.0-fast-generate-001"],
    "lite": ["veo-3.1-lite-generate-001", "veo-3.1-lite-generate-preview", "veo-3.1-fast-generate-001"],
}


_model_cache = {}


def tier(name):
    n = name.lower()
    return "lite" if "lite" in n else "fast" if "fast" in n else "best"


def usd_per_s(name):
    if "seedance" in name:
        import seedance
        return seedance.usd_per_s()
    if "omni" in name:
        return OMNI_USD_PER_S.get(OMNI_RES, 0.104)
    return float(os.getenv("VEO_USD_PER_S") or USD_PER_S[tier(name)])


def model(quality=None):
    """VEO_MODEL sau modelul ales pentru nivelul de calitate (best implicit)."""
    if provider() == "omni":
        return OMNI_MODEL
    if provider() == "seedance":               # în nume intră și referințele → cache separat
        import hashlib as _h
        import seedance
        refs = "|".join(u.split("?")[0] for u in _refs())
        return seedance.MODEL + (f"+ref{_h.sha256(refs.encode()).hexdigest()[:8]}" if refs else "")
    if os.getenv("VEO_MODEL"):
        return os.environ["VEO_MODEL"]
    q = quality or QUALITY
    return _model_cache.get(q) or CANDIDATES[q][0]


def _budget(n):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    st = json.loads(STATE.read_text()) if STATE.exists() else {}
    today = str(date.today())
    used = st.get(today, 0)
    if used + n > MAX_PER_DAY:
        raise RuntimeError(f"limita zilnică de cadre Veo atinsă ({used}/{MAX_PER_DAY}); vezi VEO_MAX_SHOTS_PER_DAY")
    STATE.write_text(json.dumps({today: used + n}))


SHOTS_SYSTEM = """Ești regizorul unui videoclip vertical (TikTok / Reels) pentru o piesă. Gândește ca un director de imagine
premiat, nu ca un generator de stock footage. Scrii câte un prompt în ENGLEZĂ pentru un generator video, pentru fiecare cadru.

ÎNTÂI înțelege piesa (câmpul `intelegere`): din versurile întregi (`piesa.versuri`), tempo, tipul momentului (refren /
strofă / drop) și energie, scrie povestea piesei în 1–2 propoziții, starea emoțională și ritmul vizual potrivit
(tempo lent → mișcări lente, plutitoare; tempo rapid / energie mare → mișcări rapide, schimbări de lumină pe beat).
Dacă primești un `trend`, structura vizuală urmează formatul trendului (ex. „before / after” → contrast clar între prima și a
doua jumătate; POV → camera e privirea personajului). Totul trebuie să se lege de povestea piesei, nu doar de câteva cuvinte.

TRECERI FĂRĂ SALTURI: cadrele se succed ca un singur videoclip. Fiecare cadru se TERMINĂ într-o compoziție, o culoare sau o
mișcare din care următorul POATE CONTINUA (match cut: aceeași formă, aceeași direcție de mișcare, aceeași sursă de lumină,
sau camera intră într-un obiect și iese în locul următor). Scrie în `legatura` cum se leagă de cadrul următor.

Fiecare cadru ilustrează VERSUL cântat exact în momentul lui (îl primești în `momente`), ca METAFORĂ VIZUALĂ concretă și
surprinzătoare — nu ilustrare literală, nu clișeu (evită: om singur în ploaie pe stradă noaptea, fereastră cu picături,
mers pe jos văzut din spate — cel mult o dată în tot clipul).

Varietate OBLIGATORIE între cadre:
- `tip_plan` diferit la fiecare cadru (cadru larg / detaliu / macro / interior / natură / obiect / lumină abstractă / aerian).
- `loc` diferit la fiecare cadru (alt spațiu fizic: ex. bucătărie la 5 dimineața, peron gol, câmp cu ceață, lift, plajă iarna,
  spălătorie automată, acoperiș, pădure, mașină parcată, sală de bal goală…).
- `miscare_camera` variată (travelling lateral, dolly-in lent, cameră fixă, rotație, macro focus pull, plan-secvență din dronă…).
- Ritm emoțional: cadrele urmează versurile, cu o progresie (început → tensiune → final), nu aceeași stare de 6 ori.

Coerență: aceeași `paleta` de culoare și aceeași textură de film la toate cadrele, ca să pară din același videoclip.

Reguli stricte (altfel cadrul e blocat de filtre):
- Fără text, litere, logo-uri. Fără fețe identificabile: oamenii doar de la spate, în siluetă, mâini, picioare, departe, flu.
- Fără artist, fără nume de persoane reale, fără branduri. Fără violență, sânge, arme, alcool, fumat, minori, nuditate.
- Un singur plan continuu, 6 secunde, o acțiune simplă și clară. Descrie concret: subiect, acțiune, loc, lumină, culoare, lentilă, mișcare.
Câmpurile `vers`, `metafora`, `loc`, `ce_arata` sunt în ROMÂNĂ (le vede echipa); doar `prompt` e în engleză."""

# Personajele din cadre: „oameni” (implicit — personaje umane inventate, cu față și emoții, ca un scurtmetraj),
# „artist” (artistul din pozele de referință, doar Seedance, cu acordul lui), „anonim” (siluete, fără fețe).
CAST = ("oameni", "artist", "anonim")
_ANON = "Fără fețe identificabile: oamenii doar de la spate, în siluetă, mâini, picioare, departe, flu."
_HUMAN = """PERSONAJE UMANE (obligatoriu): clipul are 1–2 personaje inventate (adulți, 20–35 de ani), aceleași în toate cadrele,
descrise IDENTIC în fiecare prompt (vârstă, păr, haine, un detaliu memorabil — ex. „a 26-year-old woman with a short dark
bob, oversized beige trench coat, small silver hoop earrings”), ca să pară aceiași oameni. Se văd fețele, cu emoții reale și
subtile (un zâmbet care se stinge, ochi umezi, privire pierdută, râs scurt), gesturi mici și adevărate (își șterge ochii cu
mâneca, ține telefonul și nu scrie, dansează singur în bucătărie, se uită pe geamul tramvaiului). Locuri reale și
recognoscibile din România (bloc cu balcoane, tramvai noaptea, peron de metrou, bucătărie cu gresie veche, Mamaia
extrasezon, pasaj subteran, parcare de mall, acoperiș de bloc). Stil: realism cinematic, ca un scurtmetraj sau un
videoclip filmat cu actori — piele naturală, lumină practică (felinare, neon, ecran de telefon), cameră de mână stabilă.
Metaforele se fac prin ACȚIUNI și obiecte reale (o cană lăsată pentru doi, o geacă uitată pe scaun), nu prin efecte
abstracte („lumină lichidă”, „panglici de lumină”, „siluete din raze”) — acestea sunt interzise. Personajele NU sunt
persoane reale sau celebre și nu seamănă intenționat cu cineva anume."""
_ARTIST = """ARTISTUL ÎN CADRE: personajul principal e persoana din imaginile de referință (artistul, cu acordul lui). În
fiecare prompt scrie „the person from the reference images” și păstrează-i fața, părul și hainele; nu inventa alt chip.
Restul regulilor de la personaje umane (emoții reale, gesturi mici, locuri reale din România, fără efecte abstracte) se aplică."""


def cast_rules(cast):
    cast = cast if cast in CAST else "oameni"
    if cast == "anonim":
        return _ANON
    return "Fețele se văd (vezi PERSONAJE)." + "\n" + (_HUMAN if cast == "oameni" else _HUMAN + "\n" + _ARTIST)


# Scena descrisă de utilizator în modalul de randare (opțional): are prioritate față de idee / concept.
SCENE_RULE = ("\n\nCERERE EXPLICITĂ: `scena_dorita` e scena pe care o vrea utilizatorul. Urmeaz-o fidel — locul, "
              "personajele, acțiunea, atmosfera, momentul zilei; versurile, conceptul și ideea doar o colorează și "
              "dau ritmul emoției, nu o înlocuiesc. Dacă cere ceva ce regulile de mai sus nu permit, păstrează "
              "intenția și adapteaz-o la reguli.")


def _system(base, cast):
    """Promptul regizorului cu regulile de personaje alese (înlocuiește regula „fără fețe”)."""
    s = base.replace(_ANON, cast_rules(cast).split("\n")[0])
    s = s.replace("fără fețe identificabile (doar siluete, mâini, de la spate, departe), fără persoane\nreale",
                  ("fără fețe identificabile (doar siluete, mâini, de la spate, departe), fără persoane\nreale"
                   if cast == "anonim" else "fără persoane reale sau celebre"))
    if cast != "anonim":
        s = s.replace("- Fără artist, fără nume de persoane reale, fără branduri.",
                      "- Fără nume de persoane reale, fără branduri." if cast == "oameni" else "- Fără nume de persoane, fără branduri.")
        s = s.replace("mers pe jos văzut din spate — cel mult o dată în tot clipul).",
                      "mers pe jos văzut din spate — cel mult o dată în tot clipul).\n\n" + "\n".join(cast_rules(cast).split("\n")[1:]))
    return s


_TIP = ["cadru larg", "detaliu", "macro", "interior", "natura", "obiect", "lumina abstracta", "aerian"]
SHOTS_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["intelegere", "paleta", "cadre"],
    "properties": {
        "intelegere": {"type": "object", "additionalProperties": False,
                       "required": ["poveste_piesa", "stare", "ritm_vizual"],
                       "properties": {"poveste_piesa": {"type": "string"}, "stare": {"type": "string"},
                                      "ritm_vizual": {"type": "string"}}},
        "paleta": {"type": "string"},
        "cadre": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["vers", "metafora", "tip_plan", "loc", "miscare_camera", "legatura", "prompt", "ce_arata"],
            "properties": {
                "vers": {"type": "string"}, "metafora": {"type": "string"},
                "tip_plan": {"type": "string", "enum": _TIP}, "loc": {"type": "string"},
                "miscare_camera": {"type": "string"}, "legatura": {"type": "string"},
                "prompt": {"type": "string"}, "ce_arata": {"type": "string"},
            }}},
    },
}
CREATIVE_MODEL = os.getenv("LLM_CREATIVE_MODEL", "gpt-5.4")


def _moments(words, n):
    """Împarte versurile hook-ului în n momente egale ca timp: ce se cântă pe fiecare cadru."""
    if not words:
        return [""] * n
    t0, t1 = words[0]["start_s"], words[-1]["end_s"]
    step = (t1 - t0) / n
    out = []
    for k in range(n):
        a, b = t0 + k * step, t0 + (k + 1) * step
        out.append(" ".join(w["w"] for w in words if a <= (w["start_s"] + w["end_s"]) / 2 < b))
    return out


def shot_prompts(concept, words=None, idea=None, n=3, look_hint=None, only=False, song=None, trend=None, cast="oameni", scene=None):
    """Prompturile (engleză) pentru n cadre, câte unul pe moment din versuri, cu varietate verificată."""
    from llm import chat_json
    moments = _moments(words or [], n)
    user = json.dumps({
        "concept": {k: concept.get(k) for k in ("template", "on_screen_text", "description")},
        "scena_dorita": scene or None,
        "idee_trend": idea,
        "trend": trend,          # ex. {"nume": ..., "format": ..., "idee": ...} de la /trends
        "piesa": {k: v for k, v in (song or {}).items() if v not in (None, "", [])} or None,
        "momente": [{"cadru": k + 1, "vers_cantat": m} for k, m in enumerate(moments)],
        "aspect_videoclip": look_hint or "cinematic, cald, melancolic, lumină de apus și albastru de noapte",
        "numar_cadre": n,
        "mod": ("doar_ai: cadrele compun singure tot clipul, în ordine — o mini-poveste cu început, mijloc și final"
                if only else "mix: b-roll tăiat printre cadrele reale ale artistului (care apare deja în videoclip)"),
    }, ensure_ascii=False)

    def norm(x):
        return " ".join(x.lower().replace(",", " ").split()[:3])

    def check(d):
        c = d["cadre"]
        if len(c) != n:
            return f"Exact {n} cadre."
        tips = [x["tip_plan"] for x in c]
        if len(set(tips)) < min(n, len(_TIP)):
            return f"tip_plan trebuie să difere la fiecare cadru (ai: {tips})."
        locs = [norm(x["loc"]) for x in c]
        if len(set(locs)) < n:
            return f"loc trebuie să fie diferit la fiecare cadru (ai: {[x['loc'] for x in c]})."
        cliche = sum(1 for x in c if any(k in x["prompt"].lower() for k in ("rainy street", "wet street", "walking away", "from behind")))
        if cliche > 1:
            return "Prea multe clișee (stradă udă / mers din spate): cel mult un cadru de acest fel."
        return None
    d = chat_json(_system(SHOTS_SYSTEM, cast) + (SCENE_RULE if scene else ""), user, SHOTS_SCHEMA, name="cadre_ai", check=check, model=CREATIVE_MODEL, retries=3)
    print("regizor AI:", json.dumps(d["intelegere"], ensure_ascii=False), flush=True)
    hs = HUMAN_STYLE if cast != "anonim" else ""
    return [{"prompt": f"{c['prompt'].strip()} Color palette: {d['paleta']}. {STYLE}{hs}",
             "ce_arata": f"{c['ce_arata']} ({c['tip_plan']}, {c['loc']})", "vers": c["vers"],
             "intelegere": d["intelegere"]}
            for c in d["cadre"]]


def generate(prompt, out, seconds=SECONDS, timeout=480, quality=None):
    """Un cadru → `out` (mp4), cu furnizorul activ (Veo sau Omni Flash). Ridică excepție dacă nu iese."""
    if provider() == "omni":
        return omni_generate(prompt, out, seconds)
    if provider() == "seedance":
        import seedance
        return seedance.generate(prompt, out, seconds, ref_urls=_refs() or None)
    client = _client()
    q = quality or QUALITY
    names = [os.environ["VEO_MODEL"]] if os.getenv("VEO_MODEL") else \
        ([_model_cache[q]] if q in _model_cache else CANDIDATES[q])
    cfg = dict(aspect_ratio="9:16", number_of_videos=1, duration_seconds=seconds, negative_prompt=NEGATIVE,
               person_generation="allow_adult")
    op, last, m = None, None, names[0]
    for m in names:
        try:
            op = _start(client, m, prompt, cfg)
            _model_cache[q] = m
            break
        except Exception as e:  # noqa: BLE001
            last = e
            if not any(k in str(e) for k in ("404", "NOT_FOUND", "not found", "does not have access", "PERMISSION")):
                raise
    if op is None:
        raise RuntimeError(f"niciun model Veo disponibil ({', '.join(names)}): {str(last)[:300]}")
    t0 = time.time()
    while not op.done:
        if time.time() - t0 > timeout:
            raise RuntimeError("Veo: timp depășit")
        time.sleep(8)
        op = client.operations.get(op)
    if getattr(op, "error", None):
        raise RuntimeError(f"Veo: {op.error}")
    vids = (op.response.generated_videos if op.response else None) or []
    if not vids:
        raise RuntimeError("Veo nu a întors niciun video (posibil filtrat de politica de conținut)")
    v = vids[0].video
    if getattr(v, "video_bytes", None):
        Path(out).write_bytes(v.video_bytes)
    else:
        client.files.download(file=v)
        v.save(str(out))
    return {"model": m, "seconds": seconds, "elapsed_s": round(time.time() - t0, 1)}


def _start(client, m, prompt, cfg):
    """Pornește generarea; dacă modelul refuză un parametru, reîncearcă fără el."""
    from google.genai import types
    last = None
    for drop in ([], ["person_generation"], ["person_generation", "negative_prompt"],
                 ["person_generation", "negative_prompt", "duration_seconds"]):
        try:
            return client.models.generate_videos(
                model=m, prompt=prompt,
                config=types.GenerateVideosConfig(**{k: v for k, v in cfg.items() if k not in drop}))
        except Exception as e:  # noqa: BLE001
            last = e
            if "INVALID_ARGUMENT" not in str(e) and "400" not in str(e):
                raise
    raise last


def shots(prompts, work_dir, storage=None, track_id="misc", quality=None):
    """Generează (în paralel) sau ia din cache cadrele; întoarce [{path, prompt, storage_key, cached, ...}].
    Cache: bucket `ai/<track>/<hash>.mp4` (același prompt + model = același fișier, fără cost nou)."""
    work_dir = Path(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    m = model(quality)
    items = []
    for p in prompts:
        h = hashlib.sha256(f"{m}|{SECONDS}|{p['prompt']}".encode()).hexdigest()[:16]
        items.append(dict(p, key=f"ai/{track_id}/{h}.mp4", path=work_dir / f"{h}.mp4", cached=False))
    todo = []
    for it in items:
        if storage and storage.exists(it["key"]):
            storage.get(it["key"], it["path"])
            it["cached"] = True
        else:
            todo.append(it)
    if todo:
        _budget(len(todo))

        eng, refs = getattr(_tl, "engine", None), _refs()

        def one(it):
            use(eng, refs)                              # firele din pool nu moștenesc motorul cererii
            try:
                for attempt in range(3):          # limită de rată / supraîncărcare → reîncercăm
                    try:
                        it.update(generate(it["prompt"], it["path"], quality=quality))
                        break
                    except Exception as e:  # noqa: BLE001
                        msg = str(e)
                        if attempt < 2 and any(k in msg for k in ("filtered", "Prohibited Use", "SAFETY", "blocked")):
                            # filtrul de siguranță: reîncercăm o dată cu o formulare mai „liniștită”
                            it["prompt"] = ("Calm, peaceful, artistic scene, no people in frame. " +
                                            it["prompt"].replace("person", "silhouette").replace("hand", "shadow"))
                            continue
                        if attempt == 2 or not any(k in msg for k in ("429", "RESOURCE_EXHAUSTED", "503", "UNAVAILABLE", "overloaded", "rate")):
                            raise
                        time.sleep(20 * (attempt + 1))
                if storage:
                    storage.put(it["path"], it["key"], content_type="video/mp4")
            except Exception as e:  # noqa: BLE001
                it["error"] = str(e)[:300]
                print(f"! cadru AI eșuat: {it['error']}", flush=True)
            return it
        # Omni Flash refuză cererile simultane → una câte una; Veo (Google Cloud) acceptă mai multe
        par = int(os.getenv("VIDEO_AI_PARALLEL") or (1 if provider() == "omni" else 3))
        with ThreadPoolExecutor(max(1, min(par, len(todo)))) as ex:
            list(ex.map(one, todo))
    ok = [it for it in items if it["path"].exists() and not it.get("error")]
    if not ok:
        raise RuntimeError("niciun cadru Veo generat: " + "; ".join(it.get("error", "?") for it in items))
    gen_s = sum(it.get("seconds", 0) for it in items if not it["cached"] and not it.get("error"))
    for it in items:
        it["storage_key"] = it.pop("key") if it in ok else None
    return ok, round(gen_s * usd_per_s(m), 2)


if __name__ == "__main__":
    from dotenv import load_dotenv
    load_dotenv(HERE.parent / ".env")
    print("model:", model())
    out = HERE / "tmp" / "veo_test.mp4"
    out.parent.mkdir(exist_ok=True)
    print(generate(sys.argv[1] + " " + STYLE, out), out)


# ---------------------------------------------------------------------------------------------------------------------
# Plan-secvență: UN singur cadru continuu pe tot hook-ul (fără tăieturi), cu Omni Flash: o generare de până la 15 s +
# o continuare (extension, 3–10 s) legată prin previous_interaction_id. Total ≤ 25 s.

SEQ_SYSTEM = SHOTS_SYSTEM.split("Varietate OBLIGATORIE")[0] + """Acum scrii UN SINGUR PLAN-SECVENȚĂ continuu (fără nicio
tăietură) pe toată durata hook-ului: camera călătorește fluid printr-o lume care se transformă, iar fiecare etapă a drumului
ilustrează versul cântat atunci (vezi `momente`). Tranzițiile se fac în cadru, fără tăieturi: camera trece printr-o ușă,
o oglindă, o fereastră, o lumină; un obiect devine altul; lumina se schimbă de la apus la noapte etc.
Dai două prompturi în ENGLEZĂ: `inceput` (prima parte, `secunde_inceput` s) și `continuare` (partea a doua, care pornește
EXACT de unde se termină prima — scrie-l ca „Continue the same shot: ...”).
Reguli stricte: fără text/litere/logo, fără fețe identificabile (doar siluete, mâini, de la spate, departe), fără persoane
reale, branduri, violență, alcool, fumat, minori, nuditate. Câmpurile în română (`intelegere`, `ce_arata`) le vede echipa."""

SEQ_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["intelegere", "paleta", "inceput", "continuare", "ce_arata"],
    "properties": {
        "intelegere": SHOTS_SCHEMA["properties"]["intelegere"],
        "paleta": {"type": "string"}, "inceput": {"type": "string"}, "continuare": {"type": "string"},
        "ce_arata": {"type": "string"},
    },
}


def sequence_split(dur):
    """(secunde prima generare, secunde continuare); continuarea e 0 dacă hook-ul încape într-o generare.
    Seedance face până la 30 s dintr-o bucată → fără continuare."""
    dur = max(3.0, float(dur))
    if provider() == "seedance":
        return int(min(30, max(4, round(dur + 0.5)))), 0
    if dur <= 15:
        return int(round(dur + 0.5)), 0
    ext = min(10, max(3, int(round(dur - 12 + 0.5))))
    return int(min(15, round(dur + 0.5 - ext))), ext


def sequence_prompt(concept, words, dur, idea=None, look_hint=None, song=None, trend=None, cast="oameni", scene=None):
    from llm import chat_json
    first, ext = sequence_split(dur)
    user = json.dumps({
        "concept": {k: concept.get(k) for k in ("template", "on_screen_text", "description")},
        "scena_dorita": scene or None,
        "idee_trend": idea, "trend": trend,
        "piesa": {k: v for k, v in (song or {}).items() if v not in (None, "", [])} or None,
        "momente": [{"etapa": k + 1, "vers_cantat": m} for k, m in enumerate(_moments(words or [], 4))],
        "aspect_videoclip": look_hint or "cinematic, cald, melancolic, lumină de apus și albastru de noapte",
        "secunde_inceput": first, "secunde_continuare": ext,
    }, ensure_ascii=False)
    seq_sys = _system(SEQ_SYSTEM, cast) + (SCENE_RULE if scene else "")
    if cast != "anonim":                         # plan-secvență cu oameni: un scurtmetraj dintr-o bucată
        seq_sys += ("\nPlan-secvență cu personaje: camera (steadicam) urmărește personajul printr-un loc real, ca un "
                    "scurtmetraj filmat dintr-o bucată; emoția crește de la o etapă la alta prin ce face și ce simte el, "
                    "iar trecerile de loc se fac fizic (iese pe ușă, urcă în tramvai, ajunge pe acoperiș), nu prin efecte. "
                    "Realist pentru durată: cel mult 2 locuri și 3–4 acțiuni simple în total; fiecare prompt (`inceput`, "
                    "`continuare`) are cel mult 140 de cuvinte — un generator video urmează bine puține lucruri clare. "
                    "Nu cita și nu traduce versurile în prompt; arată emoția lor.")

    def check(d):
        if cast == "anonim":
            return None
        long = [k for k in ("inceput", "continuare") if len(d[k].split()) > 160]
        return f"{', '.join(long)}: prea lung (max 140 de cuvinte). Scurtează, păstrează doar esențialul." if long else None
    d = chat_json(seq_sys, user, SEQ_SCHEMA, name="plan_secventa", model=CREATIVE_MODEL, retries=2, check=check)
    print("regizor AI:", json.dumps(d["intelegere"], ensure_ascii=False), flush=True)
    tail = f" Color palette: {d['paleta']}. {STYLE}{HUMAN_STYLE if cast != 'anonim' else ''} One continuous take, no cuts."
    return {"inceput": d["inceput"].strip() + tail, "continuare": d["continuare"].strip() + tail,
            "secunde": [first, ext], "ce_arata": d["ce_arata"], "intelegere": d["intelegere"]}


def omni_sequence(seq, out):
    """Generează planul-secvență (+ continuarea). Întoarce {path, seconds, elapsed_s, mod_continuare}."""
    import base64
    import subprocess
    t0 = time.time()
    first, ext = seq["secunde"]
    fmt = {"type": "video", "aspect_ratio": "9:16", "resolution": OMNI_RES}
    c = _omni_client()
    it1 = c.interactions.create(model=OMNI_MODEL, input=seq["inceput"] + " No dialogue, no music, no voice-over.",
                                response_format={**fmt, "duration": f"{first}s"})
    d1 = getattr(getattr(it1, "output_video", None), "data", None)
    if not d1:
        raise RuntimeError("Omni Flash nu a întors video (posibil filtrat de politica de conținut)")
    out = Path(out)
    p1 = out.with_suffix(".p1.mp4")
    p1.write_bytes(base64.b64decode(d1))
    if not ext:
        p1.replace(out)
        return {"path": out, "seconds": first, "elapsed_s": round(time.time() - t0, 1), "mod_continuare": None}
    it2 = c.interactions.create(model=OMNI_MODEL, previous_interaction_id=it1.id,
                                input=seq["continuare"] + " No dialogue, no music, no voice-over.",
                                response_format={**fmt, "duration": f"{ext}s"})
    d2 = getattr(getattr(it2, "output_video", None), "data", None)
    if not d2:
        print("! continuarea planului-secvență a eșuat; folosim doar prima parte", flush=True)
        p1.replace(out)
        return {"path": out, "seconds": first, "elapsed_s": round(time.time() - t0, 1), "mod_continuare": "esuat"}
    p2 = out.with_suffix(".p2.mp4")
    p2.write_bytes(base64.b64decode(d2))
    from render import probe_duration
    l1, l2 = probe_duration(p1), probe_duration(p2)
    if l2 >= l1 + ext * 0.7:            # Omni a întors tot clipul (prima parte + continuarea)
        p2.replace(out)
        mode = "complet"
    else:                               # a întors doar continuarea: lipim cele două părți
        lst = out.with_suffix(".txt")
        lst.write_text(f"file '{p1.resolve()}'\nfile '{p2.resolve()}'\n")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", str(out)], check=True)
        mode = "lipit"
    print(f"plan-secvență: parte 1 {l1:.1f}s, parte 2 {l2:.1f}s → {mode}", flush=True)
    return {"path": out, "seconds": probe_duration(out), "elapsed_s": round(time.time() - t0, 1), "mod_continuare": mode}


def sequence_shot(seq, work_dir, storage=None, track_id="misc"):
    """Planul-secvență cu cache în bucket (`ai/<track>/seq_<hash>.mp4`). Întoarce ([{path, storage_key, ...}], cost)."""
    work_dir = Path(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    m = model()
    h = hashlib.sha256(f"{m}|{seq['secunde']}|{seq['inceput']}|{seq['continuare']}".encode()).hexdigest()[:16]
    key, path = f"ai/{track_id}/seq_{h}.mp4", work_dir / f"seq_{h}.mp4"
    if storage and storage.exists(key):
        storage.get(key, path)
        return [{"path": path, "storage_key": key, "ce_arata": seq["ce_arata"], "cached": True}], 0.0
    if provider() == "seedance":             # o singură generare de până la 30 s
        import seedance
        prompt = seq["inceput"] + (" Then, in the same continuous take: " + seq["continuare"]
                                   if seq["secunde"][1] == 0 and seq.get("continuare") else "")
        info = seedance.generate(prompt, path, seconds=sum(seq["secunde"]), ref_urls=_refs() or None)
        info["mod_continuare"] = None
    else:
        info = omni_sequence(seq, path)
    if storage:
        storage.put(path, key, content_type="video/mp4")
    cost = round(sum(seq["secunde"]) * usd_per_s(m), 2)
    print(f"plan-secvență gata în {info['elapsed_s']}s ({info['seconds']:.1f}s video, {info['mod_continuare']}), ~{cost} $", flush=True)
    return [{"path": path, "storage_key": key, "ce_arata": seq["ce_arata"], "cached": False}], cost


def estimate(mode, n=3, seconds=None):
    """Cost și timp estimate, înainte de generare (pentru ecranul „Propunere AI”)."""
    rate = usd_per_s(OMNI_MODEL if provider() == "omni" else model())
    if mode == "secventa":
        sec = sum(seconds or [12, 9])
        return {"cost_estimat_usd": round(sec * rate, 2), "motor": provider(),
                "minute_estimate": [3, 7] if provider() == "seedance" else [6, 10]}
    return {"cost_estimat_usd": round(n * SECONDS * rate, 2), "minute_estimate": [round(n * 1.2), round(n * 2.3)]}
