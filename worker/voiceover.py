"""Voiceover pentru video-urile campaniilor: voce din MP3 încărcat sau generată cu ElevenLabs, mixată peste video.

ElevenLabs (cheia: ELEVENLABS_API_KEY pe worker):
  GET  https://api.elevenlabs.io/v2/voices                     → vocile contului (premade + clonate)
  POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}  → mp3 (model ELEVENLABS_MODEL, implicit eleven_v4)

Eleven v4 (și v3): stările se scriu în text ca taguri audio în engleză, în paranteze pătrate, înaintea replicii:
„[warmly] [softly] Mă întorc aici. [short pause] …”. Nu are SSML și nici setările style / speed; pauzele sunt
taguri ([pause], [short pause], [long pause]). Pentru modelele vechi (eleven_multilingual_v2) tagurile se scot.

Mixarea (ffmpeg): sunetul original al video-ului coboară la `bg` (0–1) și se mai „înmoaie” cât vorbește vocea
(sidechain ducking); vocea pornește la `offset_s`. Imaginea se copiază neatinsă; durata rămâne a video-ului.
"""
import json
import os
import re
import subprocess
from pathlib import Path

import requests

API = "https://api.elevenlabs.io"
MODEL = os.getenv("ELEVENLABS_MODEL", "eleven_v4")
TAG = re.compile(r"\[([^\[\]]{1,40})\]")
PAUSE_S = {"pause": 0.5, "short pause": 0.3, "long pause": 1.0}


def tagged(model=None):
    """Modelul înțelege taguri audio ([whispers], [excited] …)?"""
    return (model or MODEL).startswith(("eleven_v3", "eleven_v4"))


def strip_tags(text):
    return re.sub(r"\s{2,}", " ", TAG.sub(" ", text)).strip()


def spoken_words(text):
    return len(strip_tags(text).split())


def pause_s(text):
    return sum(PAUSE_S.get(m.strip().lower(), 0.0) for m in TAG.findall(text))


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
    """Text → mp3 (44.1 kHz, 128 kbps). Costă caractere din contul ElevenLabs.
    v4/v3: tagurile rămân în text, doar stability + similarity; altfel tagurile se scot și se trimit style/speed."""
    vs = {"stability": round(min(1.0, max(0.0, stability)), 2), "similarity_boost": similarity, "use_speaker_boost": True}
    if not tagged():
        text = strip_tags(text)
        vs.update(style=style, speed=round(min(1.2, max(0.7, speed)), 2))
    r = requests.post(f"{API}/v1/text-to-speech/{voice_id}", headers={**_h(), "Accept": "audio/mpeg"},
                      params={"output_format": "mp3_44100_128"},
                      json={"text": text, "model_id": MODEL, "voice_settings": vs},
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
Pregătești TOT ce trebuie pentru ElevenLabs v4, ca vocea să sune ca un actor bun într-o reclamă reală și să încapă
exact pe clip.

1. `replici`: textul împărțit în replici scurte (o frază sau o jumătate de frază fiecare), în limba cerută.
   Fraze naturale, fără clișee goale („descoperă”, „experiența supremă”). Produsul și brandul numite o dată, spre
   final; ultima replică e un îndemn concret sau semnătura brandului. Fără emoji sau ghilimele.
   Totalul cuvintelor rostite: cel mult `maxim_cuvinte`. Dacă există `regie_video` (shot list cu timpi), replicile
   urmează cadrele: momentele artistului, apoi numele produsului pe cadrul cu produsul.
   Text pregătit pentru citire: numere și simboluri în litere, abrevieri desfăcute, nume străine scrise cum se
   pronunță în limba vocii doar dacă altfel ar fi citite greșit; virgule și puncte unde vrei respirații.
2. Pentru FIECARE replică, `stari`: 1–3 taguri audio ElevenLabs, în ENGLEZĂ, fără paranteze (le pun eu), care spun
   CUM se rostește replica: emoția și intenția momentului din reclamă, cum trece emoția de la o replică la alta.
   Doar despre voce:
   - emoție / atitudine: warmly, tenderly, nostalgic, dreamy, confident, playful, mischievously, excited, proud,
     hopeful, sincere, seductive, calm, amused, in awe;
   - cum vorbește: softly, whispers, quietly, breathy, slowly, intimate, matter-of-fact, smiling, low voice;
   - reacții (rar, cel mult una-două în toată reclama, doar unde e firesc): sighs, exhales, soft laugh, chuckles;
   - pauze, ca tag separat când vrei liniște înainte de replică: short pause, pause, long pause.
   Interzis: acțiuni fizice sau decor (standing, walking, music, wind, applause), efecte sonore, SSML.
   Tagurile pot fi și descriptive scurte („warm, low voice”), cel mult 4 cuvinte fiecare.
   `nota`: 3–8 cuvinte în română despre intenția replicii (pentru om, nu se citește).
3. `voce`: dintre `voci_disponibile`, voice_id-ul potrivit cu artistul și brandul (vocea artistului dacă există și
   textul e la persoana întâi, altfel genul vocii după artist / ton). Explică pe scurt în `de_ce_vocea`.
   Dacă lista e goală, întoarce "".
4. `stability` 0.2–0.6 (mic = mai expresiv, emoțiile din taguri ies mai tare; ~0.5 natural).
5. `start_s`: la ce secundă din video începe vocea (de obicei 0.3–1.5, după primul cadru).
Întorci JSON după schemă."""

PREP_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["replici", "voce", "de_ce_vocea", "stability", "start_s", "secunde_estimate"],
    "properties": {
        "replici": {"type": "array", "minItems": 1, "maxItems": 12, "items": {
            "type": "object", "additionalProperties": False, "required": ["stari", "text", "nota"],
            "properties": {"stari": {"type": "array", "maxItems": 3, "items": {"type": "string"}},
                           "text": {"type": "string"}, "nota": {"type": "string"}}}},
        "voce": {"type": "string"}, "de_ce_vocea": {"type": "string"},
        "stability": {"type": "number"}, "start_s": {"type": "number"}, "secunde_estimate": {"type": "number"},
    },
}

_BANNED = re.compile(r"\b(music|wind|applause|standing|walking|sitting|pacing|grinning|footsteps|sfx|sound|background)\b", re.I)
_TAG_OK = re.compile(r"^[a-z][a-z ,'-]{1,38}$")


def _creative():
    m = os.getenv("LLM_CREATIVE_MODEL")
    return {"model": m} if m else {}


def max_words(room_s, lang="ro"):
    return max(5, int(room_s * WPS.get(lang, 2.4) * 0.95))


def clean_tag(t):
    return re.sub(r"\s+", " ", t.strip().strip("[]").lower())


def build_text(replici):
    """Replicile cu stările → textul pentru ElevenLabs v4: „[warmly] [softly] Replica. [short pause] [proud] …”"""
    parts = []
    for r in replici:
        tags = " ".join(f"[{clean_tag(t)}]" for t in r.get("stari", []) if clean_tag(t))
        parts.append(f"{tags} {r['text'].strip()}".strip())
    return " ".join(parts)


def _effective_words(text, lang):
    """cuvinte rostite + pauzele din taguri convertite în „cuvinte” (pentru încadrare)."""
    return spoken_words(text) + pause_s(text) * WPS.get(lang, 2.4)


def _tag_problem(replici):
    for r in replici:
        for t in r["stari"]:
            c = clean_tag(t)
            if not _TAG_OK.match(c) or len(c.split()) > 4:
                return f"Tag invalid „{t}”: engleză, litere mici, cel mult 4 cuvinte, fără paranteze."
            if _BANNED.search(c):
                return f"Tag „{t}” nu e despre voce (fără acțiuni, decor, muzică sau efecte)."
    return None


def prepare(brief, video_s, lang="ro", tone=None, voices_list=None, start_s=None):
    """→ {replici, tts_text, script, voce, de_ce_vocea, setari, start_s, secunde_estimate, maxim_cuvinte, room_s, model}"""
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
        n = _effective_words(build_text(d["replici"]), lang)
        if n > mw:
            return f"Prea lung: {n:.0f} cuvinte (cu pauzele), maxim {mw}."
        if any(not r["stari"] for r in d["replici"]):
            return "Fiecare replică are cel puțin o stare."
        if ids and d["voce"] not in ids:
            return "`voce` trebuie să fie un voice_id din voci_disponibile."
        return _tag_problem(d["replici"])

    d = chat_json(PREP_SYSTEM, user, PREP_SCHEMA, name="voiceover_prep", check=check, retries=3, **_creative())
    for r in d["replici"]:
        r["stari"] = [clean_tag(t) for t in r["stari"] if clean_tag(t)]
    d["tts_text"] = build_text(d["replici"])
    d["script"] = strip_tags(d["tts_text"])
    d["setari"] = {"stability": round(min(0.8, max(0.1, d.pop("stability"))), 2), "style": 0.0, "speed": 1.0}
    d["start_s"] = round(min(max(0.0, d["start_s"]), max(0.0, video_s - 3)), 1) if start_s is None else start_s
    d["maxim_cuvinte"], d["room_s"], d["model"] = mw, round(video_s - d["start_s"] - TAIL_S, 1), MODEL
    return d


def shorten(text, words, lang="ro"):
    """Același mesaj în cel mult `words` cuvinte rostite; tagurile de stare [..] rămân la replicile păstrate."""
    from llm import chat_json
    schema = {"type": "object", "additionalProperties": False, "required": ["tts_text"],
              "properties": {"tts_text": {"type": "string"}}}
    sys_ = ("Scurtează textul de voiceover la cel mult N cuvinte rostite (tagurile din paranteze pătrate nu se "
            "numără), în aceeași limbă. Păstrează numele produsului, brandul și îndemnul final, și tagurile de stare "
            "în engleză, în paranteze pătrate, înaintea replicilor păstrate (poți scoate pauze). Același stil de "
            "citire (numere în litere). JSON.")

    def check(d):
        n = _effective_words(d["tts_text"], lang)
        return f"{n:.0f} cuvinte (cu pauzele), maxim {words}." if n > words else None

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
        print(f"voiceover: încercarea {calls}: {d:.2f}s / {room_s:.2f}s · {MODEL} · {spoken_words(text)} cuvinte", flush=True)
        if d <= room_s or calls >= max_calls:
            break
        need = st["speed"] * d / room_s * 1.03
        if not tagged() and need <= 1.2:              # v2: viteza din ElevenLabs
            st["speed"] = round(need, 2)
        elif d / room_s <= 1.12 and calls >= 1 and tagged():
            break                                     # v4: o depășire mică o rezolvă atempo, fără altă generare
        else:                                         # text mai scurt (tagurile rămân)
            words = max(4, int(_effective_words(text, lang) * room_s / d * 0.9))
            text, shortened = shorten(text, words, lang), True
            if not tagged():
                st["speed"] = min(1.1, max(st["speed"], 1.0))
    factor = d / room_s if d > room_s else 1.0
    if 1.0 < factor <= 1.12:
        tempo(trimmed, out, factor)
        d = duration(out)
    else:
        Path(out).write_bytes(trimmed.read_bytes())
    for f in (raw, trimmed):
        f.unlink(missing_ok=True)
    return {"voice_s": round(d, 2), "room_s": round(room_s, 2), "speed": 1.0 if tagged() else st["speed"], "model": MODEL, "calls": calls, "text": text,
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
