"""Randare clipuri 9:16 (1080x1920) cu ffmpeg. Template-uri: karaoke, pov, beat_montage.

Textul (versuri, POV, titluri) e randat cu Pillow ca PNG-uri transparente și suprapus peste fundal,
pentru că ffmpeg din Homebrew nu are drawtext / libass. Așa merge identic local și pe Railway.

Utilizare:
    python render.py --audio piesa.mp3 --segments segments.json --concepts concepts.json --concept con_1_1 \
                     [--assets assets/videoclip.mp4 poza1.jpg ...] [--subtitles word|phrase] [--out out/clip.mp4]
"""
import argparse
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import shots as shots_lib

W, H, FPS = 1080, 1920, 30
FONTS = Path(__file__).resolve().parent / "fonts"  # incluse în repo (OFL), merg identic pe Mac și pe Railway
FONT_BOLD = os.getenv("RENDER_FONT", str(FONTS / "Poppins-ExtraBold.ttf"))
FONT_TEXT = os.getenv("RENDER_FONT_TEXT", str(FONTS / "Poppins-Bold.ttf"))
FONT_IMPACT = os.getenv("RENDER_FONT_DISPLAY", str(FONTS / "Anton-Regular.ttf"))
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
SUNG, UNSUNG, STROKE = (255, 214, 10, 255), (255, 255, 255, 255), (0, 0, 0, 255)
DIM, DIM_STROKE = (255, 255, 255, 150), (0, 0, 0, 150)   # cuvintele care urmează
# zona sigură TikTok / Reels: sus ~220 px (bara de stare), dreapta ~150 px (butoanele), jos ~440 px (descriere)
SAFE_L, SAFE_R = 70, W - 150
CX, SAFE_W = (SAFE_L + SAFE_R) // 2, SAFE_R - SAFE_L - 40
ACCENT = {"karaoke": (255, 214, 10), "pov": (198, 242, 78), "montage": (255, 214, 10)}
POP_S = 0.09   # cât timp cuvântul nou e mărit („pop”)
FONT_SETS = {   # font text / font titlu mare
    "poppins": (str(FONTS / "Poppins-ExtraBold.ttf"), str(FONTS / "Anton-Regular.ttf")),
    "anton": (str(FONTS / "Anton-Regular.ttf"), str(FONTS / "Anton-Regular.ttf")),
}
LYRICS_Y = {"top": 640, "middle": 1000, "bottom": 1300}


class Look:
    """Cum arată textul într-un clip. Implicit pe template; `style` (opțional, din cererea /render) suprascrie:
    lyrics word|phrase|none, header bool, text_scale 0.6-1.6, accent / text_color "#RRGGBB",
    font poppins|anton, position top|middle|bottom, progress_bar bool, beat_zoom bool."""

    def __init__(self, template_style, subtitles="word", style=None):
        st = style or {}
        self.kind = template_style
        default_lyrics = {"karaoke": subtitles, "pov": "none", "montage": subtitles}[template_style]
        self.lyrics = st.get("lyrics") if st.get("lyrics") in ("word", "phrase", "none") else default_lyrics
        self.header = bool(st.get("header", True))
        try:
            self.scale = min(1.6, max(0.6, float(st.get("text_scale", 1.0))))
        except (TypeError, ValueError):
            self.scale = 1.0
        self.accent = _hex(st.get("accent")) or ACCENT[template_style]
        self.text = _hex(st.get("text_color")) or (255, 255, 255)
        font_key = st.get("font") if st.get("font") in FONT_SETS else "poppins"
        self.font_text, self.font_display = FONT_SETS[font_key]
        if font_key == "poppins" and template_style == "montage":
            self.font_text = self.font_display          # montajul: implicit Anton, mare
        pos = st.get("position")
        self.pos = pos if pos in LYRICS_Y else None
        default_y = {"karaoke": 1180, "pov": 1300, "montage": 1000}[template_style]
        self.lyrics_y = LYRICS_Y.get(pos, default_y)
        self.progress = bool(st.get("progress_bar", True))
        self.zoom = bool(st.get("beat_zoom", True))
        # text editat de om (editorul de pe cronologie): înlocuiește titlul conceptului / versurile automate
        ht = st.get("header_text")
        self.header_text = ht.strip()[:160] if isinstance(ht, str) else None
        self.cues = _cues(st.get("text_cues"))

    @property
    def fill(self):
        return self.text + (255,)

    @property
    def dim(self):
        return self.text + (150,)


MAX_CUES = 40


def _cues(raw):
    """`text_cues`: [{start_s, end_s, text, position top|middle|bottom, words?}] cu timpi relativi la începutul
    clipului. `words` (opțional, [{w, start_s, end_s}] relativi) = versul neatins → evidențiere pe cuvânt.
    None dacă lipsește (atunci versurile sunt automate); listă goală = fără text pe cronologie."""
    if not isinstance(raw, list):
        return None
    out = []
    for c in raw[:MAX_CUES]:
        if not isinstance(c, dict):
            continue
        try:
            a, b = max(0.0, float(c.get("start_s"))), float(c.get("end_s"))
        except (TypeError, ValueError):
            continue
        text = strip_unsupported(str(c.get("text") or ""))[:140]
        if not text or b - a < 0.1:
            continue
        pos = c.get("position") if c.get("position") in LYRICS_Y else "bottom"
        words = None
        if isinstance(c.get("words"), list):
            try:
                words = [{"w": str(w["w"]), "start_s": float(w["start_s"]), "end_s": float(w["end_s"])}
                         for w in c["words"] if isinstance(w, dict)]
            except (KeyError, TypeError, ValueError):
                words = None
            # cuvintele contează doar dacă formează exact textul (altfel textul a fost editat)
            if words and " ".join(w["w"] for w in words).split() != text.split():
                words = None
        out.append({"start_s": a, "end_s": b, "text": text, "position": pos, "words": words or None})
    return sorted(out, key=lambda c: c["start_s"])


def _hex(v):
    if not isinstance(v, str):
        return None
    v = v.strip().lstrip("#")
    if len(v) != 6:
        return None
    try:
        return tuple(int(v[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return None
PHRASE_GAP = 0.35   # pauză (s) care desparte două fraze
PHRASE_MAX_WORDS = 7


# ---------- utilitare ----------

def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"ffmpeg a eșuat:\n{p.stderr[-2500:]}")
    return p.stdout


def probe_duration(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)])
    return float(out.strip())


@lru_cache(maxsize=1)
def cpu_limit():
    """Câte procesoare are de fapt containerul (cgroup), nu câte are mașina gazdă.
    Pe Railway os.cpu_count() vede toată mașina; ffmpeg pornea prea multe fire și se sufoca."""
    env = os.getenv("RENDER_THREADS")
    if env:
        return max(1, int(env))
    try:
        quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()[:2]
        if quota != "max":
            return max(1, round(int(quota) / int(period)))
    except (OSError, ValueError):
        pass
    try:
        return max(1, len(os.sched_getaffinity(0)))
    except AttributeError:
        return os.cpu_count() or 1


@lru_cache(maxsize=1)
def video_encoder():
    want = os.getenv("VIDEO_ENCODER", "h264_videotoolbox")
    encoders = run(["ffmpeg", "-hide_banner", "-encoders"])
    return want if f" {want} " in encoders else "libx264"


@lru_cache(maxsize=32)
def font(path, size):
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default(size)


def wrap(text, fnt, max_w):
    lines, cur = [], []
    for word in text.split():
        trial = " ".join(cur + [word])
        if cur and fnt.getlength(trial) > max_w:
            lines.append(cur)
            cur = [word]
        else:
            cur.append(word)
    if cur:
        lines.append(cur)
    return lines


def fit(text, path, size, max_w, max_lines):
    """Cel mai mare font (≤ size) la care textul încape în max_lines rânduri."""
    while size > 28:
        f = font(path, size)
        lines = wrap(text, f, max_w)
        if len(lines) <= max_lines:
            return f, lines
        size -= 4
    f = font(path, size)
    return f, wrap(text, f, max_w)[:max_lines]


# ---------- text ----------

def phrases(words, start, end):
    """Grupează cuvintele segmentului în fraze de afișat.

    1. vers nou la majusculă (whisper/corectarea pun majusculă la începutul versului) sau la pauză;
    2. bucățile de 1-2 cuvinte se lipesc de fraza dinainte (coada versului), dacă nu e pauză mare;
    3. frazele lungi se împart în două jumătăți egale.
    """
    ws = [w for w in words if start - 0.05 <= w["start_s"] <= end]
    raw, cur = [], []
    for w in ws:
        if cur and (w["w"][:1].isupper() or w["start_s"] - cur[-1]["end_s"] >= PHRASE_GAP):
            raw.append(cur)
            cur = []
        cur.append(w)
    if cur:
        raw.append(cur)

    merged = []
    for ph in raw:
        if merged and len(ph) <= 2 and ph[0]["start_s"] - merged[-1][-1]["end_s"] < 0.6 \
                and len(merged[-1]) + len(ph) <= PHRASE_MAX_WORDS + 2:
            merged[-1] = merged[-1] + ph
        else:
            merged.append(ph)
    # o primă frază de 1-2 cuvinte (coada versului dinaintea hook-ului) se lipește de următoarea
    if len(merged) > 1 and len(merged[0]) <= 2 and not merged[0][0]["w"][:1].isupper():
        merged[1] = merged[0] + merged[1]
        merged.pop(0)

    out = []
    for ph in merged:
        while len(ph) > PHRASE_MAX_WORDS + 2:
            half = (len(ph) + 1) // 2
            out.append(ph[:half])
            ph = ph[half:]
        out.append(ph)
    return out


def strip_unsupported(text):
    """Scoate emoji și simbolurile pe care fontul text nu le are (altfel apar ca pătrățele)."""
    out = "".join(ch for ch in text if not (ord(ch) >= 0x1F000 or 0x2600 <= ord(ch) <= 0x27BF
                                            or ord(ch) in (0xFE0F, 0x200D) or 0x2B00 <= ord(ch) <= 0x2BFF))
    return " ".join(out.split())


def draw_header(d, text, style, lk):
    text = strip_unsupported(text or "")
    if not text or not lk.header:
        return
    sc = lk.scale
    if style == "pov":  # cutie albă cu text negru, ca pe TikTok
        f, lines = fit(text, lk.font_text, int(62 * sc), SAFE_W - 60, 4)
        lh = int(f.size * 1.22)
        box_h = lh * len(lines) + 56
        widths = [f.getlength(" ".join(l)) for l in lines]
        box_w = int(max(widths)) + 72
        # fără versuri, „Poziție” mută caseta (cu versuri, poziția e a versurilor și caseta rămâne sus)
        pos = lk.pos if lk.lyrics == "none" else None
        y0 = {"middle": 960 - box_h // 2, "bottom": 1480 - box_h}.get(pos, 300)
        x0 = CX - box_w // 2
        d.rounded_rectangle([x0, y0, x0 + box_w, y0 + box_h], radius=28, fill=(255, 255, 255, 240))
        for k, l in enumerate(lines):
            t = " ".join(l)
            d.text((CX - f.getlength(t) / 2, y0 + 28 + k * lh), t, font=f, fill=(0, 0, 0, 255))
    elif style == "montage":  # text mare, centrat
        f, lines = fit(text.upper(), lk.font_display, int(118 * sc), SAFE_W, 3)
        lh = int(f.size * 1.08)
        y = 900 - lh * len(lines) // 2
        for k, l in enumerate(lines):
            t = " ".join(l)
            d.text((CX - f.getlength(t) / 2, y + k * lh), t, font=f, fill=lk.fill, stroke_width=7, stroke_fill=STROKE)
    else:  # karaoke: titlu mic sus
        f, lines = fit(text, FONT_TEXT if lk.font_text == FONT_BOLD else lk.font_text, int(50 * sc), SAFE_W, 2)
        lh = int(f.size * 1.25)
        for k, l in enumerate(lines):
            t = " ".join(l)
            d.text((CX - f.getlength(t) / 2, 250 + k * lh), t, font=f, fill=lk.fill, stroke_width=5, stroke_fill=STROKE)


def draw_lyrics(d, phrase_words, sung, style, lk, pop=False, highlight=True, y=None):
    """Fraza curentă. Cuvântul cântat acum: casetă colorată (mărită scurt la început = „pop”);
    cele deja cântate: alb; cele care urmează: alb estompat. Fără `highlight`: toată fraza albă."""
    if not phrase_words:
        return
    if style == "montage":   # 1-3 cuvinte mari, Anton
        path, size, max_lines = lk.font_text, 150, 2
        words = [w["w"].upper() for w in phrase_words]
    else:
        path, size, max_lines = lk.font_text, (84 if style == "karaoke" else 68), 3
        words = [w["w"] for w in phrase_words]
    if path == FONT_SETS["anton"][0] and style != "montage":
        words = [w.upper() for w in words]
        size = int(size * 1.25)
    size, y_center = int(size * lk.scale), (y if y is not None else lk.lyrics_y)
    f, lines = fit(" ".join(words), path, size, SAFE_W - int(size * 0.4), max_lines)
    lh = int(f.size * 1.32)
    space = f.getlength(" ") + f.size * 0.12        # puțin aer, ca să încapă caseta
    cur = sung - 1 if highlight else -1
    accent = lk.accent
    ref = d.textbbox((0, 0), "ĂÎg", font=f, anchor="ls")          # înălțimea casetei, la fel pentru toate cuvintele
    stroke = 7 if style == "montage" else 6
    # poziții (cuvânt, x, baseline); întâi caseta, apoi tot textul peste ea
    placed, k = [], 0
    baseline = y_center - lh * len(lines) // 2 + f.size
    for line in lines:
        x = CX - (sum(f.getlength(w) for w in line) + space * (len(line) - 1)) / 2
        for word in line:
            placed.append((k, word, x, baseline))
            x += f.getlength(word) + space
            k += 1
        baseline += lh
    fb = font(path, int(f.size * 1.08)) if pop else f
    for k, word, x, bl in placed:
        if k == cur:
            rb = ref if fb is f else d.textbbox((0, 0), "ĂÎg", font=fb, anchor="ls")
            cx, bw = x + f.getlength(word) / 2, fb.getlength(word)
            pad_x, pad_y = int(f.size * 0.16), int(f.size * 0.10)
            d.rounded_rectangle([cx - bw / 2 - pad_x, bl + rb[1] - pad_y, cx + bw / 2 + pad_x, bl + rb[3] + pad_y],
                                radius=int(f.size * 0.2), fill=accent + (255,))
    for k, word, x, bl in placed:
        if k == cur:
            cx = x + f.getlength(word) / 2
            d.text((cx - fb.getlength(word) / 2, bl), word, font=fb, fill=(0, 0, 0, 255), anchor="ls")
        else:
            done = k < cur or not highlight
            d.text((x, bl), word, font=f, fill=lk.fill if done else lk.dim, anchor="ls",
                   stroke_width=stroke, stroke_fill=STROKE if done else DIM_STROKE)


@lru_cache(maxsize=16)
def shade(style, lyrics_y=None, lyrics=True):
    """Gradient întunecat sub text (lizibil peste orice fundal)."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if style == "montage":
        return img
    col = Image.new("L", (1, H), 0)
    bands = [(0, 520, 130, True)] if style == "karaoke" else []
    if lyrics and lyrics_y is not None:
        if lyrics_y >= 1100:
            bands.append((lyrics_y - 330, H, 170, False))
        else:   # versuri sus / la mijloc: bandă în jurul lor
            bands += [(lyrics_y - 320, lyrics_y, 150, False), (lyrics_y, lyrics_y + 320, 150, True)]
    for y0, y1, amax, top in bands:
        for y in range(y0, y1):
            r = (y1 - y) / (y1 - y0) if top else (y - y0) / (y1 - y0)
            col.putpixel((0, y), max(col.getpixel((0, y)), int(amax * min(1.0, r * 1.4))))
    img.putalpha(col.resize((W, H)))
    return img


def chunk(ph, n):
    """Împarte frazele în bucăți de câte cel mult n cuvinte (montaj: puține cuvinte, mari)."""
    out = []
    for p in ph:
        k = (len(p) + n - 1) // n
        size = (len(p) + k - 1) // k
        out += [p[i:i + size] for i in range(0, len(p), size)]
    return out


def write_concat(tmp, entries):
    lst = tmp / "overlay.txt"
    lines = [f"file '{p}'\nduration {d:.4f}" for p, d in entries]
    lines.append(f"file '{entries[-1][0]}'")  # concat demuxer ignoră durata ultimei intrări
    lst.write_text("\n".join(lines) + "\n")
    return lst


def overlay_cues(tmp, header, style, lk, dur):
    """Ca overlay_track, dar textul vine din editor (lk.cues): fiecare replică la poziția și în intervalul ei.
    Replicile cu `words` (versul neatins) păstrează evidențierea pe cuvânt; cele editate apar întregi."""
    cues = []
    for c in lk.cues:
        if c["start_s"] < dur:
            cues.append(dict(c, end_s=min(c["end_s"], dur)))
    word_mode = lk.lyrics == "word"
    cuts = {0.0, dur}
    for c in cues:
        cuts |= {c["start_s"], c["end_s"]}
        if word_mode and c["words"]:
            for w in c["words"]:
                t = min(dur, max(0.0, w["start_s"]))
                cuts |= {t, min(dur, t + POP_S)}
    cuts = sorted(x for x in cuts if 0 <= x <= dur)

    ys = sorted({LYRICS_Y[c["position"]] for c in cues})
    if style == "montage" or not ys:
        base = shade(style, None, False)
    else:
        base = shade(style, ys[0], True)
        for y in ys[1:]:   # bandă întunecată și în jurul celorlalte poziții (fără banda de sus a karaoke-ului)
            base = Image.alpha_composite(base, shade("pov", y, True))

    cache, entries = {}, []
    for t0, t1 in zip(cuts, cuts[1:]):
        if t1 - t0 < 1 / FPS:
            if entries:
                entries[-1][1] += t1 - t0
            continue
        mid = (t0 + t1) / 2
        key = []
        for k, c in enumerate(cues):
            if c["start_s"] <= mid < c["end_s"]:
                if word_mode and c["words"]:
                    started = [w for w in c["words"] if w["start_s"] <= mid]
                    pop = bool(started) and mid - started[-1]["start_s"] < POP_S
                    key.append((k, len(started), pop))
                else:
                    key.append((k, 0, False))
        key = tuple(key)
        if key not in cache:
            img = base.copy()
            d = ImageDraw.Draw(img)
            if style != "montage" or not key:
                draw_header(d, header, style, lk)
            for k, sung, pop in key:
                c = cues[k]
                ws = c["words"] if (word_mode and c["words"]) else [{"w": t} for t in c["text"].split()]
                draw_lyrics(d, ws, sung, style, lk, pop=pop, highlight=bool(word_mode and c["words"]),
                            y=LYRICS_Y[c["position"]])
            path = tmp / f"ov_{len(cache):03d}.png"
            img.save(path, compress_level=1)
            cache[key] = path
        entries.append([cache[key], t1 - t0])
    return write_concat(tmp, entries)


def overlay_track(tmp, seg, header, style, lk, dur):
    """PNG-uri transparente + lista pentru demuxer-ul concat (fiecare cu durata lui)."""
    if lk.header_text is not None:
        header = lk.header_text
    if lk.cues is not None:
        return overlay_cues(tmp, header, style, lk, dur)
    start = seg["start_s"]
    ph = phrases(seg.get("words") or [], start, seg["end_s"]) if lk.lyrics != "none" else []
    if style == "montage":
        ph = chunk(ph, 3)
    word_mode = lk.lyrics == "word"
    # când e vizibilă fiecare frază: de la primul cuvânt până la următoarea frază (max +0.8 s după ultimul cuvânt)
    vis = []
    for k, p in enumerate(ph):
        a = max(0.0, p[0]["start_s"] - start - 0.1)
        b = min(p[-1]["end_s"] - start + 0.8, (ph[k + 1][0]["start_s"] - start - 0.05) if k + 1 < len(ph) else dur, dur)
        vis.append((a, max(a, b)))
    cuts = {0.0, dur}
    for k, p in enumerate(ph):
        cuts |= set(vis[k])
        if word_mode:
            for w in p:
                t = min(dur, max(0.0, w["start_s"] - start))
                cuts |= {t, min(dur, t + POP_S)}
    cuts = sorted(c for c in cuts if 0 <= c <= dur)

    base = shade(style, lk.lyrics_y, bool(ph))
    cache, entries = {}, []
    for t0, t1 in zip(cuts, cuts[1:]):
        if t1 - t0 < 1 / FPS:
            if entries:  # intervalele prea scurte se lipesc de precedentul
                entries[-1][1] += t1 - t0
            continue
        mid = (t0 + t1) / 2
        key = (None, 0, False)
        for k, (a, b) in enumerate(vis):
            if a <= mid < b:
                if word_mode:
                    started = [w for w in ph[k] if w["start_s"] - start <= mid]
                    pop = bool(started) and mid - (started[-1]["start_s"] - start) < POP_S
                    key = (k, len(started), pop)
                else:
                    key = (k, 0, False)
                break
        if key not in cache:
            img = base.copy()
            d = ImageDraw.Draw(img)
            # montaj: titlul conceptului doar cât nu se cântă; celelalte: titlul mereu sus
            if style != "montage" or key[0] is None:
                draw_header(d, header, style, lk)
            if key[0] is not None:
                draw_lyrics(d, ph[key[0]], key[1], style, lk, pop=key[2], highlight=word_mode)
            path = tmp / f"ov_{len(cache):03d}.png"
            img.save(path, compress_level=1)
            cache[key] = path
        entries.append([cache[key], t1 - t0])

    lst = tmp / "overlay.txt"
    lines = [f"file '{p}'\nduration {d:.4f}" for p, d in entries]
    lines.append(f"file '{entries[-1][0]}'")  # concat demuxer ignoră durata ultimei intrări
    lst.write_text("\n".join(lines) + "\n")
    return lst


# ---------- fundal ----------

COVER = f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuv420p"
SHOT_EDGE = 0.15   # evităm primele / ultimele imagini ale unui cadru (resturi de tranziție)


def video_shots(path):
    """Cadrele videoclipului + poziția artistului (cache lângă fișier). None dacă analiza nu merge."""
    try:
        return shots_lib.analyze(path)
    except Exception as e:
        print(f"! analiza cadrelor a eșuat pentru {Path(path).name}: {e}", file=sys.stderr)
        return None


def reframe(info, shot, a=None, b=None):
    """Decupaj 9:16 din cadrul original, centrat pe ce se vede în intervalul [a, b] folosit efectiv
    (fața principală, altfel zona cu lumină și detalii), apoi la 1080x1920."""
    cx = shots_lib.focus_cx(info, a, b, shot) if a is not None else (shot.get("face_cx") if shot else None)
    x, cw = shots_lib.crop_x(info, cx)
    if cw >= info["width"]:
        return COVER
    return f"crop={cw}:{info['height']}:{x}:0,{COVER}"


def clean_shots(videos):
    """Toate cadrele utilizabile din videoclipuri: (video, info, shot)."""
    pool = []
    for v in videos:
        info = video_shots(v)
        if not info:
            continue
        for s in info["shots"]:
            if not s["black"] and s["end"] - s["start"] >= 0.8:
                pool.append((v, info, s))
    return pool


def pick_shot(pool, d, used, rnd):
    """Alege un cadru întreg pentru o bucată de d secunde: întâi cele cu artistul în cadru și
    suficient de lungi, fără repetiții; bucata începe în interiorul cadrului, deci fără tăieturi la mijloc."""
    def fits(item):
        s = item[2]
        return s["end"] - s["start"] - 2 * SHOT_EDGE >= d
    free = [it for it in pool if id(it[2]) not in used]
    cands = [it for it in free if fits(it)] or [it for it in pool if fits(it)] or \
        sorted(pool, key=lambda it: it[2]["end"] - it[2]["start"], reverse=True)[:3]
    weights = [6.0 if it[2]["faces"] else 1.0 for it in cands]   # cadrele cu artiștii, mult mai des
    v, info, s = rnd.choices(cands, weights=weights, k=1)[0]
    used.add(id(s))
    room = max(0.0, (s["end"] - s["start"]) - 2 * SHOT_EDGE - d)
    off = s["start"] + SHOT_EDGE + rnd.uniform(0.0, room)
    return v, info, s, off


def beats_in(path, start, dur):
    import librosa
    y, sr = librosa.load(str(path), sr=22050, mono=True, offset=start, duration=dur)
    _, frames = librosa.beat.beat_track(y=y, sr=sr)
    return [float(t) for t in librosa.frames_to_time(frames, sr=sr)]


def background(inputs, filters, assets, seg, dur, style, audio_path, track_duration, seed):
    """Adaugă input-urile și filtrele pentru fundal; întoarce eticheta stream-ului [bg]."""
    videos = [a for a in assets if Path(a).suffix.lower() in VIDEO_EXT]
    images = [a for a in assets if a not in videos]
    start = seg["start_s"]

    if style == "montage" and assets:
        beats = [b for b in (seg.get("beats_s") and [b - start for b in seg["beats_s"]] or beats_in(audio_path, start, dur))
                 if 0 <= b < dur]
        cuts = [0.0] + [b for b in beats[2::2] if b > 0.6] + [dur]
        cuts = [c for k, c in enumerate(cuts) if k == 0 or c - cuts[k - 1] >= 0.5 or c == dur]
        rnd = random.Random(seed)
        labels = []
        pool = clean_shots(videos)
        used = set()
        for k, (a, b) in enumerate(zip(cuts, cuts[1:])):
            d = b - a
            if pool:
                v, info, shot, off = pick_shot(pool, d, used, rnd)
                inputs += ["-ss", f"{off:.3f}", "-t", f"{d:.3f}", "-i", str(v)]
                vf = reframe(info, shot, off, off + d)
            elif videos:
                v = videos[k % len(videos)]
                vd = probe_duration(v)
                off = rnd.uniform(0.05, 0.9) * max(0.0, vd - d)
                inputs += ["-ss", f"{off:.3f}", "-t", f"{d:.3f}", "-i", str(v)]
                vf = COVER
            else:
                inputs += ["-loop", "1", "-t", f"{d:.3f}", "-i", str(images[k % len(images)])]
                vf = COVER
            idx = inputs.count("-i") - 1
            filters.append(f"[{idx}:v]{vf},trim=duration={d:.3f},setpts=PTS-STARTPTS[m{k}]")
            labels.append(f"[m{k}]")
        filters.append(f"{''.join(labels)}concat=n={len(labels)}:v=1:a=0,eq=contrast=1.08:saturation=1.15[bg]")
        return "[bg]"

    if videos:
        v = videos[0]
        vd = probe_duration(v)
        if track_duration and abs(vd - track_duration) <= 2.0:  # videoclipul piesei: aceleași cadre ca sunetul
            info = video_shots(v)
            pieces = shots_lib.shots_between(info, start, start + dur) if info else []
            if len(pieces) > 1 or (pieces and info):
                # fiecare cadru al videoclipului cu decupajul lui 9:16 (centrat pe artist)
                labels = []
                for k, (a, b, shot) in enumerate(pieces):
                    inputs += ["-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", str(v)]
                    idx = inputs.count("-i") - 1
                    filters.append(f"[{idx}:v]{reframe(info, shot, a, b)},trim=duration={b - a:.3f},setpts=PTS-STARTPTS[p{k}]")
                    labels.append(f"[p{k}]")
                filters.append(f"{''.join(labels)}concat=n={len(labels)}:v=1:a=0,"
                               f"eq=brightness=-0.05:saturation=1.1,vignette=PI/5[bg]")
                return "[bg]"
            inputs += ["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(v)]
        else:
            inputs += ["-stream_loop", "-1", "-t", f"{dur:.3f}", "-i", str(v)]
        idx = inputs.count("-i") - 1
        filters.append(f"[{idx}:v]{COVER},trim=duration={dur:.3f},setpts=PTS-STARTPTS,"
                       f"eq=brightness=-0.05:saturation=1.1,vignette=PI/5[bg]")
        return "[bg]"

    if images:
        per = dur / len(images)
        labels = []
        for k, img in enumerate(images):
            inputs += ["-loop", "1", "-t", f"{per:.3f}", "-i", str(img)]
            idx = inputs.count("-i") - 1
            filters.append(f"[{idx}:v]{COVER},trim=duration={per:.3f},setpts=PTS-STARTPTS[i{k}]")
            labels.append(f"[i{k}]")
        filters.append(f"{''.join(labels)}concat=n={len(labels)}:v=1:a=0,vignette=PI/5[bg]")
        return "[bg]"

    inputs += ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", f"color=c=0x16122b:s={W}x{H}:r={FPS}"]
    idx = inputs.count("-i") - 1
    filters.append(f"[{idx}:v]format=yuv420p,vignette=PI/4[bg]")
    return "[bg]"


# ---------- cadre generate cu AI (Veo) ----------

AI_MIN, AI_MAX = 1.6, 3.5     # cât stă pe ecran un cadru AI tăiat printre cele reale


def cut_points(seg, dur, audio_path):
    """Momente bune de tăiat (din 2 în 2 beat-uri), relative la începutul clipului."""
    start = seg["start_s"]
    beats = [b - start for b in (seg.get("beats_s") or [])] or beats_in(audio_path, start, dur)
    beats = [b for b in beats if 0 <= b < dur]
    pts = beats[::2] if len(beats) >= 4 else [k * 2.5 for k in range(int(dur / 2.5) + 1)]
    return sorted(set([0.0] + [round(b, 3) for b in pts] + [dur]))


def ai_windows(cuts, dur, n):
    """n ferestre [a, b] pentru cadrele AI, răspândite uniform, pe tăieturi, fără primele 1.5 s (artistul întâi)."""
    out = []
    for k in range(n):
        target = dur * (k + 1) / (n + 1)
        a = min((c for c in cuts if c >= 1.5 and c < dur - AI_MIN), key=lambda c: abs(c - target), default=None)
        if a is None or any(a < b2 and a + AI_MIN > a2 for a2, b2 in out):
            continue
        b = next((c for c in cuts if c >= a + AI_MIN), dur)
        b = min(b, a + AI_MAX, dur)
        if b - a >= 1.0 and not any(a < b2 and b > a2 for a2, b2 in out):
            out.append((a, b))
    return sorted(out)


def ai_only(inputs, filters, ai_shots, cuts, dur):
    """Piesă fără videoclip: tot clipul din cadre AI, tăiate pe beat. Fiecare cadru apare O SINGURĂ DATĂ
    (o bucată de ~dur/n secunde); doar dacă materialul nu ajunge, un cadru revine cu altă porțiune."""
    n = len(ai_shots)
    shot_len = [max(1.0, probe_duration(p) - 0.4) for p in ai_shots]
    target = dur / n
    segs, a = [], 0.0
    for c in cuts[1:]:
        left = n - len(segs) - 1                        # câte bucăți mai trebuie după asta
        if c == dur or (c - a >= target * 0.85 and left > 0 and dur - c >= 1.2 * left):
            segs.append((a, c))
            a = c
    if a < dur:
        segs.append((a, dur)) if not segs else segs.__setitem__(-1, (segs[-1][0], dur))
    labels = []
    for k, (a, b) in enumerate(segs):
        i = k % n
        d = b - a
        off = 0.3 + (k // n) * min(2.0, max(0.0, shot_len[i] - d))   # la o a doua trecere: altă porțiune
        off = min(off, max(0.0, shot_len[i] - d))
        src = ai_shots[i]
        if d > shot_len[i]:                               # bucată mai lungă decât cadrul: îl încetinim puțin
            inputs += ["-i", str(src)]
            idx = inputs.count("-i") - 1
            f = shot_len[i] / d
            filters.append(f"[{idx}:v]{COVER},setpts=(PTS-STARTPTS)/{f:.4f},trim=duration={d:.3f},setpts=PTS-STARTPTS[q{k}]")
        else:
            inputs += ["-ss", f"{off:.3f}", "-t", f"{d:.3f}", "-i", str(src)]
            idx = inputs.count("-i") - 1
            filters.append(f"[{idx}:v]{COVER},trim=duration={d:.3f},setpts=PTS-STARTPTS[q{k}]")
        labels.append(f"[q{k}]")
    filters.append(f"{''.join(labels)}concat=n={len(labels)}:v=1:a=0,eq=saturation=1.05,vignette=PI/5[bg]")
    return "[bg]"


def ai_label(tmp, lk):
    """Eticheta „Generat cu AI” (sus, sub bara de progres) — obligatorie pe clipurile cu cadre Veo."""
    f = font(FONT_TEXT, 30)
    txt = "Conținut generat cu AI"
    w = int(f.getlength(txt)) + 36
    img = Image.new("RGBA", (w, 54), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, w - 1, 53), radius=27, fill=(0, 0, 0, 150))
    d.text((18, 27), txt, font=f, fill=(255, 255, 255, 235), anchor="lm")
    path = Path(tmp) / "ai_label.png"
    img.save(path)
    return path


# ---------- efecte ----------

ZOOM = {"montage": (0.07, 9.0, 1), "pov": (0.025, 7.0, 2), "karaoke": (0.0, 0.0, 0)}  # amplitudine, cădere, la câte beat-uri


def beat_zoom(beats, style):
    """Expresie ffmpeg: zoom scurt pe fiecare beat (1 + A·e^(−K·(t − ultimul beat)))."""
    amp, decay, every = ZOOM[style]
    beats = [b for b in beats if b >= 0][::every] if every else []
    if not amp or not beats:
        return None
    last = "-10"
    for b in beats:   # ultimul beat ≤ t, ca if-uri imbricate
        last = f"if(gte(t,{b:.3f}),{b:.3f},{last})"
    z = f"(1+{amp}*exp(-{decay}*(t-{last})))"
    return (f"scale=w='trunc({W}*{z}/2)*2':h='trunc({H}*{z}/2)*2':eval=frame:flags=fast_bilinear,"
            f"crop={W}:{H},setsar=1")


# ---------- randare ----------

def render(audio_path, seg, concept, assets, out_path, subtitles="word", seed=0, look=None, ai_shots=None):
    """Randează un clip; întoarce {duration_s, render_ms, ai_windows}. `look`: dict opțional, vezi Look.
    `ai_shots`: cadre Veo (mp4) — tăiate pe beat printre cadrele reale; fără alte materiale, tot clipul e din ele."""
    ai_shots = [Path(a) for a in (ai_shots or [])]
    t_start = time.perf_counter()
    template = concept["template"]
    style = {"karaoke": "karaoke", "pov": "pov", "beat_montage": "montage"}[template]
    lk = Look({"karaoke": "karaoke", "pov": "pov", "beat_montage": "montage"}[template], subtitles, look)
    start, end = float(seg["start_s"]), float(seg["end_s"])
    dur = round(end - start, 3)
    track_duration = probe_duration(audio_path)

    tmp = Path(tempfile.mkdtemp(prefix="render_"))
    try:
        inputs, filters = [], []
        windows = []
        if ai_shots and not assets:
            bg = ai_only(inputs, filters, ai_shots, cut_points(seg, dur, audio_path), dur)
            windows = [(0.0, dur)]
        else:
            bg = background(inputs, filters, [Path(a) for a in assets], seg, dur, style, audio_path, track_duration, seed)
            if ai_shots:
                windows = ai_windows(cut_points(seg, dur, audio_path), dur, len(ai_shots))
                for k, ((a, b), shot) in enumerate(zip(windows, ai_shots)):
                    inputs += ["-ss", "0.3", "-t", f"{b - a:.3f}", "-i", str(shot)]
                    idx = inputs.count("-i") - 1
                    filters.append(f"[{idx}:v]{COVER},trim=duration={b - a:.3f},setpts=PTS-STARTPTS+{a:.3f}/TB[ai{k}]")
                    filters.append(f"{bg}[ai{k}]overlay=0:0:eof_action=pass:enable='between(t,{a:.3f},{b:.3f})'[bga{k}]")
                    bg = f"[bga{k}]"

        inputs += ["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(audio_path)]
        a_idx = inputs.count("-i") - 1
        ov = overlay_track(tmp, seg, concept.get("on_screen_text", ""), lk.kind, lk, dur)
        inputs += ["-f", "concat", "-safe", "0", "-i", str(ov)]
        o_idx = inputs.count("-i") - 1

        beats = [b - start for b in (seg.get("beats_s") or []) if start <= b < end]
        zoom = beat_zoom(beats, lk.kind) if lk.zoom else None
        if zoom:
            filters.append(f"{bg}{zoom}[bgz]")
            bg = "[bgz]"
        # bară de progres sus, în culoarea accentului
        if lk.progress:
            r, g, b = lk.accent
            inputs += ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", f"color=c=0x{r:02x}{g:02x}{b:02x}:s={W}x10:r={FPS}"]
            p_idx = inputs.count("-i") - 1
            filters.append(f"{bg}[{p_idx}:v]overlay=x='-w+w*t/{dur:.3f}':y=0:shortest=1[bgp]")
            bg = "[bgp]"

        if ai_shots:
            inputs += ["-loop", "1", "-t", f"{dur:.3f}", "-i", str(ai_label(tmp, lk))]
            l_idx = inputs.count("-i") - 1
            filters.append(f"{bg}[{l_idx}:v]overlay=40:40:shortest=1[bgl]")
            bg = "[bgl]"

        fade_out = max(0.0, dur - 0.5)
        filters += [
            f"[{o_idx}:v]fps={FPS},format=rgba[ov]",
            f"{bg}[ov]overlay=0:0:eof_action=pass:shortest=0,"
            f"fade=t=in:d=0.25,fade=t=out:st={fade_out:.3f}:d=0.5,format=yuv420p[v]",
            f"[{a_idx}:a]afade=t=in:d=0.15,afade=t=out:st={max(0.0, dur - 0.8):.3f}:d=0.8[a]",
        ]
        enc = video_encoder()
        venc = ["-c:v", enc, "-b:v", "8M"] if enc != "libx264" else ["-c:v", "libx264", "-preset", os.getenv("X264_PRESET", "veryfast"), "-crf", "21"]
        out_path = Path(out_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        threads = str(cpu_limit())
        # fiecare intrare video are decodorul ei; la montaj sunt ~20 de intrări → limităm firele pe intrare
        n_in = max(1, inputs.count("-i"))
        per_in = str(max(1, min(4, cpu_limit() // n_in or 1)))
        fixed = []
        for k, a in enumerate(inputs):
            if a == "-i" and inputs[k - 1] not in ("-threads",):
                fixed += ["-threads", per_in]
            fixed.append(a)
        inputs = fixed
        run(["ffmpeg", "-hide_banner", "-y", "-filter_complex_threads", threads, *inputs, "-filter_complex", ";".join(filters),
             "-map", "[v]", "-map", "[a]", *venc, "-r", str(FPS), "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "192k", "-t", f"{dur:.3f}", "-threads", threads, "-movflags", "+faststart", str(out_path)])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return {"duration_s": round(probe_duration(out_path), 3), "render_ms": int((time.perf_counter() - t_start) * 1000),
            "ai_windows": [[round(a, 2), round(b, 2)] for a, b in windows]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--segments", required=True)
    ap.add_argument("--concepts", required=True)
    ap.add_argument("--concept", required=True, help="id-ul conceptului, ex. con_1_1")
    ap.add_argument("--assets", nargs="*", default=[])
    ap.add_argument("--subtitles", choices=["word", "phrase"], default="word")
    ap.add_argument("--ai-shots", nargs="*", default=[], help="cadre Veo (mp4) de tăiat printre cele reale")
    ap.add_argument("--style", help='JSON, ex. \'{"lyrics":"none","accent":"#FF3B7F","text_scale":1.3}\'')
    ap.add_argument("--out")
    a = ap.parse_args()

    segs = json.loads(Path(a.segments).read_text())
    concept = next(c for c in json.loads(Path(a.concepts).read_text())["concepts"] if c["id"] == a.concept)
    seg = next(s for s in segs["segments"] if s["id"] == concept["segment_id"])
    seg = dict(seg, beats_s=segs.get("beats_s"))
    out = a.out or f"out/{a.concept}.mp4"
    info = render(a.audio, seg, concept, a.assets, out, a.subtitles, seed=hash(a.concept) & 0xFFFF,
                  look=json.loads(a.style) if a.style else None, ai_shots=a.ai_shots)
    print(f"OK -> {out} ({info['duration_s']} s, randat în {info['render_ms']} ms, encoder {video_encoder()})",
          file=sys.stderr)


if __name__ == "__main__":
    main()
