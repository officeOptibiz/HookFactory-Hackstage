"""Kling (prin Higgsfield) pentru campanii: prompt regizat + poze de referință (artist, produs, logo) → reclamă video.

Model: KLING_ENDPOINT (implicit `kling-video/o3/image-reference`, cel mai nou Kling cu mai multe poze de referință
din API-ul Higgsfield; în docs nu există „Kling 4.0”, dec. 2026). Docs: docs.higgsfield.ai/docs/models/kling-o3/image-reference
  body: prompt (≤2500 caractere), image_urls[] (URL-uri publice / semnate, în ordine), duration 3–15 s,
        aspect_ratio 16:9 | 9:16 | 1:1, mode std | pro | 4k, sound on | off, multi_shots=false
  răspuns: {request_id, status_url} → status_url până la "completed" → video.url (păstrat 7 zile la Higgsfield)

Siguranță: fără CAMPAIGN_VIDEO_LIVE=true pe worker, nu pleacă niciun apel plătit; /campaign-video întoarce doar
ce s-ar fi trimis (dry run). /estimate (gratuit) se poate cere separat.
"""
import os
import time

import requests

HF_API = "https://api.higgsfield.ai"
ENDPOINT = os.getenv("KLING_ENDPOINT", "kling-video/o3/image-reference")
MODE = os.getenv("KLING_MODE", "pro")              # std | pro | 4k
MAX_REFS = int(os.getenv("KLING_MAX_REFS", "7"))   # câte poze de referință trimitem (docs nu dau o limită)
PROMPT_MAX = 2500
RATIOS = {"16:9", "9:16", "1:1"}


def live():
    return os.getenv("CAMPAIGN_VIDEO_LIVE", "").lower() in ("1", "true", "yes")


def _auth():
    from seedance import _hf_auth
    return _hf_auth()


def available():
    return bool(_auth())


def ratio(r):
    """4:5 nu există la Kling → 9:16 (vertical, ca la feed)."""
    return r if r in RATIOS else "9:16"


def pick_refs(artist, product, logo):
    """Ordinea contează (promptul spune care e care): artist, produs, logo. Max MAX_REFS: logo 1, produs ≤2, rest artist."""
    logo_l = [logo] if logo else []
    prod = list(product)[: max(0, min(2, MAX_REFS - len(logo_l) - 1))]
    art = list(artist)[: max(1, MAX_REFS - len(prod) - len(logo_l))]
    return art, prod, logo_l


def ref_preamble(n_art, n_prod, n_logo):
    """O propoziție scurtă înaintea regiei: ce reprezintă fiecare poză de referință."""
    parts, i = [], 1
    if n_art:
        parts.append(f"images {i}–{i + n_art - 1} show the artist" if n_art > 1 else f"image {i} shows the artist")
        i += n_art
    if n_prod:
        parts.append(f"images {i}–{i + n_prod - 1} show the product" if n_prod > 1 else f"image {i} shows the product")
        i += n_prod
    if n_logo:
        parts.append(f"image {i} is the brand logo")
    return ("Reference images: " + ", ".join(parts) + ". ") if parts else ""


def build(prompt, refs, duration, aspect_ratio, sound=True, mode=None):
    """Corpul exact trimis la Higgsfield. Ridică ValueError dacă nu respectă limitele modelului."""
    if not prompt or len(prompt) > PROMPT_MAX:
        raise ValueError(f"promptul are {len(prompt or '')} caractere; Kling acceptă cel mult {PROMPT_MAX}")
    if not refs:
        raise ValueError("lipsesc pozele de referință")
    d = int(duration)
    if not 3 <= d <= 15:
        raise ValueError("durata la Kling e între 3 și 15 s")
    return {
        "prompt": prompt,
        "image_urls": list(refs),
        "multi_shots": False,
        "duration": d,
        "aspect_ratio": ratio(aspect_ratio),
        "mode": mode or MODE,
        "sound": "on" if sound else "off",
    }


def _headers():
    return {"Authorization": f"Key {_auth()}", "Content-Type": "application/json"}


def estimate(body):
    """Costul estimat (gratuit, nu generează nimic): {"usd": "..."} sau {"error": ...}."""
    try:
        r = requests.post(f"{HF_API}/estimate/{ENDPOINT}", json=body, headers=_headers(), timeout=30)
        return r.json() if r.status_code < 300 else {"error": f"{r.status_code}: {r.text[:300]}"}
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)[:300]}


def generate(body, out, timeout=1800, on_status=None):
    """Trimite la Kling, așteaptă, descarcă mp4-ul în `out`. Doar cu CAMPAIGN_VIDEO_LIVE=true."""
    if not live():
        raise RuntimeError("CAMPAIGN_VIDEO_LIVE nu e activ pe worker: generarea reală e oprită")
    if not available():
        raise RuntimeError("worker-ul nu are HIGGSFIELD_KEY")
    h = _headers()
    t0 = time.time()
    r = requests.post(f"{HF_API}/{ENDPOINT}", json=body, headers=h, timeout=60)
    if r.status_code >= 300:
        raise RuntimeError(f"Higgsfield {r.status_code}: {r.text[:400]}")
    sub = r.json()
    rid = sub.get("request_id")
    status_url = sub.get("status_url") or f"{HF_API}/requests/{rid}/status"
    if on_status:
        on_status({"request_id": rid, "hf_status": sub.get("status", "queued")})
    while True:
        if time.time() - t0 > timeout:
            raise RuntimeError(f"Kling: timp depășit ({timeout} s), request {rid}")
        time.sleep(8)
        try:
            s = requests.get(status_url, headers=h, timeout=30)
        except requests.RequestException:
            continue
        if s.status_code >= 300:
            continue
        j = s.json()
        st = str(j.get("status", "")).lower()
        if on_status:
            on_status({"request_id": rid, "hf_status": st})
        if st == "completed":
            break
        if st in ("failed", "nsfw", "canceled", "cancelled", "error"):
            raise RuntimeError(f"Kling ({st}): {s.text[:400]}")
    url = (j.get("video") or {}).get("url")
    if not url:
        raise RuntimeError(f"Higgsfield nu a întors video: {str(j)[:300]}")
    with requests.get(url, stream=True, timeout=300) as v:
        v.raise_for_status()
        with open(out, "wb") as f:
            for chunk in v.iter_content(1 << 20):
                f.write(chunk)
    return {"request_id": rid, "model": f"higgsfield:{ENDPOINT}", "elapsed_s": round(time.time() - t0, 1)}
