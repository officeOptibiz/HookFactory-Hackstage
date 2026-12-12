"""AI Twin: artistul (din poză + vocea clonată) vorbește la cameră — teaser de lansare 9:16, prin HeyGen API v3.

Doar cu acordul artistului (pentru demo: acord primit). HeyGen: avatar din poză (Avatar IV), clonare instant de
voce dintr-o mostră de ~1 min. Scriptul îl scrie LLM-ul din piesă + concept și poate fi editat înainte de cost.

Variabile: HEYGEN_API_KEY (obligatoriu), HEYGEN_VOICE_ID (opțional: voce de rezervă fără clonare),
HEYGEN_RESOLUTION (720p | 1080p implicit).
"""
import hashlib
import json
import os
import time
from pathlib import Path

import requests

API = "https://api.heygen.com"
RES = os.getenv("HEYGEN_RESOLUTION", "1080p")


def key():
    return os.getenv("HEYGEN_API_KEY")


def available():
    return bool(key())


def _h(json_body=True):
    h = {"x-api-key": key()}
    if json_body:
        h["Content-Type"] = "application/json"
    return h


def _data(r, what):
    if r.status_code >= 300:
        raise RuntimeError(f"HeyGen {what} {r.status_code}: {r.text[:400]}")
    j = r.json() or {}
    return j.get("data", j) if isinstance(j, dict) else j


# ---------------------------------------------------------------------------------------------------------------
# Scriptul (LLM, cenți) — se arată și se poate edita înainte de generare

SCRIPT_SYSTEM = """Scrii textul pe care ARTISTUL îl spune direct la cameră într-un video vertical de 15–25 s (teaser de lansare
pentru TikTok / Reels), la persoana I, către fani. Ton: natural, cald, ca un mesaj vocal, nu reclamă.
Structură: o primă frază care oprește scroll-ul (o emoție sau o întrebare din povestea piesei) → 1–2 fraze despre ce
înseamnă piesa pentru tine → un îndemn concret (ex. „ascult-o când…”, „fă-ți clipul tău pe refren”, data / „acum”).
Reguli: max 60 de cuvinte, propoziții scurte, ușor de rostit; fără emoji, fără hashtag-uri, fără să citezi mai mult de
câteva cuvinte din versuri; nu inventa fapte (premii, turnee, colaborări, date) care nu sunt în date.
Scrie în limba cerută (`limba`). `titlu_intern` = 3–5 cuvinte pentru listă."""
SCRIPT_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["titlu_intern", "script", "de_ce"],
    "properties": {"titlu_intern": {"type": "string"}, "script": {"type": "string"}, "de_ce": {"type": "string"}},
}


def teaser_script(song=None, concept=None, lang="ro", idea=None, release=None):
    from llm import chat_json
    user = json.dumps({
        "limba": {"ro": "română", "en": "engleză", "es": "spaniolă"}.get(lang, lang),
        "piesa": {k: v for k, v in (song or {}).items() if v not in (None, "", [])} or None,
        "concept": {k: (concept or {}).get(k) for k in ("template", "on_screen_text", "description")} if concept else None,
        "idee": idea, "lansare": release,
    }, ensure_ascii=False)

    def check(d):
        n = len(d["script"].split())
        return f"Scriptul are {n} cuvinte; max 60. Scurtează și trimite din nou." if n > 60 else None

    d = chat_json(SCRIPT_SYSTEM, user, SCRIPT_SCHEMA, name="teaser", check=check,
                  model=os.getenv("LLM_CREATIVE_MODEL", "gpt-5.4"))
    words = len(d["script"].split())
    return {**d, "limba": lang, "secunde_estimate": round(words / 2.5)}


# ---------------------------------------------------------------------------------------------------------------
# HeyGen

def _upload(path_or_url, name):
    """Încarcă un fișier (local sau de la un URL) ca asset HeyGen → asset_id."""
    if str(path_or_url).startswith("http"):
        r = requests.get(path_or_url, timeout=120)
        r.raise_for_status()
        content, fname = r.content, name
    else:
        content, fname = Path(path_or_url).read_bytes(), Path(path_or_url).name
    r = requests.post(f"{API}/v3/assets", headers=_h(False), files={"file": (fname, content)}, timeout=180)
    return _data(r, "upload")["asset_id"]


def clone_voice(sample_url, name, lang="ro", storage=None, timeout=300):
    """Clonare instant din mostra de voce (~1 min). Cache voice_id în bucket după hash-ul URL-ului fără semnătură."""
    base = str(sample_url).split("?")[0]
    if not base.startswith("http"):            # fișier local: cache după conținut
        base = hashlib.sha256(Path(sample_url).read_bytes()).hexdigest()
    h = hashlib.sha256(base.encode()).hexdigest()[:16]
    ck = f"twin/voices/{h}.json"
    tmp = Path(__file__).resolve().parent / "tmp" / f"voice_{h}.json"
    tmp.parent.mkdir(exist_ok=True)
    if storage and storage.exists(ck):
        storage.get(ck, tmp)
        return json.loads(tmp.read_text())["voice_id"]
    asset = _upload(sample_url, "voce" + (Path(base).suffix if str(sample_url).startswith("http") else
                                         Path(sample_url).suffix or ".mp3"))
    d = _data(requests.post(f"{API}/v3/models/audio/voices", headers=_h(), timeout=60, json={
        "mode": "instant", "name": name[:60], "language": lang, "audio": [{"type": "asset_id", "asset_id": asset}]}),
        "clonare voce")
    vid = d["voice_id"]
    t0 = time.time()
    while True:
        st = _data(requests.get(f"{API}/v3/models/audio/voices/{vid}", headers=_h(), timeout=30), "stare voce")
        s = str(st.get("status", "")).upper()
        if s == "ACTIVE":
            break
        if s == "FAILED":
            raise RuntimeError(f"clonarea vocii a eșuat: {st.get('failure_reason')}")
        if time.time() - t0 > timeout:
            raise RuntimeError("clonarea vocii: timp depășit")
        time.sleep(5)
    if storage:
        tmp.write_text(json.dumps({"voice_id": vid}))
        storage.put(tmp, ck, content_type="application/json")
    return vid


def make_video(image_url, script, voice_id, out, timeout=1200):
    """Poza artistului + script + voce → mp4 9:16 (Avatar IV). Întoarce {video_id, seconds, elapsed_s}."""
    t0 = time.time()
    img = ({"type": "url", "url": image_url} if str(image_url).startswith("http")
           else {"type": "asset_id", "asset_id": _upload(image_url, Path(image_url).name)})
    d = _data(requests.post(f"{API}/v3/videos", headers=_h(), timeout=60, json={
        "type": "image", "image": img, "script": script, "voice_id": voice_id,
        "resolution": RES, "aspect_ratio": "9:16"}), "video")
    vid = d.get("video_id") or d.get("id")
    while True:
        if time.time() - t0 > timeout:
            raise RuntimeError("HeyGen: timp depășit")
        time.sleep(10)
        st = _data(requests.get(f"{API}/v3/videos/{vid}", headers=_h(), timeout=30), "stare video")
        s = str(st.get("status", "")).lower()
        if s == "completed":
            url = st.get("video_url")
            break
        if s in ("failed", "cancelled"):
            raise RuntimeError(f"HeyGen: {st.get('failure_code')} {st.get('failure_message')}")
    with requests.get(url, stream=True, timeout=300) as v:
        v.raise_for_status()
        with open(out, "wb") as f:
            for chunk in v.iter_content(1 << 20):
                f.write(chunk)
    return {"video_id": vid, "seconds": st.get("duration"), "elapsed_s": round(time.time() - t0, 1)}


def twin(track_id, image_url, script, storage=None, voice_id=None, voice_sample_url=None, lang="ro",
         artist="artist", work_dir=None):
    """Pipeline complet; cache în bucket `twin/<track>/<hash>.mp4` (aceeași poză + script + voce = fără cost nou)."""
    if not key():
        raise RuntimeError("worker-ul nu are HEYGEN_API_KEY")
    if not voice_id and voice_sample_url:
        voice_id = clone_voice(voice_sample_url, f"{artist} twin", lang, storage)
    voice_id = voice_id or os.getenv("HEYGEN_VOICE_ID")
    if not voice_id:
        raise RuntimeError("lipsește vocea: dă `voice_sample_url` (mostră ~1 min) sau `voice_id`")
    img_id = (str(image_url).split("?")[0] if str(image_url).startswith("http")
              else hashlib.sha256(Path(image_url).read_bytes()).hexdigest())
    h = hashlib.sha256(f"{img_id}|{voice_id}|{RES}|{script}".encode()).hexdigest()[:16]
    k = f"twin/{track_id}/{h}.mp4"
    work_dir = Path(work_dir or Path(__file__).resolve().parent / "tmp")
    work_dir.mkdir(parents=True, exist_ok=True)
    out = work_dir / f"twin_{h}.mp4"
    if storage and storage.exists(k):
        return {"storage_key": k, "voice_id": voice_id, "cached": True}
    info = make_video(image_url, script, voice_id, out)
    if storage:
        storage.put(out, k, content_type="video/mp4")
    return {"storage_key": k, "voice_id": voice_id, "cached": False, **info}


if __name__ == "__main__":
    # Teaser de demo din fișiere locale:
    #   railway run --service worker -- venv/bin/python -u twin.py --image poza.jpg --voice voce.mp3 \
    #       --artist "Nume" --title "Piesa" [--script "text"] [--lang ro] [--release "acum pe toate platformele"]
    # Fără --script: îl scrie LLM-ul și se oprește ca să-l verifici (rulează din nou cu --script "...").
    import argparse
    import sys
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", required=True)
    ap.add_argument("--voice", help="mostră de voce ~1 min (mp3/wav), fără muzică")
    ap.add_argument("--voice-id")
    ap.add_argument("--artist", default="artist")
    ap.add_argument("--title")
    ap.add_argument("--script")
    ap.add_argument("--lang", default="ro")
    ap.add_argument("--release")
    ap.add_argument("--track", default="demo")
    ap.add_argument("--upload", action="store_true", help="păstrează video-ul și în bucket (twin/<track>/)")
    a = ap.parse_args()
    if not a.script:
        d = teaser_script({"title": a.title, "artist": a.artist}, lang=a.lang, release=a.release)
        print(json.dumps(d, ensure_ascii=False, indent=1))
        print("\nVerifică scriptul, apoi rulează din nou cu --script \"...\"", file=sys.stderr)
        sys.exit(0)
    st = None
    if a.upload:
        import storage as st
    res = twin(a.track, a.image, a.script, st, a.voice_id, a.voice, a.lang, a.artist,
               Path(__file__).resolve().parent / "out")
    print(json.dumps(res, ensure_ascii=False, indent=1))
    print("video local:", Path(__file__).resolve().parent / "out", file=sys.stderr)
