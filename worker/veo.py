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


def provider():
    """veo (Google Cloud, dacă e configurat) | omni (Gemini Omni Flash, cu cheia din AI Studio) | None.
    VIDEO_AI_PROVIDER=veo|omni forțează unul."""
    forced = os.getenv("VIDEO_AI_PROVIDER")
    if forced in ("veo", "omni"):
        return forced
    if vertex():
        return "veo"
    if key():
        return "omni"
    return None


def available():
    return provider() is not None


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
    if "omni" in name:
        return OMNI_USD_PER_S.get(OMNI_RES, 0.104)
    return float(os.getenv("VEO_USD_PER_S") or USD_PER_S[tier(name)])


def model(quality=None):
    """VEO_MODEL sau modelul ales pentru nivelul de calitate (best implicit)."""
    if provider() == "omni":
        return OMNI_MODEL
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


SHOTS_SYSTEM = """Ești director de imagine pentru clipuri verticale (TikTok / Reels) ale unei piese.
Scrii prompturi în ENGLEZĂ pentru un generator video (Veo), câte unul pe cadru, pentru b-roll care se taie pe beat
printre cadrele reale ale artistului (sau compune singur clipul, dacă piesa nu are videoclip).
Reguli stricte:
- Fiecare cadru: un singur plan, 4–8 s, o acțiune simplă, cameră care se mișcă lent. Descrie locul, lumina, culorile, mișcarea.
- Fără text, litere, logo-uri în imagine. Fără fețe identificabile: oameni doar de la spate, în siluetă, mâini, pași, departe.
- Nu descrie artistul și nu folosi nume de persoane reale.
- Metafore vizuale ale versurilor și ale ideii (ex. „pașii te duc tot acolo” → pași pe asfalt ud, noaptea, aceeași stradă).
- Paletă comună între cadre (dată în `paleta`), ca să pară din același clip.
- Cadrele diferă între ele (loc / încadrare), dar spun aceeași poveste."""

SHOTS_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["paleta", "cadre"],
    "properties": {
        "paleta": {"type": "string"},
        "cadre": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["prompt", "ce_arata"],
            "properties": {"prompt": {"type": "string"}, "ce_arata": {"type": "string"}}}},
    },
}


def shot_prompts(concept, words=None, idea=None, n=3, look_hint=None, only=False):
    """Prompturile Veo (engleză) pentru n cadre + o descriere scurtă în română pentru fiecare."""
    from llm import chat_json
    user = json.dumps({
        "concept": {k: concept.get(k) for k in ("template", "on_screen_text", "description")},
        "idee_trend": idea, "versuri": " ".join(w["w"] for w in (words or []))[:500],
        "aspect_videoclip": look_hint or "videoclip cinematic, apus portocaliu cald, interioare întunecate, ton melancolic",
        "numar_cadre": n,
        "mod": ("doar_ai: cadrele compun singure tot clipul, în ordine — o mini-poveste cu început, mijloc și final, "
                "fără să se repete" if only else "mix: b-roll tăiat printre cadrele reale ale artistului"),
    }, ensure_ascii=False)

    def check(d):
        return None if len(d["cadre"]) == n else f"Exact {n} cadre."
    d = chat_json(SHOTS_SYSTEM, user, SHOTS_SCHEMA, name="cadre_veo", check=check)
    return [{"prompt": f"{c['prompt'].strip()} Color palette: {d['paleta']}. {STYLE}", "ce_arata": c["ce_arata"]}
            for c in d["cadre"]]


def generate(prompt, out, seconds=SECONDS, timeout=480, quality=None):
    """Un cadru → `out` (mp4), cu furnizorul activ (Veo sau Omni Flash). Ridică excepție dacă nu iese."""
    if provider() == "omni":
        return omni_generate(prompt, out, seconds)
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

        def one(it):
            try:
                for attempt in range(3):          # limită de rată / supraîncărcare → reîncercăm
                    try:
                        it.update(generate(it["prompt"], it["path"], quality=quality))
                        break
                    except Exception as e:  # noqa: BLE001
                        if attempt == 2 or not any(k in str(e) for k in ("429", "RESOURCE_EXHAUSTED", "503", "UNAVAILABLE", "overloaded", "rate")):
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
