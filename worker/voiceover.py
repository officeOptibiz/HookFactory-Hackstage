"""Voiceover pentru video-urile campaniilor: voce din MP3 încărcat sau generată cu ElevenLabs, mixată peste video.

ElevenLabs (cheia: ELEVENLABS_API_KEY pe worker):
  GET  https://api.elevenlabs.io/v2/voices                     → vocile contului (premade + clonate)
  POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}  → mp3 (model ELEVENLABS_MODEL, implicit
       eleven_multilingual_v2: română, engleză, spaniolă …)

Mixarea (ffmpeg): sunetul original al video-ului coboară la `bg` (0–1) și se mai „înmoaie” cât vorbește vocea
(sidechain ducking); vocea pornește la `offset_s`. Imaginea se copiază neatinsă; durata rămâne a video-ului.
"""
import json
import os
import subprocess
from pathlib import Path

import requests

API = "https://api.elevenlabs.io"
MODEL = os.getenv("ELEVENLABS_MODEL", "eleven_multilingual_v2")


def _key():
    k = os.getenv("ELEVENLABS_API_KEY") or os.getenv("XI_API_KEY")
    return k.strip() if k else None


def available():
    return bool(_key())


def _h():
    return {"xi-api-key": _key()}


def voices():
    """[{voice_id, name, category, labels, preview_url}] — cele clonate/proprii primele."""
    r = requests.get(f"{API}/v2/voices", headers=_h(), params={"page_size": 100}, timeout=30)
    if r.status_code == 404:
        r = requests.get(f"{API}/v1/voices", headers=_h(), timeout=30)
    if r.status_code >= 400:
        raise RuntimeError(f"ElevenLabs voices {r.status_code}: {r.text[:200]}")
    out = [{"voice_id": v["voice_id"], "name": v.get("name"), "category": v.get("category"),
            "labels": v.get("labels") or {}, "preview_url": v.get("preview_url")}
           for v in r.json().get("voices", [])]
    out.sort(key=lambda v: (v["category"] == "premade", (v["name"] or "").lower()))
    return out


def tts(text, voice_id, out, stability=0.45, similarity=0.8, style=0.3):
    """Text → mp3 (44.1 kHz, 128 kbps). Costă caractere din contul ElevenLabs."""
    r = requests.post(f"{API}/v1/text-to-speech/{voice_id}", headers={**_h(), "Accept": "audio/mpeg"},
                      params={"output_format": "mp3_44100_128"},
                      json={"text": text, "model_id": MODEL,
                            "voice_settings": {"stability": stability, "similarity_boost": similarity,
                                               "style": style, "use_speaker_boost": True}},
                      timeout=180)
    if r.status_code >= 400:
        raise RuntimeError(f"ElevenLabs TTS {r.status_code}: {r.text[:300]}")
    Path(out).write_bytes(r.content)
    return out


def _probe(path):
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type",
                        "-of", "json", str(path)], capture_output=True, text=True, check=True)
    d = json.loads(p.stdout)
    return float(d["format"]["duration"]), any(s.get("codec_type") == "audio" for s in d.get("streams", []))


def duration(path):
    return _probe(path)[0]


def mix(video, voice, out, bg=0.35, offset_s=0.0, voice_gain=1.0):
    """Vocea peste video. bg = cât rămâne din sunetul original (0 = deloc). → {video_s, voice_s, cut_s}"""
    vdur, has_audio = _probe(video)
    vo_dur = duration(voice)
    ms = int(max(0.0, offset_s) * 1000)
    vo = f"[1:a]aresample=48000,aformat=channel_layouts=stereo,volume={voice_gain:.2f},adelay={ms}:all=1,apad"
    if has_audio and bg > 0:
        graph = (f"{vo},asplit=2[vo][sc];"
                 f"[0:a]apad,aresample=48000,aformat=channel_layouts=stereo,volume={bg:.2f}[bgm];"
                 "[bgm][sc]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=400[duck];"
                 "[duck][vo]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]")
    else:
        graph = f"{vo},alimiter=limit=0.95[a]"
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(video), "-i", str(voice), "-filter_complex", graph,
           "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
           "-t", f"{vdur:.3f}", "-movflags", "+faststart", str(out)]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f"ffmpeg voiceover: {p.stderr[-400:]}")
    return {"video_s": round(vdur, 2), "voice_s": round(vo_dur, 2),
            "cut_s": round(max(0.0, offset_s + vo_dur - vdur), 2)}


# ----- scriptul vocii (opțional, LLM) ---------------------------------------------------------------------------
SCRIPT_SYSTEM = """Scrii textul de voiceover pentru o reclamă video scurtă în care apare un artist muzical cu un produs.
Textul e citit de o voce (ElevenLabs) peste video, deci:
- se încadrează în durata dată: cel mult ~2,3 cuvinte pe secundă, lasă 1–2 s de respiro la final pentru logo;
- fraze scurte, naturale, ca o reclamă reală, fără clișee goale („descoperă”, „experiența supremă”);
- numește produsul și brandul o dată, spre final; ultima frază e un îndemn concret sau semnătura brandului;
- fără indicații de regie, fără emoji, fără ghilimele; doar textul de citit;
- limba cerută.
Întorci JSON: {"script": "...", "cuvinte": n, "secunde_estimate": n}."""

SCRIPT_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["script", "cuvinte", "secunde_estimate"],
                 "properties": {"script": {"type": "string"}, "cuvinte": {"type": "integer"},
                                "secunde_estimate": {"type": "number"}}}


def script(brief, duration_s, lang="ro", tone=None):
    from llm import chat_json
    max_words = max(6, int((duration_s - 1.5) * 2.3))
    user = json.dumps({**brief, "durata_s": duration_s, "limba": lang, "ton": tone, "maxim_cuvinte": max_words},
                      ensure_ascii=False)

    def check(d):
        n = len(d["script"].split())
        return f"Prea lung: {n} cuvinte, maxim {max_words}." if n > max_words else None

    creative = os.getenv("LLM_CREATIVE_MODEL")
    return chat_json(SCRIPT_SYSTEM, user, SCRIPT_SCHEMA, name="voiceover", check=check, retries=3,
                     **({"model": creative} if creative else {}))


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="voiceover: mixează un mp3 peste un mp4 (sau generează cu ElevenLabs)")
    ap.add_argument("video")
    ap.add_argument("--voice-file")
    ap.add_argument("--text")
    ap.add_argument("--voice-id")
    ap.add_argument("--bg", type=float, default=0.35)
    ap.add_argument("--offset", type=float, default=0.0)
    ap.add_argument("-o", "--out", default="out/voiceover.mp4")
    a = ap.parse_args()
    voice = a.voice_file
    if not voice:
        voice = tts(a.text, a.voice_id, "out/vo_tts.mp3")
    print(mix(a.video, voice, a.out, bg=a.bg, offset_s=a.offset))
