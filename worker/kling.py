"""Kling 4.0 (prin Higgsfield) pentru campanii: regie + poze de referință (artist, produs, logo) → reclamă video.

Endpoint: KLING_ENDPOINT, implicit `kling-video/v4.0/reference-to-video`
(open.higgsfield.ai/models/kling-video/v4.0/reference-to-video/api-reference, dec. 2026):
  body: prompt (pozele se numesc @image_1, @image_2 … în ordinea din image_urls),
        image_urls[] ≤10 (URL-uri publice / semnate), duration 3–30 (implicit 10),
        resolution 720p | 1080p, aspect_ratio adaptive | 21:9 | 16:9 | 9:16 | 1:1
  răspuns: {request_id, status_url} → status queued | in_progress | completed | failed | nsfw | canceled → video.url
  preț afișat: ~0,126 $/s la 720p, ~0,188 $/s la 1080p.

Setările campaniei vin ca în aplicația Higgsfield (auto / 21:9 / 16:9 / 1:1 / 9:16, 3–30 s, 720p / 1080p / 4k);
ce nu acceptă API-ul se ajustează și se raportează în `adjustments` (4k → 1080p, „auto” → „adaptive”).

Siguranță: fără CAMPAIGN_VIDEO_LIVE=true pe worker nu pleacă niciun apel plătit; /campaign-video întoarce doar
ce s-ar fi trimis (dry run). /estimate (gratuit) se poate cere separat.
"""
import os
import re
import time

import requests

HF_API = "https://api.higgsfield.ai"
ENDPOINT = os.getenv("KLING_ENDPOINT", "kling-video/v4.0/reference-to-video")
MAX_REFS = int(os.getenv("KLING_MAX_REFS", "10"))
ALLOW_4K = os.getenv("KLING_ALLOW_4K", "").lower() in ("1", "true", "yes")
PROMPT_MAX = int(os.getenv("KLING_PROMPT_MAX", "4000"))
RATIOS = {"adaptive", "21:9", "16:9", "9:16", "1:1"}
USD_PER_S = {"720p": 0.1257, "1080p": 0.1879}


def live():
    return os.getenv("CAMPAIGN_VIDEO_LIVE", "").lower() in ("1", "true", "yes")


def _auth():
    from seedance import _hf_auth
    return _hf_auth()


def available():
    return bool(_auth())


def ratio(r):
    if r == "auto":
        return "adaptive"
    if r == "4:5":
        return "9:16"
    return r if r in RATIOS else "9:16"


def resolution(r):
    if r == "4k" and not ALLOW_4K:
        return "1080p"
    return r if r in ("720p", "1080p", "4k") else "720p"


def pick_refs(artist, product, logo):
    """Ordinea fixă (și aceeași la regie și la video): artist, produs, logo. Max MAX_REFS:
    logo 1, produs ≤3, restul artist."""
    logo_l = [logo] if logo else []
    prod = list(product)[: max(0, min(3, MAX_REFS - len(logo_l) - 1))]
    art = list(artist)[: max(1, MAX_REFS - len(prod) - len(logo_l))]
    return art, prod, logo_l


def ref_tags(n_art, n_prod, n_logo):
    """{"artist": ["@image_1", …], "product": […], "logo": […]} — cum se numesc pozele în prompt."""
    i, out = 1, {}
    for k, n in (("artist", n_art), ("product", n_prod), ("logo", n_logo)):
        out[k] = [f"@image_{j}" for j in range(i, i + n)]
        i += n
    return out


def ref_sentence(tags):
    """Pus în fața unui prompt scris/editat de mână care nu numește pozele."""
    parts = []
    if tags["artist"]:
        parts.append(f"the artist is shown in {', '.join(tags['artist'])}")
    if tags["product"]:
        parts.append(f"the product in {', '.join(tags['product'])}")
    if tags["logo"]:
        parts.append(f"the brand logo in {tags['logo'][0]}")
    return ("Reference images: " + "; ".join(parts) + ". ") if parts else ""


def build(prompt, refs, tags, duration, aspect_ratio, res):
    """Corpul exact trimis la Higgsfield + lista de ajustări. Ridică ValueError dacă nu respectă limitele."""
    adjustments = []
    if not re.search(r"@image_\d", prompt or ""):
        prompt = ref_sentence(tags) + (prompt or "")
        adjustments.append("promptul nu numea pozele (@image_N): am adăugat fraza cu referințele")
    if not prompt or len(prompt) > PROMPT_MAX:
        raise ValueError(f"promptul are {len(prompt or '')} caractere; limita setată e {PROMPT_MAX}")
    if not refs:
        raise ValueError("lipsesc pozele de referință")
    d = int(duration)
    if not 3 <= d <= 30:
        raise ValueError("durata la Kling 4.0 e între 3 și 30 s")
    ar, rs = ratio(aspect_ratio), resolution(res)
    if ar != aspect_ratio and not (aspect_ratio == "auto" and ar == "adaptive"):
        adjustments.append(f"format {aspect_ratio} → {ar}")
    if rs != res:
        adjustments.append(f"rezoluția {res} nu e în API-ul Kling 4.0 reference-to-video → {rs}")
    body = {"prompt": prompt, "image_urls": list(refs)[:10], "duration": d, "resolution": rs, "aspect_ratio": ar}
    return body, adjustments


def price(body):
    rate = USD_PER_S.get(body.get("resolution"))
    return round(rate * body["duration"], 2) if rate else None


def _headers():
    return {"Authorization": f"Key {_auth()}", "Content-Type": "application/json"}


def estimate(body):
    """Costul estimat (gratuit, nu generează nimic): {"usd": "..."} sau {"error": ...}."""
    try:
        r = requests.post(f"{HF_API}/estimate/{ENDPOINT}", json=body, headers=_headers(), timeout=30)
        return r.json() if r.status_code < 300 else {"error": f"{r.status_code}: {r.text[:300]}"}
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)[:300]}


def generate(body, out, timeout=2400, on_status=None):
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
    if on_status:
        on_status({"request_id": rid, "hf_status": sub.get("status", "queued")})
    res = fetch(rid, out, timeout=timeout, on_status=on_status, status_url=sub.get("status_url"), t0=t0)
    return res


def fetch(rid, out, timeout=2400, on_status=None, status_url=None, t0=None):
    """Așteaptă (sau găsește deja gata) request-ul `rid` și descarcă mp4-ul în `out`. Fără cost nou:
    servește și la recuperarea unui video deja generat (Higgsfield îl păstrează 7 zile)."""
    if not available():
        raise RuntimeError("worker-ul nu are HIGGSFIELD_KEY")
    h = _headers()
    t0 = t0 or time.time()
    status_url = status_url or f"{HF_API}/requests/{rid}/status"
    first = True
    while True:
        if time.time() - t0 > timeout:
            raise RuntimeError(f"Kling: timp depășit ({timeout} s), request {rid}")
        if not first:
            time.sleep(8)
        first = False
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
            raise RuntimeError(f"Kling ({st}): {str(j.get('error') or s.text)[:400]}")
    url = (j.get("video") or {}).get("url")
    if not url:
        raise RuntimeError(f"Higgsfield nu a întors video: {str(j)[:300]}")
    with requests.get(url, stream=True, timeout=300) as v:
        v.raise_for_status()
        with open(out, "wb") as f:
            for chunk in v.iter_content(1 << 20):
                f.write(chunk)
    return {"request_id": rid, "model": f"higgsfield:{ENDPOINT}", "elapsed_s": round(time.time() - t0, 1)}
