"""Worker HTTP API (FastAPI). Contractul: contracts/README.md.

Pornire:
    cd worker && source venv/bin/activate && uvicorn server:app --host 0.0.0.0 --port 8000

Auth: header `Authorization: Bearer $WORKER_TOKEN` (dacă WORKER_TOKEN nu e setat, auth e dezactivat — doar local).
"""
import hashlib
import hmac
import json
import threading
import uuid
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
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


CACHE = TMP / "cache"
CACHE_TTL_S = 6 * 3600


def cached_download(url: str, max_bytes: int) -> Path:
    """Ca download(), dar păstrează fișierul câteva ore: cele 9 clipuri ale unei piese folosesc
    aceeași piesă și același videoclip, deci le descărcăm o singură dată.
    Cheia e URL-ul fără query (link-urile semnate diferă doar prin semnătură)."""
    import hashlib
    CACHE.mkdir(parents=True, exist_ok=True)
    now = time.time()
    for old in CACHE.iterdir():  # curățenie: fișierele nefolosite de câteva ore
        try:
            if now - old.stat().st_atime > CACHE_TTL_S:
                old.unlink(missing_ok=True)
        except OSError:
            pass
    base = url.split("?")[0]
    suffix = Path(base).suffix[:5] or ".bin"
    target = CACHE / (hashlib.sha256(base.encode()).hexdigest()[:24] + suffix)
    if target.exists() and target.stat().st_size > 0:
        os.utime(target)
        return target
    tmp = download(url, max_bytes, dest_dir=CACHE)
    os.replace(tmp, target)  # atomic: două randări simultane nu strică fișierul
    return target


@app.get("/health")
def health():
    return {"ok": True, "providers": {
        "transcribe": os.getenv("TRANSCRIBE_PROVIDER", "local"),
        "separate": os.getenv("SEPARATE_PROVIDER", "none"),
        "llm": llm_provider(),
        "storage": storage.check(),
        "video_encoder": renderer.video_encoder(), "cpus": os.cpu_count(), "cpu_limit": renderer.cpu_limit(),
        "video_ai": __import__("veo").provider(),
        "seedance": __import__("seedance").backend() if __import__("seedance").available() else None,
        "kling": ({"endpoint": __import__("kling").ENDPOINT, "live": __import__("kling").live()}
                  if __import__("kling").available() else None),
        "twin": "heygen" if __import__("twin").available() else None,
        "voiceover": "elevenlabs" if __import__("voiceover").available() else None,
        "trends": "apify" if os.getenv("APIFY_TOKEN") else "example",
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
    # opțional: aspectul textului (vezi render.Look). Ex.: {"lyrics": "none", "text_scale": 1.3,
    # "accent": "#FF3B7F", "text_color": "#FFFFFF", "font": "anton", "position": "middle",
    # "header": true, "progress_bar": false, "beat_zoom": true}
    style: Optional[dict] = None
    # opțional: cadre generate cu AI (Gemini Omni Flash). Fie URL-uri semnate spre cadre deja generate (din
    # /ai-shots), fie {"mode": "mix"|"only", "n": 3, "idea": "..."} → se generează acum (~1–2 min / cadru).
    # mode "mix" (implicit): cadrele AI tăiate pe beat printre materialele voastre; "only": tot clipul din AI
    # (materialele se ignoră; implicit 6 cadre, ca să nu se repete). Fără asset_urls → tot clipul din AI.
    ai_shot_urls: list[str] = Field(default_factory=list)
    ai_visuals: Optional[dict] = None
    ai_mode: Optional[Literal["mix", "only", "secventa"]] = None   # pentru ai_shot_urls (altfel ai_visuals.mode)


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
        t0 = time.perf_counter()
        audio = cached_download(req.audio_url, MAX_AUDIO_BYTES)
        assets = [cached_download(u, MAX_ASSET_BYTES) for u in req.asset_urls]
        ai_paths, ai_cost, ai_meta = [cached_download(u, MAX_ASSET_BYTES) for u in req.ai_shot_urls], 0.0, []
        if not ai_paths and req.ai_visuals:
            ai_meta, ai_cost = make_ai_shots(req.track_id, req.concept, req.segment.model_dump().get("words"),
                                             {**req.ai_visuals,
                                              "duration_s": req.segment.end_s - req.segment.start_s}, work)
            ai_paths = [m["path"] for m in ai_meta]
        mode = req.ai_mode or (req.ai_visuals or {}).get("mode") or "mix"
        if ai_paths and mode in ("only", "secventa"):
            assets = []                      # doar AI: fără cadrele din videoclip / poze
        t1 = time.perf_counter()
        out = work / f"{req.clip_id}.mp4"
        try:
            info = renderer.render(audio, req.segment.model_dump(), req.concept, assets, out,
                                   subtitles=req.subtitles, seed=hash(req.clip_id) & 0xFFFF, look=req.style,
                                   ai_shots=ai_paths)
        except RuntimeError as e:
            raise HTTPException(500, f"randarea a eșuat: {str(e)[-500:]}") from None
        t2 = time.perf_counter()
        key = storage.put(out, f"clips/{req.track_id}/{req.clip_id}.mp4")
        thumb_key = None
        try:                                   # copertă JPG lângă mp4 (clips/<track>/<clip>.jpg); opțională
            import thumbs
            thumb_key = storage.put(thumbs.make(out, work / f"{req.clip_id}.jpg"),
                                    f"clips/{req.track_id}/{req.clip_id}.jpg", content_type="image/jpeg")
        except Exception as e:  # noqa: BLE001
            print(f"! thumbnail {req.clip_id}: {e}", flush=True)
        print(f"render {req.clip_id} [{template}]: descărcare {int((t1 - t0) * 1000)} ms, "
              f"randare {info['render_ms']} ms, upload {int((time.perf_counter() - t2) * 1000)} ms", flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "id": req.clip_id, "track_id": req.track_id, "segment_id": req.segment.id,
        "concept_id": req.concept.get("id", ""), "template": template, "status": "PENDING_APPROVAL",
        "storage_key": key, "thumb_key": thumb_key, "duration_s": info["duration_s"], "width": 1080, "height": 1920,
        "subtitles": req.subtitles, "ai_generated_background": bool(ai_paths),
        "cost_usd": ai_cost,  # randarea e locală; costul e doar estimarea cadrelor Veo generate acum
        "render_ms": info["render_ms"], "buffer_post_id": None,
        **({"ai_mode": mode, "ai_shots": [{"storage_key": m["storage_key"], "ce_arata": m.get("ce_arata")} for m in ai_meta],
            "ai_windows": info.get("ai_windows")} if ai_paths else {}),
        "created_at": created.strftime("%Y-%m-%dT%H:%M:%SZ"), "updated_at": now,
    }


_THUMB_KEYS = {
    None: re.compile(r"^clips/[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}\.jpg$"),
    "hookfactory-campaigns": re.compile(r"^[0-9a-f-]{36}/campaigns/cmp_[0-9a-f]{8}/output/[A-Za-z0-9_.-]+\.jpg$"),
}


class ThumbRequest(BaseModel):
    video_url: str                                   # URL semnat al mp4-ului
    key: str = Field(max_length=200)                 # clips/<track>/<clip>.jpg sau .../campaigns/<cmp>/output/<x>.jpg
    bucket: Optional[Literal["hookfactory-campaigns"]] = None   # implicit: bucketul clipurilor (S3_BUCKET)


def _thumb_next_to(video_path, key, bucket=None):
    """Copertă JPG lângă un mp4 abia salvat (aceeași cheie, .jpg). Nu oprește nimic dacă eșuează."""
    try:
        import thumbs
        jpg = Path(video_path).with_suffix(".jpg")
        storage.put(thumbs.make(video_path, jpg), key[:-4] + ".jpg", content_type="image/jpeg", bucket=bucket)
        jpg.unlink(missing_ok=True)
        return key[:-4] + ".jpg"
    except Exception as e:  # noqa: BLE001
        print(f"! thumbnail {key}: {e}", flush=True)
        return None


@app.post("/thumbnail", dependencies=[Depends(auth)])
def thumbnail_endpoint(req: ThumbRequest):
    """Coperta unui clip deja randat (pentru clipurile vechi) → {key}. ~1–2 s."""
    import thumbs
    if not _THUMB_KEYS[req.bucket].match(req.key):
        raise HTTPException(422, "cheie de thumbnail nepermisă")
    TMP.mkdir(exist_ok=True)
    out = TMP / f"thumb_{uuid.uuid4().hex[:10]}.jpg"
    try:
        thumbs.make(req.video_url, out)
        storage.put(out, req.key, content_type="image/jpeg", bucket=req.bucket)
        return {"key": req.key}
    except (RuntimeError, subprocess.TimeoutExpired) as e:
        raise HTTPException(502, str(e)[-300:]) from None
    finally:
        out.unlink(missing_ok=True)


def make_ai_shots(track_id, concept, words, spec, work):
    """Prompturi (LLM) + cadre Veo (cache în bucket `ai/`). Întoarce ([{path, storage_key, prompt, ce_arata}], cost_usd)."""
    import veo
    veo.use(spec.get("engine"), spec.get("ref_image_urls"))
    if not veo.available():
        raise HTTPException(400, f"cadre AI cerute, dar worker-ul nu are cheia pentru {veo.provider() or 'video AI'}"
                                 " (GEMINI_API_KEY / FAL_KEY)")
    n = max(1, min(8, int(spec.get("n") or (6 if spec.get("mode") == "only" else 3))))
    plan = spec.get("plan")                     # propunerea (editată) de la /ai-plan → se generează exact ea
    try:
        if spec.get("mode") == "secventa":      # un singur plan continuu pe tot hook-ul, fără tăieturi
            seq = (plan or {}).get("secventa") or ai_plan_of(concept, words, spec)["secventa"]
            return veo.sequence_shot(seq, Path(work) / "ai", storage, track_id)
        prompts = (plan or {}).get("cadre") or ai_plan_of(concept, words, {**spec, "n": n})["cadre"]
        ok, cost = veo.shots(prompts, Path(work) / "ai", storage, track_id, spec.get("quality"))
    except RuntimeError as e:
        raise HTTPException(502, f"cadrele AI au eșuat: {e}") from None
    return ok, cost


def ai_plan_of(concept, words, spec):
    """Doar LLM-ul (cenți): ce a înțeles regizorul AI + cadrele / planul-secvență, fără să genereze video."""
    import veo
    veo.use(spec.get("engine"), spec.get("ref_image_urls"))
    mode = spec.get("mode") or "mix"
    ws = words or []
    if mode == "secventa":
        dur = spec.get("duration_s") or ((ws[-1]["end_s"] - ws[0]["start_s"]) if ws else 20)
        seq = veo.sequence_prompt(concept, ws, dur, spec.get("idea"), spec.get("look_hint"),
                                  spec.get("song"), spec.get("trend"), cast=spec.get("cast") or "oameni",
                                  scene=spec.get("scene"))
        return {"mode": mode, "intelegere": seq.pop("intelegere"), "secventa": seq,
                **veo.estimate(mode, seconds=seq["secunde"])}
    n = max(1, min(8, int(spec.get("n") or (6 if mode == "only" else 3))))
    cadre = veo.shot_prompts(concept, ws, spec.get("idea"), n, spec.get("look_hint"), only=mode == "only",
                             song=spec.get("song"), trend=spec.get("trend"), cast=spec.get("cast") or "oameni",
                             scene=spec.get("scene"))
    intel = cadre[0].get("intelegere") if cadre else None
    cadre = [{k: v for k, v in c.items() if k != "intelegere"} for c in cadre]
    return {"mode": mode, "intelegere": intel, "cadre": cadre, **veo.estimate(mode, n=len(cadre))}


class AiShotsRequest(BaseModel):
    track_id: str
    concept: dict
    words: list[Word] = []
    idea: Optional[str] = None          # ex. match.idee de la /trends
    # scena descrisă de utilizator înainte de propunerea AI (opțional) — prioritară pentru regizorul AI
    scene: Optional[str] = Field(default=None, max_length=800)
    n: int = Field(default=3, ge=1, le=8)    # „doar AI”: 6 recomandat
    look_hint: Optional[str] = None
    quality: Optional[Literal["best", "fast", "lite"]] = None
    mode: Literal["mix", "only", "secventa"] = "mix"
    # motorul video: omni (Gemini Omni Flash) | seedance (Seedance 2.5 prin fal.ai, FAL_KEY); implicit VIDEO_AI_PROVIDER
    engine: Optional[Literal["omni", "seedance"]] = None
    # doar Seedance: poze ale artistului (URL-uri semnate, max 9) → artistul apare în cadre (reference-to-video)
    ref_image_urls: Optional[list[str]] = None
    # cine apare în cadre: oameni (personaje inventate, cu față și emoții — implicit) | artist (din ref_image_urls,
    # cu acordul lui) | anonim (siluete, fără fețe)
    cast: Literal["oameni", "artist", "anonim"] = "oameni"
    # context pentru regizorul AI (recomandat): {"title", "artist", "versuri": <tot textul piesei>, "tempo_bpm",
    # "kind": "chorus"|..., "energy": 0–1}; și trendul ales: {"nume", "format", "idee"} (de la /trends)
    song: Optional[dict] = None
    trend: Optional[dict] = None
    duration_s: Optional[float] = None    # lungimea hook-ului (pentru planul-secvență); altfel din `words`
    # propunerea de la /ai-plan, eventual editată de utilizator: {"cadre": [...]} sau {"secventa": {...}}
    plan: Optional[dict] = None
    # true → răspunde imediat 202 {job_id}; rezultatul la GET /ai-shots/jobs/{job_id} (generarea durează minute,
    # iar Railway taie cererile HTTP lungi la ~5 min)
    background: bool = False


def _spec(req):
    return {"n": req.n, "idea": req.idea, "look_hint": req.look_hint, "quality": req.quality, "mode": req.mode,
            "song": req.song, "trend": req.trend, "duration_s": req.duration_s, "plan": req.plan,
            "engine": req.engine, "ref_image_urls": req.ref_image_urls,
            "cast": req.cast, "scene": (req.scene or "").strip() or None}


@app.post("/ai-plan", dependencies=[Depends(auth)])
def ai_plan_endpoint(req: AiShotsRequest):
    """Propunerea regizorului AI, FĂRĂ generare video (doar LLM, ~20–40 s, cenți): ce a înțeles din piesă, cadrele
    (sau planul-secvență), costul și timpul estimate. Utilizatorul o editează, apoi /ai-shots cu `plan`."""
    import veo
    veo.use(req.engine, req.ref_image_urls)
    if not veo.available():
        raise HTTPException(400, f"worker-ul nu are cheia pentru {veo.provider() or 'video AI'} (GEMINI_API_KEY / FAL_KEY)")
    try:
        return ai_plan_of(req.concept, [w.model_dump() for w in req.words], _spec(req))
    except RuntimeError as e:
        raise HTTPException(502, f"propunerea AI a eșuat: {e}") from None


def _run_ai_shots(req):
    import veo
    TMP.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="ai_", dir=TMP))
    try:
        t0 = time.perf_counter()
        ok, cost = make_ai_shots(req.track_id, req.concept, [w.model_dump() for w in req.words], _spec(req), work)
        print(f"ai-shots {req.track_id} [{req.mode}]: {len(ok)} cadre, ~{cost} $, {int(time.perf_counter() - t0)} s", flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {"model": veo.model(req.quality), "mode": req.mode, "cost_usd": cost, "ai_generated": True,
            "shots": [{"storage_key": m["storage_key"], "prompt": m.get("prompt"), "ce_arata": m.get("ce_arata"),
                       "cached": m.get("cached", False)} for m in ok]}


JOBS = {}                       # job_id → {status, result|error, ...}; copie în bucket: ai/jobs/<id>.json
_JOBS_LOCK = threading.Lock()


def _save_job(job_id):
    try:
        TMP.mkdir(exist_ok=True)
        f = TMP / f"job_{job_id}.json"
        f.write_text(json.dumps(JOBS[job_id], ensure_ascii=False))
        storage.put(f, f"ai/jobs/{job_id}.json", content_type="application/json")
        f.unlink(missing_ok=True)
    except Exception as e:  # noqa: BLE001 — starea rămâne în memorie
        print(f"! nu am putut salva jobul {job_id}: {e}", flush=True)


def _job_worker(job_id, req):
    try:
        res = req() if callable(req) else _run_ai_shots(req)
        JOBS[job_id].update(status="done", result=res)
    except HTTPException as e:
        JOBS[job_id].update(status="failed", error=str(e.detail))
    except Exception as e:  # noqa: BLE001
        JOBS[job_id].update(status="failed", error=str(e)[-500:])
    JOBS[job_id]["finished_at"] = time.time()
    _save_job(job_id)


@app.post("/ai-shots", dependencies=[Depends(auth)])
def ai_shots_endpoint(req: AiShotsRequest):
    """Generează cadrele AI (sau planul-secvență) pentru un concept; apoi /render cu `ai_shot_urls` + `ai_mode`.
    Cu `background: true` (recomandat): 202 {job_id} imediat; aceeași cerere repetată primește același job
    (fără cost dublu)."""
    if not req.background:
        return _run_ai_shots(req)
    import veo
    veo.use(req.engine, req.ref_image_urls)
    if not veo.available():
        raise HTTPException(400, f"worker-ul nu are cheia pentru {veo.provider() or 'video AI'} (GEMINI_API_KEY / FAL_KEY)")
    key = hashlib.sha256(req.model_dump_json(exclude={"background", "ref_image_urls"}).encode() +
                         "|".join(u.split("?")[0] for u in req.ref_image_urls or []).encode()).hexdigest()[:20]
    with _JOBS_LOCK:
        for jid, j in JOBS.items():         # aceeași cerere, încă în lucru sau reușită în ultima oră → același job
            if j["key"] == key and (j["status"] == "running" or
                                    (j["status"] == "done" and time.time() - j["finished_at"] < 3600)):
                return {"job_id": jid, "status": j["status"], "reused": True}
        job_id = "aij_" + uuid.uuid4().hex[:12]
        JOBS[job_id] = {"job_id": job_id, "key": key, "status": "running", "mode": req.mode,
                        "track_id": req.track_id, "started_at": time.time()}
    threading.Thread(target=_job_worker, args=(job_id, req), daemon=True).start()
    return {"job_id": job_id, "status": "running", "reused": False}


@app.get("/jobs/{job_id}", dependencies=[Depends(auth)])
@app.get("/ai-shots/jobs/{job_id}", dependencies=[Depends(auth)])
def ai_job_endpoint(job_id: str):
    """{status: running|done|failed, result (ca la /ai-shots), error, elapsed_s}. Interoghează la ~10 s."""
    j = JOBS.get(job_id)
    if j is None and job_id[:4] in ("aij_", "twj_", "cmj_") and job_id[4:].isalnum():
        try:                                       # după un redeploy: din copia din bucket
            TMP.mkdir(exist_ok=True)
            f = TMP / f"job_{job_id}.json"
            storage.get(f"ai/jobs/{job_id}.json", f)
            j = json.loads(f.read_text())
            f.unlink(missing_ok=True)
        except Exception:  # noqa: BLE001
            j = None
    if j is None:
        raise HTTPException(404, "job necunoscut (worker repornit în timpul generării?) — trimite din nou /ai-shots")
    end = j.get("finished_at") or time.time()
    return {**{k: v for k, v in j.items() if k != "key"}, "elapsed_s": int(end - j["started_at"])}


# ---------------------------------------------------------------------------------------------------------------
# Campanii: brief liber → prompt video regizat (doar LLM cu vision, cenți). Separat de piese/clipuri.

class CampaignPromptRequest(BaseModel):
    campaign_id: str
    request: str = Field(min_length=1, max_length=4000)   # ce a scris artistul, verbatim
    artist: Optional[str] = None
    product_name: str
    product_description: Optional[str] = None
    brand_name: Optional[str] = None
    aspect_ratio: Literal["auto", "21:9", "16:9", "1:1", "9:16", "4:5"] = "9:16"
    duration_s: int = Field(default=20, ge=3, le=30)        # Kling 4.0: 3–30 s
    extra: Optional[str] = Field(default=None, max_length=1000)
    artist_images: list[str] = []                          # URL-uri semnate
    product_images: list[str] = []
    logo_image: Optional[str] = None


@app.post("/campaign-prompt", dependencies=[Depends(auth)])
def campaign_prompt_endpoint(req: CampaignPromptRequest):
    """→ {title, duration_s, shots, video_prompt, summary_ro}"""
    import campaign
    import kling
    brief = req.model_dump(include={"request", "artist", "product_name", "product_description", "brand_name", "aspect_ratio", "extra"})
    brief["aspect_ratio"] = kling.ratio(req.aspect_ratio)
    art, prod, logo = kling.pick_refs(req.artist_images, req.product_images, req.logo_image)
    images = {"artist": art, "product": prod, "logo": logo[0] if logo else None}
    try:
        return campaign.video_prompt(brief, images, req.duration_s)
    except Exception as e:  # noqa: BLE001  (ex. OpenAI 400 pe o poză) → mesaj clar, nu 500 gol
        raise HTTPException(502, f"promptul campaniei a eșuat: {e}") from None


class CampaignVideoRequest(BaseModel):
    campaign_id: str
    video_prompt: str = Field(min_length=50, max_length=4000)   # deja transformat de /campaign-prompt
    duration_s: int = Field(default=20, ge=3, le=30)
    aspect_ratio: Literal["auto", "21:9", "16:9", "1:1", "9:16", "4:5"] = "9:16"
    resolution: Literal["720p", "1080p", "4k"] = "720p"
    artist_images: list[str] = []                              # URL-uri semnate, în ordinea dorită
    product_images: list[str] = []
    logo_image: Optional[str] = None
    output_bucket: str = "hookfactory-campaigns"
    output_key: str = Field(pattern=r"^[0-9a-f-]{36}/campaigns/cmp_[0-9a-f]{8}/output/[A-Za-z0-9_.-]+\.mp4$")
    dry_run: bool = False
    estimate: bool = False                                     # cere și costul la Higgsfield (gratuit)


@app.post("/campaign-video", dependencies=[Depends(auth)])
def campaign_video_endpoint(req: CampaignVideoRequest):
    """Kling (Higgsfield) cu toate pozele ca referințe → mp4 în bucketul campaniilor (output_key).

    Fără CAMPAIGN_VIDEO_LIVE=true sau cu dry_run: NU trimite nimic plătit, întoarce corpul exact care ar pleca
    (+ estimarea, dacă e cerută). Altfel: 202 {job_id}; starea la /jobs/{job_id}
    (result: {video_key, request_id, model, elapsed_s, body})."""
    import kling
    art, prod, logo = kling.pick_refs(req.artist_images, req.product_images, req.logo_image)
    tags = kling.ref_tags(len(art), len(prod), len(logo))
    try:
        body, adjustments = kling.build(req.video_prompt.strip(), art + prod + logo, tags, req.duration_s,
                                        req.aspect_ratio, req.resolution)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    info = {"endpoint": f"{kling.HF_API}/{kling.ENDPOINT}", "body": body, "prompt_chars": len(body["prompt"]),
            "adjustments": adjustments, "tags": tags, "price_usd": kling.price(body),
            "refs": {"artist": len(art), "product": len(prod), "logo": len(logo),
                     "dropped": len(req.artist_images) + len(req.product_images) + (1 if req.logo_image else 0) - len(body["image_urls"])},
            "output": f"{req.output_bucket}/{req.output_key}", "live": kling.live(), "has_key": kling.available()}
    if req.dry_run or not kling.live():
        if req.estimate and kling.available():
            info["estimate"] = kling.estimate(body)
        return {"dry_run": True, **info}

    if not kling.available():
        raise HTTPException(400, "worker-ul nu are HIGGSFIELD_KEY")
    key = hashlib.sha256(json.dumps({**body, "image_urls": [u.split("?")[0] for u in body["image_urls"]],
                                     "out": req.output_key}, sort_keys=True).encode()).hexdigest()[:20]
    with _JOBS_LOCK:
        for jid, j in JOBS.items():       # același apel deja pornit → același job (fără plată dublă)
            if j["key"] == key and j["status"] in ("running", "done"):
                return {"job_id": jid, "status": j["status"], "reused": True, **info}
        job_id = "cmj_" + uuid.uuid4().hex[:12]
        JOBS[job_id] = {"job_id": job_id, "key": key, "status": "running", "campaign_id": req.campaign_id,
                        "started_at": time.time()}
    _save_job(job_id)

    def run():
        TMP.mkdir(exist_ok=True)
        out = TMP / f"{job_id}.mp4"
        try:
            def on_status(st):
                JOBS[job_id].update(st)
                if st.get("hf_status") == "queued":
                    _save_job(job_id)
            res = kling.generate(body, out, on_status=on_status)
            storage.put(out, req.output_key, content_type="video/mp4", bucket=req.output_bucket)
            _thumb_next_to(out, req.output_key, req.output_bucket)
            print(f"campaign-video {req.campaign_id}: {res}", flush=True)
            return {**res, "video_key": req.output_key, "bucket": req.output_bucket, "body": body}
        finally:
            out.unlink(missing_ok=True)

    threading.Thread(target=_job_worker, args=(job_id, run), daemon=True).start()
    return {"job_id": job_id, "status": "running", "reused": False, **info}


class CampaignRecoverRequest(BaseModel):
    campaign_id: str
    request_id: str = Field(pattern=r"^[A-Za-z0-9_-]{6,80}$")
    output_bucket: str = "hookfactory-campaigns"
    output_key: str = Field(pattern=r"^[0-9a-f-]{36}/campaigns/cmp_[0-9a-f]{8}/output/[A-Za-z0-9_.-]+\.mp4$")


@app.post("/campaign-video/recover", dependencies=[Depends(auth)])
def campaign_video_recover(req: CampaignRecoverRequest):
    """Video deja generat la Higgsfield (request_id) → descărcat și urcat în bucket. Fără cost nou. 202 {job_id}."""
    import kling
    job_id = "cmj_" + uuid.uuid4().hex[:12]
    with _JOBS_LOCK:
        JOBS[job_id] = {"job_id": job_id, "key": f"recover:{req.request_id}", "status": "running",
                        "campaign_id": req.campaign_id, "request_id": req.request_id, "started_at": time.time()}

    def run():
        TMP.mkdir(exist_ok=True)
        out = TMP / f"{job_id}.mp4"
        try:
            res = kling.fetch(req.request_id, out, timeout=900, on_status=lambda st: JOBS[job_id].update(st))
            storage.put(out, req.output_key, content_type="video/mp4", bucket=req.output_bucket)
            _thumb_next_to(out, req.output_key, req.output_bucket)
            return {**res, "video_key": req.output_key, "bucket": req.output_bucket, "recovered": True}
        finally:
            out.unlink(missing_ok=True)

    threading.Thread(target=_job_worker, args=(job_id, run), daemon=True).start()
    return {"job_id": job_id, "status": "running"}


# ---------------------------------------------------------------------------------------------------------------
# Voiceover pe video-ul campaniei: MP3 încărcat sau voce ElevenLabs, mixat peste mp4 → video nou în bucket.

_OUT_KEY = r"^[0-9a-f-]{36}/campaigns/cmp_[0-9a-f]{8}/output/[A-Za-z0-9_.-]+\.mp4$"


@app.get("/voices", dependencies=[Depends(auth)])
def voices_endpoint():
    """Vocile din contul ElevenLabs → {voices: [{voice_id, name, category, labels, preview_url}]}"""
    import voiceover
    if not voiceover.available():
        raise HTTPException(400, "worker-ul nu are ELEVENLABS_API_KEY")
    try:
        return {"voices": voiceover.voices(), "model": voiceover.MODEL, "tagged": voiceover.tagged()}
    except RuntimeError as e:
        raise HTTPException(502, str(e)) from None


class VoiceoverScriptRequest(BaseModel):
    campaign_id: str
    duration_s: float = Field(default=20, ge=3, le=60)
    lang: Literal["ro", "en", "es", "fr", "it", "de"] = "ro"
    tone: Optional[str] = Field(default=None, max_length=200)
    request: Optional[str] = Field(default=None, max_length=4000)
    artist: Optional[str] = None
    product_name: Optional[str] = None
    product_description: Optional[str] = None
    brand_name: Optional[str] = None
    video_prompt: Optional[str] = Field(default=None, max_length=6000)
    start_s: Optional[float] = Field(default=None, ge=0, le=30)   # dat de user; altfel îl alege AI-ul


@app.post("/campaign-voiceover-script", dependencies=[Depends(auth)])
def voiceover_script_endpoint(req: VoiceoverScriptRequest):
    """Regizorul vocii (LLM, cenți): script + tts_text pregătit pentru ElevenLabs + vocea recomandată din cont +
    setări (stability/style/speed) + start_s, pe măsura video-ului."""
    import voiceover
    brief = req.model_dump(include={"request", "artist", "product_name", "product_description", "brand_name"})
    brief["regie_video"] = req.video_prompt
    vs = []
    if voiceover.available():
        try:
            vs = voiceover.voices()
        except RuntimeError as e:
            print(f"! voci ElevenLabs: {e}", flush=True)
    try:
        return voiceover.prepare(brief, req.duration_s, req.lang, req.tone, vs, req.start_s)
    except RuntimeError as e:
        raise HTTPException(502, f"scriptul vocii a eșuat: {e}") from None


class VoiceoverRequest(BaseModel):
    campaign_id: str
    video_url: str                                   # URL semnat al video-ului de pornire
    audio_url: Optional[str] = None                  # MP3 încărcat (URL semnat) …
    text: Optional[str] = Field(default=None, max_length=2500)   # … sau text pentru ElevenLabs
    voice_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9]{8,40}$")
    bg: float = Field(default=0.35, ge=0, le=1)      # cât rămâne din sunetul original
    offset_s: float = Field(default=0.3, ge=0, le=30)
    voice_gain: float = Field(default=1.0, ge=0.2, le=3)
    lang: str = "ro"
    stability: float = Field(default=0.45, ge=0, le=1)
    style: float = Field(default=0.3, ge=0, le=1)
    speed: float = Field(default=1.0, ge=0.7, le=1.2)
    fit: bool = True                                 # garantează că vocea încape (viteză / scurtare / atempo)
    output_bucket: str = "hookfactory-campaigns"
    output_key: str = Field(pattern=_OUT_KEY)
    voice_key: Optional[str] = Field(default=None, pattern=r"^[0-9a-f-]{36}/campaigns/cmp_[0-9a-f]{8}/voice/[A-Za-z0-9_.-]+\.mp3$")


@app.post("/campaign-voiceover", dependencies=[Depends(auth)])
def voiceover_endpoint(req: VoiceoverRequest):
    """202 {job_id}; starea la /jobs/{job_id} → result {video_key, bucket, voice_key?, video_s, voice_s, cut_s}."""
    import voiceover
    if not req.audio_url and not (req.text and req.text.strip() and req.voice_id):
        raise HTTPException(400, "trimite audio_url (MP3) sau text + voice_id (ElevenLabs)")
    if not req.audio_url and not voiceover.available():
        raise HTTPException(400, "worker-ul nu are ELEVENLABS_API_KEY")
    key = hashlib.sha256(json.dumps({"v": req.video_url.split("?")[0], "a": (req.audio_url or "").split("?")[0],
                                     "t": req.text, "voice": req.voice_id, "bg": req.bg, "o": req.offset_s,
                                     "st": [req.stability, req.style, req.speed, req.fit],
                                     "g": req.voice_gain, "out": req.output_key}, sort_keys=True).encode()).hexdigest()[:20]
    with _JOBS_LOCK:
        for jid, j in JOBS.items():
            if j["key"] == key and j["status"] in ("running", "done"):
                return {"job_id": jid, "status": j["status"], "reused": True}
        job_id = "cmj_" + uuid.uuid4().hex[:12]
        JOBS[job_id] = {"job_id": job_id, "key": key, "status": "running", "campaign_id": req.campaign_id,
                        "kind": "voiceover", "started_at": time.time()}
    _save_job(job_id)

    def run():
        TMP.mkdir(exist_ok=True)
        vid, voice, out = TMP / f"{job_id}_in.mp4", TMP / f"{job_id}_vo.mp3", TMP / f"{job_id}.mp4"
        try:
            urllib.request.urlretrieve(req.video_url, vid)
            voice_key, fit = None, None
            if req.audio_url:
                urllib.request.urlretrieve(req.audio_url, voice)
            else:
                JOBS[job_id]["phase"] = "tts"
                st = {"stability": req.stability, "style": req.style, "speed": req.speed}
                if req.fit:
                    room = max(1.5, voiceover.duration(vid) - req.offset_s - voiceover.TAIL_S)
                    fit = voiceover.fit_tts(req.text.strip(), req.voice_id, voice, room, lang=req.lang, settings=st, work=TMP)
                    JOBS[job_id]["fit"] = fit
                else:
                    voiceover.tts(req.text.strip(), req.voice_id, voice, **st)
                if req.voice_key:
                    storage.put(voice, req.voice_key, content_type="audio/mpeg", bucket=req.output_bucket)
                    voice_key = req.voice_key
            JOBS[job_id]["phase"] = "mix"
            info = voiceover.mix(vid, voice, out, bg=req.bg, offset_s=req.offset_s, voice_gain=req.voice_gain)
            storage.put(out, req.output_key, content_type="video/mp4", bucket=req.output_bucket)
            _thumb_next_to(out, req.output_key, req.output_bucket)
            return {**info, "video_key": req.output_key, "bucket": req.output_bucket, "voice_key": voice_key, "fit": fit}
        finally:
            for f in (vid, voice, out):
                f.unlink(missing_ok=True)

    threading.Thread(target=_job_worker, args=(job_id, run), daemon=True).start()
    return {"job_id": job_id, "status": "running", "reused": False}


# ---------------------------------------------------------------------------------------------------------------
# AI Twin (HeyGen): artistul vorbește la cameră — teaser 9:16. Doar cu acordul artistului.

class TeaserRequest(BaseModel):
    track_id: str
    song: Optional[dict] = None          # ca la /ai-shots: {"title", "artist", "versuri", "tempo_bpm", "kind"}
    concept: Optional[dict] = None
    idea: Optional[str] = None
    release: Optional[str] = None        # ex. „vineri, 19 decembrie” / „acum pe toate platformele”
    lang: Literal["ro", "en", "es"] = "ro"


@app.post("/teaser-script", dependencies=[Depends(auth)])
def teaser_script_endpoint(req: TeaserRequest):
    """Scriptul pentru AI Twin (doar LLM, cenți) → {titlu_intern, script, de_ce, limba, secunde_estimate}.
    Se arată și se editează înainte de /twin."""
    import twin
    try:
        return twin.teaser_script(req.song, req.concept, req.lang, req.idea, req.release)
    except RuntimeError as e:
        raise HTTPException(502, f"scriptul a eșuat: {e}") from None


class TwinRequest(BaseModel):
    track_id: str
    image_url: str                       # poza artistului (față, frontal, bine luminată), URL semnat
    script: str = Field(min_length=5, max_length=900)
    voice_sample_url: Optional[str] = None   # mostră de voce ~1 min (mp3/wav) → clonare instant (cache)
    voice_id: Optional[str] = None           # sau o voce HeyGen existentă
    lang: Literal["ro", "en", "es"] = "ro"
    artist: str = "artist"
    consent: bool = False                # confirmarea că artistul și-a dat acordul (obligatoriu)


@app.post("/twin", dependencies=[Depends(auth)])
def twin_endpoint(req: TwinRequest):
    """Pornește generarea AI Twin ca job (2–10 min) → {job_id}; rezultatul la GET /jobs/{job_id}:
    {storage_key: twin/<track>/<hash>.mp4, voice_id, cached}. Aceeași cerere = același job / același fișier."""
    import twin
    if not req.consent:
        raise HTTPException(400, "AI Twin cere acordul artistului (consent: true)")
    if not twin.available():
        raise HTTPException(400, "worker-ul nu are HEYGEN_API_KEY")
    key = hashlib.sha256(req.model_dump_json(exclude={"image_url", "voice_sample_url"}).encode() +
                         req.image_url.split("?")[0].encode() +
                         (req.voice_sample_url or "").split("?")[0].encode()).hexdigest()[:20]

    def run():
        TMP.mkdir(exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix="twin_", dir=TMP))
        try:
            t0 = time.perf_counter()
            res = twin.twin(req.track_id, req.image_url, req.script, storage, req.voice_id,
                            req.voice_sample_url, req.lang, req.artist, work)
            print(f"twin {req.track_id}: {res['storage_key']} ({int(time.perf_counter() - t0)} s)", flush=True)
            return {**res, "ai_generated": True, "provider": "heygen"}
        finally:
            shutil.rmtree(work, ignore_errors=True)

    with _JOBS_LOCK:
        for jid, j in JOBS.items():
            if j["key"] == key and (j["status"] == "running" or
                                    (j["status"] == "done" and time.time() - j["finished_at"] < 3600)):
                return {"job_id": jid, "status": j["status"], "reused": True}
        job_id = "twj_" + uuid.uuid4().hex[:12]
        JOBS[job_id] = {"job_id": job_id, "key": key, "status": "running", "mode": "twin",
                        "track_id": req.track_id, "started_at": time.time()}
    threading.Thread(target=_job_worker, args=(job_id, run), daemon=True).start()
    return {"job_id": job_id, "status": "running", "reused": False}


class ReviseRequest(RenderRequest):
    """Ca /render, plus comentariul. `clip_id` e id-ul clipului NOU (versiunea revizuită);
    `segment`, `concept`, `style` sunt cele ale clipului comentat. `track_words` (toate cuvintele piesei,
    din analiză) e opțional: fără el, tăietura se poate doar scurta, nu și lungi."""
    feedback: str = Field(min_length=2, max_length=1000)
    revision_of: Optional[str] = None
    track_words: Optional[list[Word]] = None
    track_duration_s: Optional[float] = None


@app.post("/revise", dependencies=[Depends(auth)])
def revise_endpoint(req: ReviseRequest):
    """Comentariu → modificări (AI, din opțiuni fixe) → randare nouă. Întoarce {clip, revision}.
    Dacă nimic din comentariu nu se poate aplica: clip = null și revision.changed = false (fără randare)."""
    import revise as reviser
    seg = req.segment.model_dump()
    try:
        plan, concept, style, new_seg = reviser.revise(
            req.feedback, req.concept, req.style, seg,
            [w.model_dump() for w in req.track_words] if req.track_words else None, req.track_duration_s)
    except RuntimeError as e:
        raise HTTPException(502, f"interpretarea comentariului a eșuat: {e}") from None
    did_change = reviser.changed(req.concept, req.style, seg, concept, style, new_seg)
    revision = {
        "revision_of": req.revision_of, "feedback": req.feedback, "summary": plan["rezumat"],
        "changed": did_change, "unsupported": plan["nu_se_poate"],
        "concept": concept, "style": style,
        "segment": {"id": new_seg["id"], "start_s": new_seg["start_s"], "end_s": new_seg["end_s"]},
    }
    if not did_change:
        return {"clip": None, "revision": revision}
    render_req = RenderRequest(
        clip_id=req.clip_id, track_id=req.track_id, audio_url=req.audio_url,
        segment=RenderSegment(**{**new_seg, "beats_s": seg.get("beats_s")}), concept=concept,
        asset_urls=req.asset_urls, subtitles=req.subtitles, style=style or None)
    clip = render_endpoint(render_req)
    print(f"revise {req.revision_of} -> {req.clip_id}: {plan['rezumat']}", flush=True)
    return {"clip": clip, "revision": revision}


class WatermarkRequest(BaseModel):
    track_id: str
    audio_url: str
    recipient: str = Field(min_length=1, max_length=200)
    message_bits: Optional[str] = Field(default=None, pattern="^[01]{16}$")   # opțional; altfel aleator
    watermark_id: Optional[str] = None


@app.post("/watermark", dependencies=[Depends(auth)])
def watermark_endpoint(req: WatermarkRequest):
    """Preview cu watermark inaudibil unic per destinatar → mp3 în bucket. Aplicația salvează rândul în `watermarks`."""
    import uuid
    import watermark as wm
    bits = req.message_bits or wm.random_bits()
    wid = req.watermark_id or f"wm_{uuid.uuid4().hex[:8]}"
    TMP.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="wm_", dir=TMP))
    try:
        t0 = time.perf_counter()
        audio = cached_download(req.audio_url, MAX_AUDIO_BYTES)
        out = work / f"{wid}.mp3"
        try:
            wm.embed(audio, out, bits)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(500, f"watermark eșuat: {str(e)[-300:]}") from None
        key = storage.put(out, f"previews/{req.track_id}/{wid}.mp3")
        print(f"watermark {wid} ({req.recipient}): {int((time.perf_counter() - t0) * 1000)} ms", flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {"watermark_id": wid, "track_id": req.track_id, "recipient": req.recipient,
            "message_bits": bits, "storage_key": key}


@app.post("/detect", dependencies=[Depends(auth)])
def detect_endpoint(file: UploadFile = File(...), candidates: Optional[str] = Form(None)):
    """Fișierul găsit (mp3 / m4a / wav / mp4 / ...) → {detected, confidence, message_bits}.
    `candidates` (opțional, recomandat): message_bits cunoscute, separate prin virgulă (ex. toate din `watermarks`
    pentru piesă) → se alege destinatarul cel mai probabil; mult mai sigur pe fragmente scurte."""
    import watermark as wm
    cands = [c.strip() for c in (candidates or "").replace(" ", ",").split(",") if c.strip()]
    if any(len(c) != 16 or set(c) - {"0", "1"} for c in cands):
        raise HTTPException(400, "candidates: șiruri de 16 caractere 0/1, separate prin virgulă")
    TMP.mkdir(exist_ok=True)
    suffix = Path(file.filename or "x.mp3").suffix[:8] or ".bin"
    fd, tmp = tempfile.mkstemp(prefix="det_", suffix=suffix, dir=TMP)
    try:
        size = 0
        with os.fdopen(fd, "wb") as f:
            while chunk := file.file.read(1 << 20):
                size += len(chunk)
                if size > MAX_ASSET_BYTES:
                    raise HTTPException(413, "fișier prea mare")
                f.write(chunk)
        try:
            r = wm.detect(tmp, cands or None)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"nu pot citi audio din fișier: {str(e)[-200:]}") from None
    finally:
        Path(tmp).unlink(missing_ok=True)
    return r


class TrendSegment(BaseModel):
    id: str
    start_s: float
    end_s: float
    label: Optional[str] = None
    words: list[Word] = []


class TrendsRequest(BaseModel):
    region: str = Field(default="RO", pattern="^[A-Za-z]{2}$")
    period: Literal[7, 30, 120] = 7
    title: str = ""
    artist: str = ""
    segments: list[TrendSegment] = []      # hook-urile din analiză; fără ele, doar lista de trenduri
    n: int = Field(default=5, ge=1, le=10)
    refresh: bool = False


@app.post("/trends", dependencies=[Depends(auth)])
def trends_endpoint(req: TrendsRequest):
    """Trendurile TikTok din regiune (Apify, cache 12 h) + potrivirea AI pe hook-urile piesei."""
    import trends as tr
    try:
        data = tr.fetch(req.region, req.period, refresh=req.refresh)
    except Exception as e:  # noqa: BLE001
        print(f"trends: Apify a eșuat ({str(e)[:200]}), folosesc exemplul", flush=True)
        data = {"source": "example", "region": req.region.upper(), "period": req.period,
                "fetched_at": None, "note": "Apify indisponibil acum: exemplu, nu date reale", "items": tr.EXAMPLE}
    matches = []
    if req.segments:
        try:
            matches = tr.match(data, [s.model_dump() for s in req.segments], req.title, req.artist, req.n)
        except RuntimeError as e:
            raise HTTPException(502, f"potrivirea trendurilor a eșuat: {e}") from None
    return {"source": data["source"], "region": data["region"], "period": data["period"],
            "fetched_at": data.get("fetched_at"), "note": data.get("note"),
            "trends": data["items"][:40], "matches": matches}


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
