"""Worker HTTP API (FastAPI). Contractul: contracts/README.md.

Pornire:
    cd worker && source venv/bin/activate && uvicorn server:app --host 0.0.0.0 --port 8000

Auth: header `Authorization: Bearer $WORKER_TOKEN` (dacă WORKER_TOKEN nu e setat, auth e dezactivat — doar local).
"""
import hmac
import os
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

import analyze as analyzer  # noqa: E402  (după load_dotenv, ca modulele să vadă variabilele)
import concepts as concept_gen  # noqa: E402
from llm import provider as llm_provider  # noqa: E402

MAX_AUDIO_BYTES = 100 * 1024 * 1024
TMP = Path(__file__).resolve().parent / "tmp"

app = FastAPI(title="Hook Factory worker")


def auth(authorization: Optional[str] = Header(None)):
    token = os.getenv("WORKER_TOKEN")
    if not token:
        return
    if not authorization or not hmac.compare_digest(authorization, f"Bearer {token}"):
        raise HTTPException(401, "token lipsă sau greșit")


class AnalyzeRequest(BaseModel):
    track_id: str
    audio_url: str
    lyrics: Optional[str] = None
    title: Optional[str] = None   # opționale, ajută conceptele
    artist: Optional[str] = None


def download(url: str) -> Path:
    if not url.startswith(("https://", "http://")):
        raise HTTPException(400, "audio_url trebuie să fie http(s)")
    TMP.mkdir(exist_ok=True)
    suffix = Path(url.split("?")[0]).suffix[:5] or ".mp3"
    fd, name = tempfile.mkstemp(suffix=suffix, dir=TMP)
    size = 0
    try:
        with urllib.request.urlopen(url, timeout=60) as r, os.fdopen(fd, "wb") as f:
            while chunk := r.read(1 << 20):
                size += len(chunk)
                if size > MAX_AUDIO_BYTES:
                    raise HTTPException(413, "fișier audio prea mare")
                f.write(chunk)
    except HTTPException:
        Path(name).unlink(missing_ok=True)
        raise
    except Exception as e:
        Path(name).unlink(missing_ok=True)
        raise HTTPException(502, f"nu pot descărca audio_url: {e}") from None
    return Path(name)


@app.get("/health")
def health():
    return {"ok": True, "providers": {
        "transcribe": os.getenv("TRANSCRIBE_PROVIDER", "local"),
        "separate": os.getenv("SEPARATE_PROVIDER", "none"),
        "llm": llm_provider(),
    }}


@app.post("/analyze", dependencies=[Depends(auth)])
def analyze_endpoint(req: AnalyzeRequest):
    path = download(req.audio_url)
    try:
        timings = {"separate": 0}
        segments = analyzer.analyze(str(path), req.track_id, timings=timings)
        analyzer.validate(segments)
        t = time.perf_counter()
        try:
            concepts = concept_gen.build_concepts(segments, req.title, req.artist, req.lyrics)
        except Exception as e:
            raise HTTPException(502, f"generarea conceptelor a eșuat: {e}") from None
        timings["llm"] = timings.get("llm", 0) + int((time.perf_counter() - t) * 1000)
    finally:
        path.unlink(missing_ok=True)
    return {"segments": segments, "concepts": concepts,
            "timings_ms": {k: timings.get(k, 0) for k in ("separate", "transcribe", "analyze", "llm")}}
