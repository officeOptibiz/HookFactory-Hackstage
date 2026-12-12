"""Seedance 2.5 (ByteDance) — al doilea motor de cadre AI, pe lângă Gemini Omni Flash.

Furnizori (SEEDANCE_BACKEND=higgsfield|fal; implicit: primul care are cheie, Higgsfield întâi):
- **Higgsfield** (`api.higgsfield.ai`): HIGGSFIELD_API_KEY + HIGGSFIELD_API_SECRET (sau HIGGSFIELD_KEY="id:secret").
  Endpoint-uri: bytedance/seedance-2.5/text-to-video, .../reference-to-video (cu pozele artistului ca referință).
- **fal.ai**: FAL_KEY. Endpoint: bytedance/seedance-2.5/us/text-to-video.

De ce Seedance: o singură generare de până la 30 s (planul-secvență iese dintr-o bucată), 9:16 nativ.
Sunetul generat e oprit (generate_audio=false): peste clip punem piesa.
SEEDANCE_RESOLUTION: 480p | 720p (implicit) | 1080p.
"""
import os
import time
from pathlib import Path

import requests

RES = os.getenv("SEEDANCE_RESOLUTION", "720p")
# prețuri Seedance 2.5 ($/s de video generat). Higgsfield: open.higgsfield.ai/models/bytedance/seedance-2.5 (dec. 2026)
USD_PER_S_HF = {"480p": 0.1177, "720p": 0.2647, "1080p": 0.6518, "4k": 1.1052}
USD_PER_S_FAL = {"480p": 0.2205, "720p": 0.473, "1080p": 1.164, "4k": 1.84}
USD_PER_S = USD_PER_S_HF
MAX_S = 30
HF_API = "https://api.higgsfield.ai"
FAL_QUEUE = "https://queue.fal.run"


def _hf_auth():
    """Valoarea pentru „Authorization: Key …”: HIGGSFIELD_KEY așa cum o dă consola (o singură cheie sau „id:secret”),
    sau HIGGSFIELD_API_KEY (+ HIGGSFIELD_API_SECRET, dacă există)."""
    if os.getenv("HIGGSFIELD_KEY"):
        return os.environ["HIGGSFIELD_KEY"].strip()
    k, s = os.getenv("HIGGSFIELD_API_KEY"), os.getenv("HIGGSFIELD_API_SECRET")
    if k and s:
        return f"{k.strip()}:{s.strip()}"
    return k.strip() if k else None


def _fal_key():
    return os.getenv("FAL_KEY") or os.getenv("FAL_API_KEY")


def backend():
    forced = os.getenv("SEEDANCE_BACKEND")
    if forced in ("higgsfield", "fal"):
        return forced
    if _hf_auth():
        return "higgsfield"
    if _fal_key():
        return "fal"
    return None


def available():
    b = backend()
    return bool(b == "higgsfield" and _hf_auth() or b == "fal" and _fal_key())


MODEL = "bytedance/seedance-2.5"   # numele pentru cache / etichetă; endpoint-ul exact e ales la generare


def model_name():
    return f"{MODEL} ({backend() or '-'})"


def usd_per_s():
    table = USD_PER_S_FAL if backend() == "fal" else USD_PER_S_HF
    return table.get(RES, table["720p"])


def _download(url, out):
    with requests.get(url, stream=True, timeout=300) as v:
        v.raise_for_status()
        with open(out, "wb") as f:
            for chunk in v.iter_content(1 << 20):
                f.write(chunk)


def _poll(status_url, headers, t0, timeout, done, failed):
    while True:
        if time.time() - t0 > timeout:
            raise RuntimeError("Seedance: timp depășit")
        time.sleep(6)
        s = requests.get(status_url, headers=headers, timeout=30)
        if s.status_code >= 300:
            continue
        j = s.json()
        st = str(j.get("status", "")).lower()
        if st in done:
            return j
        if st in failed:
            raise RuntimeError(f"Seedance ({st}): {s.text[:300]}")


def _higgsfield(prompt, out, seconds, ref_urls, timeout):
    h = {"Authorization": f"Key {_hf_auth()}", "Content-Type": "application/json"}
    body = {"prompt": prompt, "duration": seconds, "resolution": RES, "aspect_ratio": "9:16", "generate_audio": False}
    if ref_urls:
        endpoint = "bytedance/seedance-2.5/reference-to-video"
        body["image_urls"] = list(ref_urls)[:30]
    else:
        endpoint = "bytedance/seedance-2.5/text-to-video"
        body["output_format"] = "mp4"
    t0 = time.time()
    r = requests.post(f"{HF_API}/{endpoint}", json=body, headers=h, timeout=60)
    if r.status_code >= 300:
        raise RuntimeError(f"Higgsfield {r.status_code}: {r.text[:300]}")
    sub = r.json()
    status_url = sub.get("status_url") or f"{HF_API}/requests/{sub['request_id']}/status"
    j = _poll(status_url, h, t0, timeout, {"completed"}, {"failed", "nsfw", "canceled", "cancelled"})
    url = (j.get("video") or {}).get("url")
    if not url:
        raise RuntimeError(f"Higgsfield nu a întors video: {str(j)[:300]}")
    _download(url, out)
    return {"model": f"higgsfield:{endpoint}", "seconds": seconds, "elapsed_s": round(time.time() - t0, 1)}


def _fal(prompt, out, seconds, ref_urls, timeout):
    h = {"Authorization": f"Key {_fal_key()}", "Content-Type": "application/json"}
    endpoint = "bytedance/seedance-2.5/us/text-to-video"
    body = {"prompt": prompt, "resolution": RES, "duration": str(seconds), "aspect_ratio": "9:16", "generate_audio": False}
    if ref_urls:
        endpoint = "bytedance/seedance-2.5/us/reference-to-video"
        body["image_urls"] = list(ref_urls)[:9]
    t0 = time.time()
    r = requests.post(f"{FAL_QUEUE}/{endpoint}", json=body, headers=h, timeout=60)
    if r.status_code >= 300:
        raise RuntimeError(f"fal {r.status_code}: {r.text[:300]}")
    sub = r.json()
    rid = sub["request_id"]
    _poll(sub.get("status_url") or f"{FAL_QUEUE}/{endpoint}/requests/{rid}/status", h, t0, timeout,
          {"completed"}, {"failed", "error", "cancelled"})
    res = requests.get(sub.get("response_url") or f"{FAL_QUEUE}/{endpoint}/requests/{rid}", headers=h, timeout=60)
    url = ((res.json() or {}).get("video") or {}).get("url") if res.status_code < 300 else None
    if not url:
        raise RuntimeError(f"fal nu a întors video: {res.text[:300]}")
    _download(url, out)
    return {"model": f"fal:{endpoint}", "seconds": seconds, "elapsed_s": round(time.time() - t0, 1)}


def generate(prompt, out, seconds=6, timeout=900, ref_urls=None):
    """Un cadru (sau planul-secvență întreg, până la 30 s) → `out` (mp4). `ref_urls`: poze ale artistului
    (URL-uri publice / semnate) → reference-to-video, artistul apare în cadru. Ridică excepție dacă nu iese."""
    b = backend()
    if not available():
        raise RuntimeError("worker-ul nu are cheie pentru Seedance (HIGGSFIELD_API_KEY + HIGGSFIELD_API_SECRET sau FAL_KEY)")
    seconds = int(max(4, min(MAX_S, round(seconds))))
    prompt = prompt + " No dialogue, no on-screen text."
    if ref_urls:
        prompt = ("The person from the reference image(s) is the main character; keep their face and look consistent. "
                  + prompt)
    fn = _higgsfield if b == "higgsfield" else _fal
    return fn(prompt, out, seconds, ref_urls, timeout)


if __name__ == "__main__":
    import sys
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    o = Path(__file__).resolve().parent / "tmp" / "seedance_test.mp4"
    o.parent.mkdir(exist_ok=True)
    print(backend(), generate(sys.argv[1], o, seconds=int(sys.argv[2]) if len(sys.argv) > 2 else 5), o)
