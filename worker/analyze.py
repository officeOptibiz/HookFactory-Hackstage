"""Analiza audio: tempo, beat-uri, energie, repetiție (+ versuri) -> 3 hook-uri candidate de 15-20 s.

Utilizare:
    python analyze.py piesa.mp3 [--track-id trk_demo01] [--provider local|openai|none] [--vocals vocals.wav] [--out segments.json]

Ieșire: JSON valid după contracts/schemas/segments.schema.json
"""
import argparse
import json
import sys
from pathlib import Path

import jsonschema
import librosa
import numpy as np
from dotenv import load_dotenv

from transcribe import transcribe

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "contracts" / "schemas" / "segments.schema.json"

SR = 22050
HOP = 512
MIN_LEN, TARGET_LEN, MAX_LEN = 15.0, 17.0, 20.0
N_HOOKS = 3
WEIGHTS = {"energy": 0.45, "repetition": 0.35, "vocal_density": 0.20}
ENTRY_BONUS = 0.10  # bonus pentru ferestre care încep pe o creștere de energie (intrarea în refren)


def _norm(x):
    x = np.asarray(x, dtype=float)
    lo, hi = np.nanmin(x), np.nanmax(x)
    return np.zeros_like(x) if hi - lo < 1e-9 else (x - lo) / (hi - lo)


def audio_features(y, sr):
    """Per beat: energie (RMS) și repetiție (cât de des se repetă materialul armonic/timbral)."""
    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr, hop_length=HOP)
    tempo = float(np.atleast_1d(tempo)[0])
    if len(beat_frames) < 8:  # piesă fără beat clar: grilă fixă la 0.5 s
        beat_frames = librosa.time_to_frames(np.arange(0, len(y) / sr, 0.5), sr=sr, hop_length=HOP)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=HOP)

    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=HOP)
    mfcc = librosa.feature.mfcc(y=y, sr=sr, hop_length=HOP, n_mfcc=13)

    rms_b = librosa.util.sync(rms[np.newaxis, :], beat_frames, aggregate=np.mean)[0]
    feats = np.vstack([
        librosa.util.sync(chroma, beat_frames, aggregate=np.median),
        librosa.util.normalize(librosa.util.sync(mfcc, beat_frames), axis=1),
    ])
    # matrice de recurență: beat-ul i seamănă cu alt beat j departe în piesă (refren repetat)
    rec = librosa.segment.recurrence_matrix(feats, width=8, mode="affinity", sym=True)
    rec = librosa.segment.path_enhance(rec, 9)
    repetition = rec.sum(axis=1)

    # sync adaugă un bin înainte de primul beat; aliniem la beat_times
    n = len(beat_times)
    return tempo, beat_times, _norm(rms_b[-n:]), _norm(repetition[-n:])


def vocal_coverage(words, start, end):
    covered = sum(max(0.0, min(w["end_s"], end) - max(w["start_s"], start)) for w in words)
    return min(1.0, covered / max(end - start, 1e-6))


def candidate_windows(beat_times, duration):
    """Ferestre care încep pe un beat și se termină pe beat-ul cel mai apropiat de start+17 s (în 15-20 s)."""
    out = []
    for i, start in enumerate(beat_times):
        ends = beat_times[(beat_times >= start + MIN_LEN) & (beat_times <= min(start + MAX_LEN, duration))]
        if len(ends) == 0:
            continue
        end = ends[np.argmin(np.abs(ends - (start + TARGET_LEN)))]
        j = int(np.searchsorted(beat_times, end))
        out.append((i, j, float(start), float(end)))
    return out


def pick_hooks(windows, energy, repetition, words):
    scored = []
    for i, j, start, end in windows:
        e = float(np.mean(energy[i:j]))
        r = float(np.mean(repetition[i:j]))
        v = vocal_coverage(words, start, end) if words else 0.0
        w = WEIGHTS if words else {"energy": 0.55, "repetition": 0.45, "vocal_density": 0.0}
        entry = max(0.0, float(np.mean(energy[i:i + 4]) - np.mean(energy[max(0, i - 4):i] if i else energy[:1])))
        score = (1 - ENTRY_BONUS) * (w["energy"] * e + w["repetition"] * r + w["vocal_density"] * v) + ENTRY_BONUS * entry
        scored.append({"start_s": start, "end_s": end, "score": score,
                       "features": {"energy": e, "repetition": r, "vocal_density": v}})
    scored.sort(key=lambda s: s["score"], reverse=True)

    hooks = []
    for c in scored:  # fără suprapuneri între hook-uri
        if all(c["end_s"] <= h["start_s"] or c["start_s"] >= h["end_s"] for h in hooks):
            hooks.append(c)
        if len(hooks) == N_HOOKS:
            break
    return hooks


def default_reason(h):
    """Explicație din semnal; LLM-ul o rescrie la pasul de concepte (13:00)."""
    f = h["features"]
    parts = [f"energie {f['energy']:.0%}", f"repetiție {f['repetition']:.0%}"]
    if f["vocal_density"]:
        parts.append(f"voce {f['vocal_density']:.0%} din fereastră")
    return f"{h['start_s']:.1f}–{h['end_s']:.1f} s: " + ", ".join(parts) + "."


def analyze(path, track_id="trk_local", provider=None, vocals_path=None):
    y, sr = librosa.load(path, sr=SR, mono=True)
    duration = len(y) / sr
    tempo, beat_times, energy, repetition = audio_features(y, sr)

    provider, words = transcribe(vocals_path or path, provider)
    hooks = pick_hooks(candidate_windows(beat_times, duration), energy, repetition, words)
    if not hooks:  # piesă mai scurtă de 15 s: o singură fereastră cu toată piesa
        hooks = [{"start_s": 0.0, "end_s": duration, "score": 0.0,
                  "features": {"energy": 0.0, "repetition": 0.0, "vocal_density": 0.0}}]

    segments = []
    for rank, h in enumerate(hooks, 1):
        seg_words = [w for w in words if w["start_s"] >= h["start_s"] and w["end_s"] <= h["end_s"]]
        segments.append({
            "id": f"seg_{rank}",
            "rank": rank,
            "start_s": round(h["start_s"], 3),
            "end_s": round(h["end_s"], 3),
            "score": round(min(1.0, h["score"]), 4),  # ponderile însumează 1, deci scorul e în [0, 1]
            "features": {k: round(v, 4) for k, v in h["features"].items()},
            "lyrics": " ".join(w["w"] for w in seg_words),
            "words": seg_words,
            "reason": default_reason(h),
        })

    return {
        "track_id": track_id,
        "duration_s": round(duration, 3),
        "tempo_bpm": round(tempo, 2),
        "beats_s": [round(float(t), 3) for t in beat_times],
        "transcribe_provider": provider,
        "vocals_isolated": bool(vocals_path),
        "words": words,
        "segments": segments,
    }


def validate(result):
    schema = json.loads(SCHEMA.read_text())
    jsonschema.Draft202012Validator(schema).validate(result)


def main():
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--track-id", default="trk_local")
    ap.add_argument("--provider", choices=["local", "openai", "none"])
    ap.add_argument("--vocals", help="stem de voce (Demucs) folosit doar pentru transcriere")
    ap.add_argument("--out")
    a = ap.parse_args()

    result = analyze(a.audio, a.track_id, a.provider, a.vocals)
    validate(result)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(text)
        print(f"OK -> {a.out}", file=sys.stderr)
    else:
        print(text)
    for s in result["segments"]:
        print(f"  #{s['rank']} {s['start_s']:.1f}-{s['end_s']:.1f}s score={s['score']} {s['reason']}", file=sys.stderr)


if __name__ == "__main__":
    main()
