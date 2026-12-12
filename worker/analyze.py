"""Analiza audio: tempo, beat-uri, energie, repetiție (+ versuri) -> 3 hook-uri de 15-20 s.

Candidați pe tipuri, găsiți din semnal: chorus (refren), drop (intrare bruscă de energie), verse (strofă).
Un LLM alege finala de 3 și explică alegerea; fără LLM (sau dacă pică) alegem din semnal, câte unul pe tip.

Utilizare:
    python analyze.py piesa.mp3 [--track-id trk_demo01] [--provider local|openai|none] [--vocals vocals.wav]
                                [--lyrics versuri.txt|.lrc] [--title ...] [--artist ...] [--no-llm] [--out segments.json]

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
PER_KIND = 3        # câți candidați păstrăm din fiecare tip pentru LLM
RISE_BEATS = 8      # câte beat-uri înainte/după comparăm pentru drop
KIND_LABEL = {"chorus": "refren", "drop": "drop", "verse": "strofă"}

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


END_GAP = 1.0      # pauză (s) după care considerăm că fraza cântată s-a încheiat
MAX_EXTEND = 6.0   # cât poate fi prelungit un hook ca să nu taie versul
TAIL = 0.5         # aer după ultimul cuvânt, pentru fade


def natural_end(start, end, words, beat_times, duration):
    """Mută finalul hook-ului la sfârșitul frazei cântate, ca să nu se oprească în mijlocul versului.

    Dacă la final încă se cântă (ultimul cuvânt se termină aproape de final și următorul începe imediat),
    prelungim până la prima pauză >= END_GAP (cel mult MAX_EXTEND s), apoi până la primul beat de după
    ultimul cuvânt + TAIL. Altfel păstrăm finalul (deja e într-o pauză).
    """
    inside = [w for w in words if start <= w["start_s"] < end]
    if not inside:
        return end
    k = words.index(inside[-1])
    last = words[k]
    nxt = words[k + 1] if k + 1 < len(words) else None
    singing = last["end_s"] > end - 0.3 or (nxt is not None and nxt["start_s"] < end + 0.6)
    if not singing:
        return end
    stop = last["end_s"]
    while k + 1 < len(words) and words[k + 1]["start_s"] - words[k]["end_s"] < END_GAP:
        k += 1
        if words[k]["end_s"] > end + MAX_EXTEND:
            return end          # fraza continuă prea mult: păstrăm fereastra inițială
        stop = words[k]["end_s"]
    after = beat_times[beat_times >= stop + TAIL]
    new_end = float(after[0]) if len(after) and after[0] <= stop + 1.5 else stop + TAIL
    return round(min(max(end, new_end), duration), 3)


def _tokens(words, start, end):
    return {"".join(ch for ch in w["w"].lower() if ch.isalnum())
            for w in words if w["start_s"] >= start and w["end_s"] <= end} - {""}


def phrase_start(words, start):
    """1 dacă fereastra începe la începutul unei fraze cântate (pauză înainte, primul cuvânt imediat după start)."""
    for k, w in enumerate(words):
        if w["start_s"] >= start - 0.15:
            gap = w["start_s"] - (words[k - 1]["end_s"] if k else 0.0)
            return 1.0 if w["start_s"] - start <= 0.6 and gap >= 0.3 else 0.0
    return 0.0


def score_windows(windows, energy, repetition, words):
    """Pentru fiecare fereastră: trăsăturile din semnal și scorul pe fiecare tip (chorus / drop / verse)."""
    rows = []
    for i, j, start, end in windows:
        before = energy[max(0, i - RISE_BEATS):i]
        rise = float(np.mean(energy[i:i + RISE_BEATS]) - np.mean(before)) if len(before) >= 4 else 0.0
        rows.append({
            "i": i, "j": j, "start_s": start, "end_s": end,
            "energy": float(np.mean(energy[i:j])),
            "repetition": float(np.mean(repetition[i:j])),
            "vocal_density": vocal_coverage(words, start, end) if words else 0.0,
            "rise": max(0.0, rise),
            "energy_after": float(np.mean(energy[i:i + RISE_BEATS])),
            "phrase_start": phrase_start(words, start) if words else 0.0,
            "tokens": _tokens(words, start, end) if words else set(),
        })
    max_rise = max((r["rise"] for r in rows), default=0.0) or 1.0
    for r in rows:
        r["rise"] /= max_rise
        e, rep, v, ph = r["energy"], r["repetition"], r["vocal_density"], r["phrase_start"]
        r["scores"] = {
            # refren: se repetă, are voce, energie mare, începe pe frază
            "chorus": 0.40 * rep + 0.30 * e + 0.20 * v + 0.10 * ph if words else 0.55 * rep + 0.45 * e,
            # drop: cea mai mare creștere bruscă de energie, energie mare imediat după; vocea nu contează
            "drop": 0.60 * r["rise"] + 0.40 * r["energy_after"],
            # strofă: voce multă, material care NU se repetă, începe pe frază
            "verse": 0.45 * v + 0.35 * (1 - rep) + 0.10 * e + 0.10 * ph,
        }
    return rows


def _overlap(a, b):
    return max(0.0, min(a["end_s"], b["end_s"]) - max(a["start_s"], b["start_s"]))


def same_content(a, b):
    """Același material: se suprapun în timp sau au aproape aceleași versuri (refrenul repetat)."""
    if _overlap(a, b) > 0:
        return True
    ta, tb = a["tokens"], b["tokens"]
    return len(ta) >= 4 and len(tb) >= 4 and len(ta & tb) / len(ta | tb) >= 0.5


def candidates_by_kind(rows, has_words):
    """Până la PER_KIND candidați pe tip, aleși pe rând (refren, drop, strofă, refren, ...).

    Refrenele pot avea aceleași versuri între ele (apariții diferite ale refrenului), dar nu se suprapun în timp.
    Un drop sau o strofă nu are voie să repete materialul niciunui candidat deja ales, ca tipurile să rămână distincte.
    """
    kinds = ["chorus", "drop"] + (["verse"] if has_words else [])
    ranked = {}
    for kind in kinds:
        eligible = [r for r in rows if kind != "drop" or r["rise"] >= 0.2]
        if kind == "verse":
            eligible = [r for r in eligible if r["vocal_density"] >= 0.4]
        ranked[kind] = sorted(eligible, key=lambda r: r["scores"][kind], reverse=True)

    pool = []
    for _ in range(PER_KIND):
        for kind in kinds:
            for r in ranked[kind]:
                ok = all(_overlap(r, c) == 0 if kind == c["kind"] == "chorus" else not same_content(r, c)
                         for c in pool)
                if ok:
                    pool.append(dict(r, kind=kind, score=r["scores"][kind]))
                    break
    for n, c in enumerate(pool, 1):
        c["cid"] = f"c{n}"
    return pool


def pick_by_signal(pool):
    """Fără LLM: cel mai bun candidat din fiecare tip, apoi completăm cu următorii, fără material repetat."""
    best = {}
    for c in pool:
        if c["kind"] not in best or c["score"] > best[c["kind"]]["score"]:
            best[c["kind"]] = c
    order = sorted(best.values(), key=lambda c: c["score"], reverse=True)
    order += sorted((c for c in pool if c not in order), key=lambda c: c["score"], reverse=True)
    hooks = []
    for c in order:
        if all(not same_content(c, h) for h in hooks):
            hooks.append(c)
        if len(hooks) == N_HOOKS:
            break
    return hooks


PICK_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["picks"],
    "properties": {"picks": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["candidate_id", "reason"],
        "properties": {"candidate_id": {"type": "string"}, "reason": {"type": "string"}},
    }}},
}

PICK_SYSTEM = """Ești A&R / social media strategist la un label muzical. Alegi fragmentele de 15-20 s dintr-o piesă care merg cel mai bine ca clipuri scurte (TikTok, Reels, Shorts).
Primești candidați deja găsiți din semnalul audio, fiecare cu un tip: chorus (refren), drop (intrare bruscă de energie, poate fi instrumental), verse (strofă).
Reguli:
- Alege exact 3 candidați, câte unul din fiecare tip disponibil (chorus, drop, verse), ordonați de la cel mai bun la cel mai slab.
- Nu alege doi candidați care se suprapun în timp sau au practic aceleași versuri: respectă câmpul "nu_se_poate_alege_impreuna_cu".
- Contează: primele 2 secunde prind atenția, versuri ușor de reținut și de cântat, impact emoțional, energie.
- Pentru fiecare: "reason" în română, 1-2 propoziții, bazat pe datele primite (energie, repetiție, voce, creșterea de energie, versuri). Nu inventa lucruri care nu reies din date. Spune ce tip de clip i s-ar potrivi."""


def pick_by_llm(pool, tempo, duration):
    from llm import chat_json
    has_words = any(c["words"] for c in pool)
    lines = []
    for c in pool:
        line = {
            "id": c["cid"], "tip": c["kind"],
            "interval": f"{c['start_s']:.1f}-{c['end_s']:.1f} s",
            "scor_semnal": round(c["score"], 2),
            "energie": round(c["energy"], 2), "repetitie": round(c["repetition"], 2),
            "crestere_energie_la_start": round(c["rise"], 2),
            "nu_se_poate_alege_impreuna_cu": [o["cid"] for o in pool if o is not c and same_content(c, o)],
        }
        if has_words:
            line |= {"voce": round(c["vocal_density"], 2), "incepe_pe_fraza": bool(c["phrase_start"]),
                     "versuri": c["lyrics"] or "(fără voce: instrumental)"}
        lines.append(line)
    note = "" if has_words else ("\nATENȚIE: piesa nu a fost transcrisă, deci nu știm unde e voce și ce versuri are. "
                                 "Nu afirma că un fragment e instrumental sau fără voce; judecă doar după energie și repetiție.")
    user = (f"Piesă de {duration:.0f} s, tempo {tempo:.0f} BPM.{note}\nCandidați:\n"
            + json.dumps(lines, ensure_ascii=False, indent=1))
    by_id = {c["cid"]: c for c in pool}

    def check(data):
        ids = [p["candidate_id"] for p in data["picks"]]
        unknown = [i for i in ids if i not in by_id]
        if unknown:
            return f"Id-uri inexistente: {unknown}. Alege doar din candidații primiți."
        clashes = [f"{a}+{b}" for k, a in enumerate(ids) for b in ids[k + 1:] if same_content(by_id[a], by_id[b])]
        if clashes:
            return (f"Perechile {clashes} se suprapun sau repetă aceleași versuri (vezi nu_se_poate_alege_impreuna_cu). "
                    "Înlocuiește unul din fiecare pereche și trimite din nou toate cele 3 alegeri.")
        if len(ids) < min(N_HOOKS, len(pick_by_signal(pool))):
            return f"Ai ales {len(ids)}; trebuie exact {N_HOOKS}."
        kinds_avail = {c["kind"] for c in pool}
        kinds_picked = [by_id[i]["kind"] for i in ids]
        need = min(len(kinds_avail), N_HOOKS)
        if len(set(kinds_picked)) < need:
            return (f"Ai ales tipurile {kinds_picked}. Trebuie câte unul din fiecare tip disponibil "
                    f"({sorted(kinds_avail)}): alege cel mai bun candidat din fiecare tip și ordonează-i.")
        return None

    data = chat_json(PICK_SYSTEM, user, PICK_SCHEMA, name="hook_picks", check=check)
    hooks = []
    for p in data["picks"]:
        c = by_id.get(p["candidate_id"])
        if c is None or any(same_content(c, h) for h in hooks):
            print(f"! LLM: ignor {p['candidate_id']} (inexistent sau repetă un hook ales)", file=sys.stderr)
            continue
        hooks.append(dict(c, reason=p["reason"].strip()))
        if len(hooks) == N_HOOKS:
            break
    if not hooks:
        raise RuntimeError("LLM-ul nu a ales niciun candidat valid")
    # dacă a ales mai puțin de 3 valizi, completăm din semnal
    for c in pick_by_signal(pool):
        if len(hooks) == N_HOOKS:
            break
        if all(not same_content(c, h) for h in hooks):
            hooks.append(c)
    return hooks


def default_reason(h):
    """Explicație din semnal, folosită când nu e LLM."""
    parts = [f"energie {h['energy']:.0%}", f"repetiție {h['repetition']:.0%}"]
    if h["kind"] == "drop":
        parts.append(f"creștere de energie la start {h['rise']:.0%}")
    if h["vocal_density"]:
        parts.append(f"voce {h['vocal_density']:.0%} din fereastră")
    return f"{KIND_LABEL[h['kind']].capitalize()}, {h['start_s']:.1f}–{h['end_s']:.1f} s: " + ", ".join(parts) + "."


def cached_transcribe(path, provider):
    """Transcrierea se salvează în worker/tmp/ ca să nu plătim API-ul la fiecare rulare pe aceeași piesă."""
    import hashlib
    import os
    prov = provider or os.getenv("TRANSCRIBE_PROVIDER", "local")
    if prov == "none":
        return transcribe(path, prov)
    digest = hashlib.sha1(Path(path).read_bytes()).hexdigest()[:12]
    cache = Path(__file__).resolve().parent / "tmp" / f"words_{digest}_{prov}.json"
    if cache.exists():
        return prov, json.loads(cache.read_text())
    prov, words = transcribe(path, prov)
    cache.parent.mkdir(exist_ok=True)
    cache.write_text(json.dumps(words, ensure_ascii=False))
    return prov, words


def analyze(path, track_id="trk_local", provider=None, vocals_path=None, use_llm=True, timings=None,
            lyrics=None, title=None, artist=None):
    """`timings` (dict, opțional) primește duratele în ms: transcribe, analyze, llm.

    `lyrics` (versurile oficiale, .txt sau .lrc), `title`, `artist`: opționale, ajută corectarea versurilor.
    """
    import time
    timings = {} if timings is None else timings
    t0 = time.perf_counter()
    y, sr = librosa.load(path, sr=SR, mono=True)
    duration = len(y) / sr
    tempo, beat_times, energy, repetition = audio_features(y, sr)

    t1 = time.perf_counter()
    provider, words = cached_transcribe(vocals_path or path, provider)
    if words and provider in ("openai", "local") and use_llm:
        import lyrics as lyrics_fix
        if lyrics_fix.enabled():
            try:
                words, _ = lyrics_fix.correct(words, vocals_path or path, lyrics, title, artist)
            except Exception as e:  # corectarea e opțională: rămânem pe transcrierea brută
                print(f"! corectarea versurilor a eșuat ({e}); folosesc transcrierea brută", file=sys.stderr)
    t2 = time.perf_counter()
    rows = score_windows(candidate_windows(beat_times, duration), energy, repetition, words)
    pool = candidates_by_kind(rows, bool(words))
    for c in pool:
        c["end_s"] = natural_end(c["start_s"], c["end_s"], words, beat_times, duration)
        c["words"] = [w for w in words if w["start_s"] >= c["start_s"] and w["end_s"] <= c["end_s"]]
        c["lyrics"] = " ".join(w["w"] for w in c["words"])

    hooks, picker = [], "signal"
    t3 = time.perf_counter()
    if pool and use_llm:
        try:
            hooks, picker = pick_by_llm(pool, tempo, duration), "llm"
        except Exception as e:  # LLM-ul e opțional: fără el alegem din semnal
            print(f"! LLM indisponibil ({e}); aleg din semnal", file=sys.stderr)
    t4 = time.perf_counter()
    if pool and not hooks:
        hooks = pick_by_signal(pool)
    ms = lambda a, b: int((b - a) * 1000)
    timings.update(transcribe=ms(t1, t2), analyze=ms(t0, t1) + ms(t2, t3), llm=ms(t3, t4))
    print(f"  {len(pool)} candidați ({', '.join(c['kind'] for c in pool)}), ales de: {picker}", file=sys.stderr)

    segments = []
    for rank, h in enumerate(hooks, 1):
        segments.append({
            "id": f"seg_{rank}",
            "rank": rank,
            "kind": h["kind"],
            "start_s": round(h["start_s"], 3),
            "end_s": round(h["end_s"], 3),
            "score": round(min(1.0, max(0.0, h["score"])), 4),
            "features": {"energy": round(h["energy"], 4), "repetition": round(h["repetition"], 4),
                         "vocal_density": round(h["vocal_density"], 4)},
            "lyrics": h["lyrics"],
            "words": h["words"],
            "reason": h.get("reason") or default_reason(h),
        })
    if not segments:  # piesă mai scurtă de 15 s: o singură fereastră cu toată piesa
        segments = [{"id": "seg_1", "rank": 1, "start_s": 0.0, "end_s": round(duration, 3), "score": 0.0,
                     "features": {"energy": 0.0, "repetition": 0.0, "vocal_density": 0.0},
                     "lyrics": " ".join(w["w"] for w in words), "words": words,
                     "reason": "Piesa e mai scurtă de 15 s; folosim toată piesa."}]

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
    ap.add_argument("--no-llm", action="store_true", help="fără LLM: hook-uri doar din semnal, versuri necorectate")
    ap.add_argument("--lyrics", help="fișier cu versurile oficiale (.txt sau .lrc), opțional")
    ap.add_argument("--title")
    ap.add_argument("--artist")
    ap.add_argument("--out")
    a = ap.parse_args()

    lyrics_text = Path(a.lyrics).read_text() if a.lyrics else None
    result = analyze(a.audio, a.track_id, a.provider, a.vocals, use_llm=not a.no_llm,
                     lyrics=lyrics_text, title=a.title, artist=a.artist)
    validate(result)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(text)
        print(f"OK -> {a.out}", file=sys.stderr)
    else:
        print(text)
    for s in result["segments"]:
        print(f"  #{s['rank']} [{s.get('kind', '?')}] {s['start_s']:.1f}-{s['end_s']:.1f}s score={s['score']} {s['reason']}",
              file=sys.stderr)


if __name__ == "__main__":
    main()
