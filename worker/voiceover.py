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


def tts(text, voice_id, out, stability=0.45, similarity=0.8, style=0.3, speed=1.0):
    """Text → mp3 (44.1 kHz, 128 kbps). Costă caractere din contul ElevenLabs. speed: 0.7–1.2."""
    r = requests.post(f"{API}/v1/text-to-speech/{voice_id}", headers={**_h(), "Accept": "audio/mpeg"},
                      params={"output_format": "mp3_44100_128"},
                      json={"text": text, "model_id": MODEL,
                            "voice_settings": {"stability": stability, "similarity_boost": similarity,
                                               "style": style, "use_speaker_boost": True,
                                               "speed": round(min(1.2, max(0.7, speed)), 2)}},
                      timeout=180)
    if r.status_code >= 400:
        raise RuntimeError(f"ElevenLabs TTS {r.status_code}: {r.text[:300]}")
    Path(out).write_bytes(r.content)
    return out


def _ff(args):
    p = subprocess.run(["ffmpeg", "-y", "-v", "error", *args], capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f"ffmpeg: {p.stderr[-300:]}")


def trim_silence(src, out):
    """Taie liniștea de la început și de la final (ca durata măsurată să fie vorbirea reală)."""
    sr = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05"
    _ff(["-i", str(src), "-af", f"{sr},areverse,{sr},areverse", "-c:a", "libmp3lame", "-b:a", "192k", str(out)])
    return out


def tempo(src, out, factor):
    _ff(["-i", str(src), "-af", f"atempo={factor:.3f}", "-c:a", "libmp3lame", "-b:a", "192k", str(out)])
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


# ----- regizorul vocii (LLM): script + input ElevenLabs + vocea recomandată ------------------------------------
WPS = {"ro": 2.3, "en": 2.5, "es": 2.6, "fr": 2.5, "it": 2.5, "de": 2.2}   # cuvinte / s la viteză 1.0, ritm de reclamă
TAIL_S = 1.0          # ultima secundă rămâne liberă (logo / packshot)

PREP_SYSTEM = """Ești regizorul de voce al unei reclame video scurte în care apare un artist muzical cu un produs.
Pregătești TOT ce trebuie pentru ElevenLabs, ca vocea să sune ca o reclamă reală și să încapă exact pe clip.

1. `script`: textul citit, în limba cerută. Fraze scurte, naturale, fără clișee goale („descoperă”, „experiența
   supremă”). Produsul și brandul numite o dată, spre final; ultima frază e un îndemn concret sau semnătura brandului.
   Fără indicații de regie, emoji sau ghilimele. Cel mult `maxim_cuvinte` cuvinte (calculat pe durata disponibilă).
   Dacă există `regie_video` (shot list cu timpi), ritmul textului urmează cadrele: frazele cad pe momentele
   artistului, numele produsului pe cadrul cu produsul.
2. `tts_text`: același text pregătit pentru citire: numerele și simbolurile scrise în litere, abrevierile desfăcute,
   numele de brand străine scrise cum se pronunță în limba vocii doar dacă altfel ar fi citite greșit, virgule și
   puncte unde vrei respirații, „—” pentru o pauză scurtă. Fără SSML, fără taguri.
3. `voce`: dintre `voci_disponibile`, alege voice_id-ul care se potrivește cel mai bine cu artistul și brandul
   (genul vocii ca al artistului dacă vorbește în numele lui, altfel ce cere tonul) și explică pe scurt de ce.
   Dacă lista e goală, întoarce "".
4. `setari`: stability 0.3–0.7 (mai mic = mai expresiv), style 0–0.6, speed 0.9–1.1.
5. `start_s`: la ce secundă din video să înceapă vocea (de obicei 0.3–1.5, după primul cadru).
Întorci JSON după schemă."""

PREP_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["script", "tts_text", "voce", "de_ce_vocea", "setari", "start_s", "secunde_estimate"],
    "properties": {
        "script": {"type": "string"}, "tts_text": {"type": "string"},
        "voce": {"type": "string"}, "de_ce_vocea": {"type": "string"},
        "setari": {"type": "object", "additionalProperties": False, "required": ["stability", "style", "speed"],
                   "properties": {"stability": {"type": "number"}, "style": {"type": "number"},
                                  "speed": {"type": "number"}}},
        "start_s": {"type": "number"}, "secunde_estimate": {"type": "number"},
    },
}


def _creative():
    m = os.getenv("LLM_CREATIVE_MODEL")
    return {"model": m} if m else {}


def max_words(room_s, lang="ro"):
    return max(5, int(room_s * WPS.get(lang, 2.4) * 0.95))


def prepare(brief, video_s, lang="ro", tone=None, voices_list=None, start_s=None):
    """→ {script, tts_text, voce, de_ce_vocea, setari, start_s, secunde_estimate, maxim_cuvinte, room_s}"""
    from llm import chat_json
    start = 0.6 if start_s is None else start_s
    room = max(2.0, video_s - start - TAIL_S)
    mw = max_words(room, lang)
    vs = [{"voice_id": v["voice_id"], "name": v.get("name"), "category": v.get("category"),
           **{k: v["labels"][k] for k in ("gender", "age", "accent", "descriptive", "use_case") if v.get("labels", {}).get(k)}}
          for v in (voices_list or [])][:60]
    ids = {v["voice_id"] for v in vs}
    user = json.dumps({**brief, "durata_video_s": video_s, "secunde_disponibile": round(room, 1), "limba": lang,
                       "ton": tone, "maxim_cuvinte": mw, "voci_disponibile": vs}, ensure_ascii=False)

    def check(d):
        n = len(d["tts_text"].split())
        if n > mw:
            return f"Prea lung: {n} cuvinte, maxim {mw}."
        if ids and d["voce"] not in ids:
            return "`voce` trebuie să fie un voice_id din voci_disponibile."
        return None

    d = chat_json(PREP_SYSTEM, user, PREP_SCHEMA, name="voiceover_prep", check=check, retries=3, **_creative())
    st = d["setari"]
    d["setari"] = {"stability": min(0.8, max(0.2, st["stability"])), "style": min(0.7, max(0.0, st["style"])),
                   "speed": min(1.15, max(0.85, st["speed"]))}
    d["start_s"] = round(min(max(0.0, d["start_s"]), max(0.0, video_s - 3)), 1) if start_s is None else start_s
    d["maxim_cuvinte"], d["room_s"] = mw, round(video_s - d["start_s"] - TAIL_S, 1)
    return d


def shorten(text, words, lang="ro"):
    """Același mesaj în cel mult `words` cuvinte (produsul, brandul și îndemnul rămân)."""
    from llm import chat_json
    schema = {"type": "object", "additionalProperties": False, "required": ["tts_text"],
              "properties": {"tts_text": {"type": "string"}}}
    sys_ = ("Scurtează textul de voiceover la cel mult N cuvinte, în aceeași limbă, păstrând numele produsului, "
            "brandul și îndemnul final; același stil de citire (numere în litere, pauze cu virgule și „—”). JSON.")

    def check(d):
        n = len(d["tts_text"].split())
        return f"{n} cuvinte, maxim {words}." if n > words else None

    return chat_json(sys_, json.dumps({"N": words, "limba": lang, "text": text}, ensure_ascii=False), schema,
                     name="voiceover_scurt", check=check, retries=3, **_creative())["tts_text"]


def fit_tts(text, voice_id, out, room_s, lang="ro", settings=None, max_calls=3, work=None):
    """Vocea care ÎNCAPE în room_s secunde: generează, măsoară (fără liniști), apoi la nevoie mărește viteza
    (până la 1.2), scurtează textul (LLM) și, la final, accelerează ușor cu atempo (≤ 1.12). Cel mult `max_calls`
    apeluri ElevenLabs. → {voice_s, room_s, speed, calls, text, shortened, tempo, fits}"""
    st = {"stability": 0.45, "style": 0.3, "speed": 1.0, **(settings or {})}
    work = Path(work or Path(out).parent)
    raw, trimmed = work / (Path(out).stem + "_raw.mp3"), work / (Path(out).stem + "_trim.mp3")
    calls, shortened, d = 0, False, 0.0
    while True:
        tts(text, voice_id, raw, stability=st["stability"], style=st["style"], speed=st["speed"])
        calls += 1
        trim_silence(raw, trimmed)
        d = duration(trimmed)
        print(f"voiceover: încercarea {calls}: {d:.2f}s / {room_s:.2f}s · viteză {st['speed']:.2f} · {len(text.split())} cuvinte", flush=True)
        if d <= room_s or calls >= max_calls:
            break
        need = st["speed"] * d / room_s * 1.03
        if need <= 1.2:
            st["speed"] = round(need, 2)
        else:                                         # nici la 1.2 nu încape: text mai scurt
            words = max(4, int(len(text.split()) * room_s / d * 0.9))
            text, shortened = shorten(text, words, lang), True
            st["speed"] = min(1.1, max(st["speed"], 1.0))
    factor = d / room_s if d > room_s else 1.0
    if 1.0 < factor <= 1.12:
        tempo(trimmed, out, factor)
        d = duration(out)
    else:
        Path(out).write_bytes(trimmed.read_bytes())
    for f in (raw, trimmed):
        f.unlink(missing_ok=True)
    return {"voice_s": round(d, 2), "room_s": round(room_s, 2), "speed": st["speed"], "calls": calls, "text": text,
            "shortened": shortened, "tempo": round(factor, 3) if factor > 1.0 else 1.0, "fits": d <= room_s + 0.05}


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
