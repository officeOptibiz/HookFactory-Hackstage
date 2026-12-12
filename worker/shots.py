"""Analiza videoclipului pentru editare: cadrele (tăieturile) și unde e artistul în fiecare cadru.

- tăieturile: vârfuri ale diferenței dintre imagini consecutive, pe o versiune mică a video-ului;
- cadrele negre (tranziții, fade-uri) sunt marcate, ca să nu ajungă în clipuri;
- fețele: YuNet (OpenCV, model de 230 KB) pe ~3 imagini / secundă; pentru fiecare cadru păstrăm
  centrul orizontal al feței principale → decupajul 9:16 urmărește artistul, nu doar centrul imaginii.

Rezultatul e salvat lângă fișier (`<video>.shots.json`), deci analiza se face o singură dată pe videoclip.

Utilizare:  python shots.py assets/videoclip.mp4
"""
import json
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np

MODEL = Path(__file__).resolve().parent / "models" / "face_detection_yunet_2023mar.onnx"
CUT_FPS, CUT_K, CUT_MIN_DIFF = 12, 4.0, 8.0   # detectarea tăieturilor (vezi _cuts)
MIN_SHOT = 0.4            # cadrele mai scurte (flash-uri) se lipesc de vecin
SAMPLE_FPS = 3            # imagini / s pentru detecția fețelor
SAMPLE_W, SAMPLE_H = 480, 270
VERSION = 4               # schimbă-l când se schimbă formatul, ca analiza să se refacă


def _probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height:format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    s = d["streams"][0]
    return int(s["width"]), int(s["height"]), float(d["format"]["duration"])


def _cuts(path):
    """Momentele de tăietură (s) + intervalele negre.

    Imagini mici (64x36, 12 / s); o tăietură e un vârf al diferenței dintre două imagini consecutive,
    mult peste diferența obișnuită (mișcările de cameră au diferențe mici și constante).
    `scdet` din ffmpeg rata tăieturile între cadre asemănătoare (aceeași cameră, alt unghi).
    """
    fps, w, h = CUT_FPS, 64, 36
    p = subprocess.run(["ffmpeg", "-hide_banner", "-v", "error", "-i", str(path), "-an", "-vf",
                        f"fps={fps},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                       capture_output=True, check=True)
    fr = np.frombuffer(p.stdout, np.uint8).reshape(-1, h, w, 3).astype(np.int16)
    if len(fr) < 3:
        return [], []
    d = np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2, 3))
    thr = max(CUT_MIN_DIFF, CUT_K * float(np.median(d)))
    cuts = [(i + 1) / fps for i in range(1, len(d) - 1) if d[i] > thr and d[i] >= d[i - 1] and d[i] >= d[i + 1]]
    dark = fr.mean(axis=(1, 2, 3)) < 14
    black, a = [], None
    for i, b in enumerate(dark):
        if b and a is None:
            a = i
        elif not b and a is not None:
            black.append((a / fps, i / fps))
            a = None
    if a is not None:
        black.append((a / fps, len(dark) / fps))
    return sorted(set(round(c, 3) for c in cuts)), black


def _salient_cx(img, w, h):
    """Unde e „ceva de văzut” pe orizontală (lumină + detalii), ca centru al decupajului când nu e nicio față.
    Fereastra are lățimea decupajului 9:16; întoarce centrul ferestrei cu cea mai mare energie, în [0, 1]."""
    g = img.mean(axis=2)
    detail = np.abs(np.diff(g, axis=1)).mean(axis=0)
    col = 0.6 * g.mean(axis=0)[1:] / 255.0 + detail / 12.0
    win = max(1, int(len(col) * min(1.0, (h * 9 / 16) / w)))
    sums = np.convolve(col, np.ones(win), mode="valid")
    best = int(np.argmax(sums))
    return round((best + win / 2) / len(col), 4)


def _faces(path, w, h):
    """Pentru fiecare imagine eșantionată: (t, [(cx, aria, scor), ...]) cu cx în [0, 1] pe lățimea originală."""
    import cv2
    det = cv2.FaceDetectorYN.create(str(MODEL), "", (SAMPLE_W, SAMPLE_H), score_threshold=0.6)
    sh = SAMPLE_H
    proc = subprocess.Popen(["ffmpeg", "-hide_banner", "-v", "error", "-i", str(path), "-an", "-vf",
                             f"fps={SAMPLE_FPS},scale={SAMPLE_W}:{SAMPLE_H}", "-f", "rawvideo",
                             "-pix_fmt", "bgr24", "-"], stdout=subprocess.PIPE)
    frame_bytes = SAMPLE_W * sh * 3
    out, k = [], 0
    while True:
        buf = proc.stdout.read(frame_bytes)
        if len(buf) < frame_bytes:
            break
        img = np.frombuffer(buf, np.uint8).reshape(sh, SAMPLE_W, 3)
        _, faces = det.detect(img)
        sal = _salient_cx(img, w, h)
        found = []
        if faces is not None:
            for f in faces:
                x, y, fw, fh, score = float(f[0]), float(f[1]), float(f[2]), float(f[3]), float(f[-1])
                found.append(((x + fw / 2) / SAMPLE_W, (fw * fh) / (SAMPLE_W * sh), score))
        out.append((k / SAMPLE_FPS, found, sal))
        k += 1
    proc.wait()
    return out


_locks, _locks_guard = {}, threading.Lock()


def analyze(path):
    """[{start, end, black, face_cx, face_area}], plus dimensiunea și durata video-ului.
    Randările paralele pe același videoclip așteaptă o singură analiză (lock per fișier)."""
    path = Path(path)
    with _locks_guard:
        lock = _locks.setdefault(str(path.resolve()), threading.Lock())
    with lock:
        return _analyze(path)


def _analyze(path):
    cache = path.with_name(path.name + ".shots.json")
    if cache.exists():
        try:
            d = json.loads(cache.read_text())
            if d.get("version") == VERSION and d.get("size") == path.stat().st_size:
                return d
        except (OSError, ValueError):
            pass

    w, h, dur = _probe(path)
    cuts, black = _cuts(path)
    bounds = [0.0] + [c for c in cuts if 0 < c < dur] + [dur]
    shots = []
    for a, b in zip(bounds, bounds[1:]):
        if shots and b - a < MIN_SHOT:      # flash scurt: îl lipim de cadrul dinainte
            shots[-1]["end"] = b
        else:
            shots.append({"start": a, "end": b})

    try:
        samples = _faces(path, w, h)
    except Exception as e:  # fără OpenCV / model: decupaj pe centru
        print(f"! detecția fețelor nu merge ({e}); decupez pe centru", file=sys.stderr)
        samples = []

    d_samples = []
    for t, fs, sal in samples:
        if fs:
            big = max(f[1] for f in fs)
            main = [f for f in fs if f[1] >= 0.35 * big]
            cx = sum(f[0] * f[1] for f in main) / sum(f[1] for f in main)
            d_samples.append([round(t, 3), round(cx, 4), round(big, 5), sal])
        else:
            d_samples.append([round(t, 3), None, 0.0, sal])
    for s in shots:
        a, b = s["start"], s["end"]
        overlap = sum(max(0.0, min(b, y) - max(a, x)) for x, y in black)
        s["black"] = overlap > 0.5 * (b - a)
        inside = [f for t, fs, _ in samples if a + 0.1 <= t <= b - 0.1 for f in fs]
        if inside:
            # fața principală: cea mai mare; centrul ponderat cu aria (fețele mari contează mai mult)
            big = max(f[1] for f in inside)
            main = [f for f in inside if f[1] >= 0.35 * big]
            wsum = sum(f[1] for f in main)
            s["face_cx"] = round(sum(f[0] * f[1] for f in main) / wsum, 4)
            s["face_area"] = round(big, 5)
            s["faces"] = len(inside)
        else:
            s["face_cx"], s["face_area"], s["faces"] = None, 0.0, 0
        s["start"], s["end"] = round(a, 3), round(b, 3)

    d = {"version": VERSION, "size": path.stat().st_size, "width": w, "height": h, "duration": dur, "shots": shots,
         "samples": d_samples}
    try:
        cache.write_text(json.dumps(d))
    except OSError:
        pass
    return d


def crop_x(info, cx):
    """Coloana din stânga a decupajului 9:16 (în pixeli din video-ul original) centrat pe cx."""
    w, h = info["width"], info["height"]
    cw = min(w, round(h * 9 / 16))
    if cx is None:
        return (w - cw) // 2, cw
    x = round(cx * w - cw / 2)
    return max(0, min(w - cw, x)), cw


def focus_cx(info, a, b, shot=None):
    """Centrul orizontal al decupajului pentru intervalul [a, b] folosit efectiv:
    fața principală din interval; altfel zona cu lumină și detalii; altfel fața din tot cadrul."""
    edge = min(0.3, (b - a) / 4)          # imaginile de lângă tăietură pot fi din cadrul vecin
    smp = [x for x in info.get("samples", []) if a + edge <= x[0] <= b - edge] or \
        [x for x in info.get("samples", []) if a <= x[0] <= b]
    faces = [x for x in smp if x[1] is not None]
    if faces and len(faces) >= max(1, 0.25 * len(smp)):   # fața trebuie să apară constant, nu o dată
        wsum = sum(x[2] for x in faces)
        return sum(x[1] * x[2] for x in faces) / wsum
    sal = [x[3] for x in smp if x[3] is not None]
    if sal:
        return float(np.median(sal))
    return shot.get("face_cx") if shot else None


def shots_between(info, a, b):
    """Bucățile [a, b) tăiate pe granițele cadrelor: [(start, end, shot)]."""
    out = []
    for s in info["shots"]:
        lo, hi = max(a, s["start"]), min(b, s["end"])
        if hi - lo > 1e-3:
            out.append((lo, hi, s))
    return out


if __name__ == "__main__":
    import time
    t = time.perf_counter()
    d = analyze(sys.argv[1])
    sh = d["shots"]
    print(f"{len(sh)} cadre în {d['duration']:.0f} s, {sum(1 for s in sh if s['faces'])} cu fețe, "
          f"{sum(1 for s in sh if s['black'])} negre ({time.perf_counter() - t:.1f} s)")
    for s in sh[:12]:
        print(f"  {s['start']:6.2f}-{s['end']:6.2f}  față: {s['face_cx']}  aria {s['face_area']}  negru {s['black']}")
