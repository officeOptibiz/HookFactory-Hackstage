"""Worker HTTP API (FastAPI). Contractul: contracts/README.md.

Pornire:
    cd worker && source venv/bin/activate && uvicorn server:app --host 0.0.0.0 --port 8000

Auth: header `Authorization: Bearer $WORKER_TOKEN` (dacă WORKER_TOKEN nu e setat, auth e dezactivat — doar local).
"""
import hmac
import os
import shutil
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

import analyze as analyzer  # noqa: E402  (după load_dotenv, ca modulele să vadă variabilele)
import concepts as concept_gen  # noqa: E402
import render as renderer  # noqa: E402
import storage  # noqa: E402
from llm import provider as llm_provider  # noqa: E402

MAX_AUDIO_BYTES = 100 * 1024 * 1024
MAX_ASSET_BYTES = 500 * 1024 * 1024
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


def download(url: str, max_bytes: int = MAX_AUDIO_BYTES, dest_dir: Optional[Path] = None) -> Path:
    if not url.startswith(("https://", "http://")):
        raise HTTPException(400, "URL-urile trebuie să fie http(s)")
    TMP.mkdir(exist_ok=True)
    suffix = Path(url.split("?")[0]).suffix[:5] or ".mp3"
    fd, name = tempfile.mkstemp(suffix=suffix, dir=dest_dir or TMP)
    size = 0
    try:
        with urllib.request.urlopen(url, timeout=60) as r, os.fdopen(fd, "wb") as f:
            while chunk := r.read(1 << 20):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, "fișier prea mare")
                f.write(chunk)
    except HTTPException:
        Path(name).unlink(missing_ok=True)
        raise
    except Exception as e:
        Path(name).unlink(missing_ok=True)
        raise HTTPException(502, f"nu pot descărca {url.split('?')[0]}: {e}") from None
    return Path(name)


@app.get("/health")
def health():
    return {"ok": True, "providers": {
        "transcribe": os.getenv("TRANSCRIBE_PROVIDER", "local"),
        "separate": os.getenv("SEPARATE_PROVIDER", "none"),
        "llm": llm_provider(),
        "storage": storage.check(),
        "video_encoder": renderer.video_encoder(), "cpus": os.cpu_count(),
    }}


@app.post("/analyze", dependencies=[Depends(auth)])
def analyze_endpoint(req: AnalyzeRequest):
    path = download(req.audio_url)
    try:
        timings = {"separate": 0}
        segments = analyzer.analyze(str(path), req.track_id, timings=timings,
                                    lyrics=req.lyrics, title=req.title, artist=req.artist)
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


class Word(BaseModel):
    w: str
    start_s: float
    end_s: float


class RenderSegment(BaseModel):
    id: str
    start_s: float
    end_s: float
    words: list[Word] = []
    beats_s: Optional[list[float]] = None  # opțional: beat-urile piesei (din segments), altfel se calculează


class RenderRequest(BaseModel):
    clip_id: str
    track_id: str
    audio_url: str
    segment: RenderSegment
    concept: dict
    asset_urls: list[str] = Field(default_factory=list)
    subtitles: Literal["phrase", "word"] = "word"


@app.post("/render", dependencies=[Depends(auth)])
def render_endpoint(req: RenderRequest):
    template = req.concept.get("template")
    if template not in ("karaoke", "pov", "beat_montage"):
        raise HTTPException(400, "concept.template trebuie să fie karaoke | pov | beat_montage")
    if not 0 <= req.segment.start_s < req.segment.end_s:
        raise HTTPException(400, "segment invalid")
    created = datetime.now(timezone.utc)
    TMP.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="job_", dir=TMP))
    try:
        audio = download(req.audio_url, dest_dir=work)
        assets = [download(u, MAX_ASSET_BYTES, dest_dir=work) for u in req.asset_urls]
        out = work / f"{req.clip_id}.mp4"
        try:
            info = renderer.render(audio, req.segment.model_dump(), req.concept, assets, out,
                                   subtitles=req.subtitles, seed=hash(req.clip_id) & 0xFFFF)
        except RuntimeError as e:
            raise HTTPException(500, f"randarea a eșuat: {str(e)[-500:]}") from None
        key = storage.put(out, f"clips/{req.track_id}/{req.clip_id}.mp4")
    finally:
        shutil.rmtree(work, ignore_errors=True)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "id": req.clip_id, "track_id": req.track_id, "segment_id": req.segment.id,
        "concept_id": req.concept.get("id", ""), "template": template, "status": "PENDING_APPROVAL",
        "storage_key": key, "duration_s": info["duration_s"], "width": 1080, "height": 1920,
        "subtitles": req.subtitles, "ai_generated_background": False,
        "cost_usd": 0.0,  # randare locală, fără API-uri plătite
        "render_ms": info["render_ms"], "buffer_post_id": None,
        "created_at": created.strftime("%Y-%m-%dT%H:%M:%SZ"), "updated_at": now,
    }


@app.get("/files/{key:path}", dependencies=[Depends(auth)])
def get_file(key: str):
    """Doar pentru stocarea locală (fără bucket): descarcă un clip după storage_key."""
    if storage.backend() != "local":
        raise HTTPException(404, "stocarea e în bucket; folosește un link semnat")
    try:
        p = storage.local_path_for(key)
    except ValueError:
        raise HTTPException(400, "storage_key invalid") from None
    if not p.is_file():
        raise HTTPException(404, "nu există")
    return FileResponse(p, media_type="video/mp4")
