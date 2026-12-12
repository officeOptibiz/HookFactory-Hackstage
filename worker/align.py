"""Aliniere: text corect (versuri oficiale sau gpt-4o-transcribe) peste timpii pe cuvânt de la whisper-1.

Whisper dă timpi buni, dar aude greșit; textul de referință e corect, dar fără timpi.
Le aliniem cuvânt cu cuvânt (difflib pe forme normalizate) și păstrăm ce e mai bun din fiecare.
"""
import difflib
import re
import unicodedata

PUNCT = "\"'„”“«»‚‘’.,!?;:()[]…–—"


def norm(word):
    """Formă de comparat: litere mici, fără diacritice, fără punctuație, fără cratimă."""
    w = unicodedata.normalize("NFKD", word.lower())
    w = "".join(ch for ch in w if not unicodedata.combining(ch))
    return re.sub(r"[^0-9a-z]", "", w)


def text_words(text):
    """Cuvintele de afișat din textul de referință (păstrează cratima și diacriticele, scoate punctuația de pe margini)."""
    out = []
    for tok in text.split():
        tok = tok.strip(PUNCT)
        if norm(tok):
            out.append(tok)
    return out


def _spread(texts, start, end):
    """Împarte intervalul [start, end] între cuvinte, proporțional cu lungimea lor."""
    lens = [max(1, len(t)) for t in texts]
    total = sum(lens)
    out, t = [], start
    for txt, n in zip(texts, lens):
        d = (end - start) * n / total
        out.append({"w": txt, "start_s": round(t, 3), "end_s": round(t + d, 3)})
        t += d
    return out


def _sim(x, y):
    if x == y:
        return 1.0
    return difflib.SequenceMatcher(None, x, y, autojunk=False).ratio()


def _nw(a, b, gap=-0.45):
    """Needleman-Wunsch pe cuvinte normalizate; scor de potrivire din asemănarea literelor (−1..1).

    Întoarce perechi (i, j) cu None pentru goluri, în ordine.
    """
    n, m = len(a), len(b)
    score = [[0.0] * (m + 1) for _ in range(n + 1)]
    move = [[0] * (m + 1) for _ in range(n + 1)]  # 0 diag, 1 sus (doar a), 2 stânga (doar b)
    for i in range(1, n + 1):
        score[i][0], move[i][0] = i * gap, 1
    for j in range(1, m + 1):
        score[0][j], move[0][j] = j * gap, 2
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d = score[i - 1][j - 1] + (2 * _sim(a[i - 1], b[j - 1]) - 1)
            u = score[i - 1][j] + gap
            l = score[i][j - 1] + gap
            best = max(d, u, l)
            score[i][j], move[i][j] = best, (0 if best == d else 1 if best == u else 2)
    pairs, i, j = [], n, m
    while i or j:
        mv = move[i][j]
        if mv == 0:
            pairs.append((i - 1, j - 1)); i -= 1; j -= 1
        elif mv == 1:
            pairs.append((i - 1, None)); i -= 1
        else:
            pairs.append((None, j - 1)); j -= 1
    return pairs[::-1]


def align(timed, text, keep_extra_min=3, min_sim=0.45):
    """`timed`: cuvinte whisper [{w, start_s, end_s}]; `text`: text de referință.

    Întoarce cuvinte cu textul de referință și timpii whisper, plus statistici.
    - perechi asemănătoare: textul de referință, timpii whisper
    - cuvinte doar în whisper: păstrate dacă sunt măcar `keep_extra_min` la rând (ex. o strofă sau un refren
      repetat pe care textul de referință l-a sărit), corectate cu înlocuirile învățate din restul piesei;
      altfel aruncate (zgomot)
    - cuvinte doar în text: puse în pauza dintre vecini (sau împărțite cu vecinul)
    - cuvintele lipite greșit de whisper („t am” → „ți-am”) se rezolvă prin înlocuirile învățate
    """
    ref = text_words(text)
    a = [norm(w["w"]) for w in timed]
    b = [norm(w) for w in ref]
    pairs = _nw(a, b)

    # grupăm în blocuri: perechi bune vs. tot ce e între ele (whisper-only, ref-only, perechi slabe)
    blocks, cur = [], {"wi": [], "rj": []}
    for i, j in pairs:
        good = i is not None and j is not None and _sim(a[i], b[j]) >= min_sim
        if good:
            if cur["wi"] or cur["rj"]:
                blocks.append(("gap", cur)); cur = {"wi": [], "rj": []}
            blocks.append(("pair", (i, j)))
        else:
            if i is not None:
                cur["wi"].append(i)
            if j is not None:
                cur["rj"].append(j)
    if cur["wi"] or cur["rj"]:
        blocks.append(("gap", cur))

    # corecturi învățate din golurile mici (≤3 cuvinte de fiecare parte), ex. ("t","am") -> ["ți-am"]
    fixes = {}
    for kind, v in blocks:
        if kind == "gap" and v["wi"] and v["rj"] and len(v["wi"]) <= 3 and len(v["rj"]) <= 3:
            fixes.setdefault(tuple(a[i] for i in v["wi"]), [ref[j] for j in v["rj"]])
        if kind == "pair" and a[v[0]] != b[v[1]]:
            fixes.setdefault((a[v[0]],), [ref[v[1]]])

    def apply_fixes(words):
        out, k = [], 0
        while k < len(words):
            for n in (3, 2, 1):
                key = tuple(norm(w["w"]) for w in words[k:k + n])
                if len(key) == n and key in fixes:
                    out += _spread(fixes[key], words[k]["start_s"], words[k + n - 1]["end_s"])
                    k += n
                    break
            else:
                out.append(dict(words[k]))
                k += 1
        return out

    out = []
    stats = {"matched": 0, "replaced": 0, "kept_extra": 0, "dropped_extra": 0, "inserted": 0}
    for idx, (kind, v) in enumerate(blocks):
        if kind == "pair":
            i, j = v
            out.append({"w": ref[j], "start_s": timed[i]["start_s"], "end_s": timed[i]["end_s"]})
            stats["matched"] += 1
            continue
        wi, rj = v["wi"], v["rj"]
        if wi and rj and len(wi) <= 2 * len(rj) + 1 and len(rj) <= 2 * len(wi) + 1:
            # aceeași bucată, auzită diferit: textul de referință pe intervalul whisper
            out += _spread([ref[j] for j in rj], timed[wi[0]]["start_s"], timed[wi[-1]]["end_s"])
            stats["replaced"] += len(rj)
        elif len(wi) >= keep_extra_min and len(wi) > len(rj):
            # bucată pe care textul de referință a sărit-o: whisper corectat
            out += apply_fixes([timed[i] for i in wi])
            stats["kept_extra"] += len(wi)
            stats["dropped_extra"] += 0
        elif rj:
            prev_end = out[-1]["end_s"] if out else (timed[wi[0]]["start_s"] if wi else 0.0)
            nxt = next((b for b in blocks[idx + 1:] if b[0] == "pair"), None)
            next_start = timed[nxt[1][0]]["start_s"] if nxt else prev_end + 0.4 * len(rj)
            if wi:
                prev_end, next_start = min(prev_end, timed[wi[0]]["start_s"]), max(timed[wi[-1]]["end_s"], prev_end)
            if next_start - prev_end < 0.12 * len(rj) and out:
                last = out.pop()
                out += _spread([last["w"]] + [ref[j] for j in rj], last["start_s"], max(last["end_s"], next_start))
            else:
                out += _spread([ref[j] for j in rj], prev_end, next_start)
            stats["inserted"] += len(rj)
            stats["dropped_extra"] += len(wi)
        else:
            stats["dropped_extra"] += len(wi)
    out.sort(key=lambda w: w["start_s"])
    for k, w in enumerate(out):
        w["end_s"] = max(w["end_s"], w["start_s"])
        if k + 1 < len(out):
            w["end_s"] = min(w["end_s"], max(w["start_s"], out[k + 1]["start_s"]))
    return out, stats
