"""Seedance 2.5 (ByteDance) prin fal.ai — al doilea motor de cadre AI, pe lângă Gemini Omni Flash.

De ce: o singură generare de până la 30 s (planul-secvență iese fără continuare / extension), 9:16 nativ.
Acces: cheie FAL_KEY din dashboard-ul fal.ai (instant, fără aprobare enterprise). Endpoint-urile „/us/” nu cer
cerere de acces. Sunetul generat e oprit (generate_audio=false): peste clip punem piesa.

Variabile: FAL_KEY (obligatoriu), SEEDANCE_MODEL (implicit bytedance/seedance-2.5/us/text-to-video),
SEEDANCE_RESOLUTION (480p | 720p implicit | 1080p | 4k).
"""
import os
import time
from pathlib import Path

import requests

MODEL = os.getenv("SEEDANCE_MODEL", "bytedance/seedance-2.5/us/text-to-video")
RES = os.getenv("SEEDANCE_RESOLUTION", "720p")
# prețuri publice fal.ai pentru Seedance 2.5 ($/s); Flash e mai ieftin
USD_PER_S = {"480p": 0.2205, "720p": 0.473, "1080p": 1.164, "4k": 1.84}
FLASH_USD_PER_S = {"480p": 0.1345, "720p": 0.3024}
MAX_S = 30
QUEUE = "https://queue.fal.run"


def key():
    return os.getenv("FAL_KEY") or os.getenv("FAL_API_KEY")


def available():
    return bool(key())


def usd_per_s():
    table = FLASH_USD_PER_S if "/flash/" in MODEL else USD_PER_S
    return table.get(RES, USD_PER_S["720p"])


def _h():
    return {"Authorization": f"Key {key()}", "Content-Type": "application/json"}


def generate(prompt, out, seconds=6, timeout=900, image_url=None):
    """Un cadru (sau planul-secvență întreg, până la 30 s) → `out` (mp4). Ridică excepție dacă nu iese."""
    if not key():
        raise RuntimeError("worker-ul nu are FAL_KEY (Seedance)")
    seconds = int(max(4, min(MAX_S, round(seconds))))
    model = MODEL
    body = {"prompt": prompt + " No dialogue, no on-screen text.", "resolution": RES, "duration": str(seconds),
            "aspect_ratio": "9:16", "generate_audio": False}
    if image_url:                       # primul cadru dat (ex. poza artistului) → image-to-video
        model = MODEL.replace("text-to-video", "image-to-video")
        body["image_url"] = image_url
        body.pop("aspect_ratio")
    t0 = time.time()
    r = requests.post(f"{QUEUE}/{model}", json=body, headers=_h(), timeout=60)
    if r.status_code >= 300:
        raise RuntimeError(f"Seedance {r.status_code}: {r.text[:300]}")
    sub = r.json()
    rid = sub["request_id"]
    status_url = sub.get("status_url") or f"{QUEUE}/{model}/requests/{rid}/status"
    result_url = sub.get("response_url") or f"{QUEUE}/{model}/requests/{rid}"
    while True:
        if time.time() - t0 > timeout:
            raise RuntimeError("Seedance: timp depășit")
        time.sleep(6)
        s = requests.get(status_url, headers=_h(), timeout=30)
        if s.status_code >= 300:
            continue
        st = s.json().get("status")
        if st == "COMPLETED":
            break
        if st in ("FAILED", "ERROR", "CANCELLED"):
            raise RuntimeError(f"Seedance: {s.text[:300]}")
    res = requests.get(result_url, headers=_h(), timeout=60)
    if res.status_code >= 300:
        raise RuntimeError(f"Seedance rezultat {res.status_code}: {res.text[:300]}")
    url = ((res.json() or {}).get("video") or {}).get("url")
    if not url:
        raise RuntimeError(f"Seedance nu a întors video (posibil filtrat): {res.text[:300]}")
    with requests.get(url, stream=True, timeout=300) as v:
        v.raise_for_status()
        with open(out, "wb") as f:
            for chunk in v.iter_content(1 << 20):
                f.write(chunk)
    return {"model": model, "seconds": seconds, "elapsed_s": round(time.time() - t0, 1)}


if __name__ == "__main__":
    import sys
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    o = Path(__file__).resolve().parent / "tmp" / "seedance_test.mp4"
    o.parent.mkdir(exist_ok=True)
    print(generate(sys.argv[1], o, seconds=int(sys.argv[2]) if len(sys.argv) > 2 else 5), o)
