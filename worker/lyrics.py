"""Versuri cât mai corecte, cu timpi pe cuvânt.

1. whisper-1 dă cuvinte cu timpi (structura e bună: fiecare vers chiar a fost cântat, cu repetiții), dar aude greșit.
2. gpt-4o-transcribe dă un al doilea text, independent (mai bun pe unele cuvinte, dar sare repetiții și greșește altele).
3. Un LLM corectează vers cu vers, având ambele transcrieri + versurile oficiale (dacă există, au prioritate):
   ortografie românească, diacritice, cratime (s-o, ți-am, uitându-mi), refrene scrise identic.
4. Fiecare vers corectat e aliniat doar peste cuvintele whisper ale aceluiași vers (nu se poate muta în altă parte).

Variabile: LYRICS_FIX=1|0 (implicit 1 cu OpenAI), LYRICS_MODEL (implicit gpt-5.4), TRANSCRIBE_TEXT_MODEL (implicit gpt-4o-transcribe).
"""
import hashlib
import json
import os
import sys
from pathlib import Path

from align import align

CACHE = Path(__file__).resolve().parent / "tmp"
LINE_GAP = 0.6
LINE_MAX_WORDS = 10


def enabled():
    return os.getenv("LYRICS_FIX", "1") != "0" and bool(os.getenv("OPENAI_API_KEY"))


def _cached(name, fn):
    CACHE.mkdir(exist_ok=True)
    p = CACHE / name
    if p.exists():
        return json.loads(p.read_text())
    val = fn()
    p.write_text(json.dumps(val, ensure_ascii=False))
    return val


def second_opinion(path, title=None, artist=None):
    """Text de la gpt-4o-transcribe (fără timpi). Cache după conținutul fișierului."""
    model = os.getenv("TRANSCRIBE_TEXT_MODEL", "gpt-4o-transcribe")
    digest = hashlib.sha1(Path(path).read_bytes()).hexdigest()[:12]

    def call():
        from openai import OpenAI
        prompt = "Versurile unei piese în limba română, cu diacritice."
        if title or artist:
            prompt = f"Versurile piesei „{title or ''}” – {artist or ''}. Română, cu diacritice."
        with open(path, "rb") as f:
            return OpenAI().audio.transcriptions.create(model=model, file=f, prompt=prompt).text

    return _cached(f"text_{digest}_{model}.json", call)


def clean_official(text):
    """Text simplu din .txt sau .lrc: scoate marcajele de timp [mm:ss.xx] și tag-urile LRC ([ar:...], [ti:...])."""
    import re
    out = []
    for line in text.splitlines():
        line = re.sub(r"\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]|<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>", "", line)
        if re.fullmatch(r"\s*\[[a-z]+:.*\]\s*", line, flags=re.I):
            continue
        # etichete de secțiune: „Strofa 1”, „Refren”, „[Chorus]”, „Bridge:” ...
        if re.fullmatch(r"\s*\[?\s*(strofa|strofă|refren|refrenul|pre-?refren|bridge|pod|intro|outro|verse|chorus|"
                        r"pre-?chorus|hook)\s*\d*\s*\]?\s*:?\s*", line, flags=re.I):
            continue
        out.append(line.strip())
    return "\n".join(out).strip()


def lines_from_words(words):
    """Împarte cuvintele whisper în versuri: pauză, majusculă după câteva cuvinte, sau lungime maximă."""
    lines, cur = [], []
    for w in words:
        if cur and (w["start_s"] - cur[-1]["end_s"] >= LINE_GAP
                    or (w["w"][:1].isupper() and len(cur) >= 3)
                    or len(cur) >= LINE_MAX_WORDS):
            lines.append(cur)
            cur = []
        cur.append(w)
    if cur:
        lines.append(cur)
    return lines


SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["lines"],
    "properties": {"lines": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["i", "text"],
        "properties": {"i": {"type": "integer"}, "text": {"type": "string"}},
    }}},
}

SYSTEM = """Corectezi transcrierea automată a versurilor unei piese cântate (de obicei în română).
Primești:
- "fragmente_whisper": transcrierea împărțită în fragmente scurte, cu index, în ordinea cântării. Un fragment poate tăia un vers la jumătate sau poate cuprinde finalul unui vers și începutul următorului — e normal. Tot ce e în fragmente chiar a fost cântat, inclusiv repetițiile. Cuvintele pot fi auzite greșit.
- "a_doua_transcriere": un text independent al aceleiași piese. Poate avea cuvinte mai corecte, dar poate sări repetiții sau poate greși alte cuvinte.
- opțional "versuri_oficiale": textul oficial. Dacă există, are prioritate pentru cuvinte; corectezi doar greșelile evidente de tastare din el (ex. diacritice lipsă: „in” → „în”). Ce s-a cântat de mai multe ori apare în versurile whisper de mai multe ori, chiar dacă textul oficial îl scrie o dată.
Pentru FIECARE index întorci același fragment, corectat (exact aceleași cuvinte cântate, scrise corect):
- NU muta cuvinte dintr-un fragment în altul și nu reîmpărți textul pe versuri: dacă fragmentul whisper începe la mijlocul unui vers, și corectura începe acolo.
- Română corectă: diacritice (ă â î ș ț), cratime la clitice (s-o, ți-am, l-a, uitându-mi, n-am), fără punctuație.
- Când transcrierile nu se potrivesc, alege varianta gramaticală care are sens în contextul piesei.
- Versurile repetate (refrenul) se scriu identic peste tot.
- Păstrează aproximativ același număr de cuvinte ca fragmentul whisper (corectezi, nu rescrii).
- Nu inventa conținut pe care nicio sursă nu îl susține. Dacă un fragment e doar zgomot de neînțeles, întoarce "".
Întorci exact câte o intrare pentru fiecare index primit."""


def match_case(new, orig):
    """Majusculele după whisper (urmăresc începutul versurilor cântate mai bine decât împărțirea noastră):
    un cuvânt nou e cu majusculă doar dacă primul cuvânt whisper pe care îl acoperă era cu majusculă."""
    used = set()
    for w in new:
        k = min(range(len(orig)), key=lambda i: abs(orig[i]["start_s"] - w["start_s"]))
        cap = orig[k]["w"][:1].isupper() and k not in used
        used.add(k)
        first = w["w"][:1]
        w["w"] = (first.upper() if cap else first.lower()) + w["w"][1:]
    return new


def line_starts(official_text):
    """Perechile (primul, al doilea cuvânt) de la începutul fiecărui vers oficial, normalizate."""
    from align import norm, text_words
    out = set()
    for line in official_text.splitlines():
        ws = [norm(w) for w in text_words(line)]
        if ws:
            out.add((ws[0], ws[1] if len(ws) > 1 else ""))
    return out


def case_from_official(new, starts):
    """Majusculă doar la cuvintele care încep un vers oficial (după primele două cuvinte)."""
    from align import norm
    for k, w in enumerate(new):
        nxt = norm(new[k + 1]["w"]) if k + 1 < len(new) else ""
        cap = (norm(w["w"]), nxt) in starts or (norm(w["w"]), "") in starts
        first = w["w"][:1]
        w["w"] = (first.upper() if cap else first.lower()) + w["w"][1:]
    return new


def correct(words, path, official=None, title=None, artist=None):
    """Întoarce (cuvinte corectate cu timpi, info)."""
    if not words:
        return words, {"lyrics_fix": "skipped (fără cuvinte)"}
    second = second_opinion(path, title, artist)
    lines = lines_from_words(words)
    payload = {"fragmente_whisper": [{"i": k, "text": " ".join(w["w"] for w in ln)} for k, ln in enumerate(lines)],
               "a_doua_transcriere": second}
    if official:
        payload["versuri_oficiale"] = clean_official(official)[:6000]
    if title or artist:
        payload["piesa"] = f"{artist or ''} – {title or ''}"
    user = json.dumps(payload, ensure_ascii=False, indent=1)
    model = os.getenv("LYRICS_MODEL", "gpt-5.4")
    key = hashlib.sha1((model + SYSTEM + user).encode()).hexdigest()[:12]

    def check(data):
        got = sorted(x["i"] for x in data["lines"])
        if got != list(range(len(lines))):
            return f"Trebuie exact câte o intrare pentru fiecare index 0..{len(lines) - 1}; ai trimis {len(got)}."
        bad = []
        for x in data["lines"]:
            n_old, n_new = len(lines[x["i"]]), len(x["text"].split())
            if n_old >= 3 and not (0.6 * n_old - 1 <= n_new <= 1.5 * n_old + 1):
                bad.append(f"{x['i']} ({n_old} cuvinte cântate, tu ai scris {n_new})")
        if bad:
            return ("Fragmentele " + ", ".join(bad[:8]) + " nu mai corespund cu ce s-a cântat în ele. "
                    "Corectează fiecare fragment pe loc, cu aceleași cuvinte cântate, fără să muți text între fragmente "
                    "și fără să ștergi repetițiile. Trimite din nou toate fragmentele.")
        return None

    def call():
        from llm import chat_json
        prev = os.environ.get("LLM_MODEL")
        os.environ["LLM_MODEL"] = model
        try:
            return chat_json(SYSTEM, user, SCHEMA, name="lyrics_fix", check=check)
        finally:
            if prev is None:
                os.environ.pop("LLM_MODEL", None)
            else:
                os.environ["LLM_MODEL"] = prev

    data = _cached(f"lyricsfix_{key}.json", call)
    fixed = {x["i"]: x["text"].strip() for x in data["lines"]}

    starts = line_starts(clean_official(official)) if official else None
    kept = [(k, fixed.get(k, "")) for k in range(len(lines))]
    changed = sum(1 for k, t in kept if t and t != " ".join(w["w"] for w in lines[k]))
    dropped = sum(1 for _, t in kept if not t)
    # aliniere pe toată piesa (suportă decalaje între fragmente); fragmentele golite rămân pe whisper doar dacă sunt lungi
    out, _ = align(words, " ".join(t for _, t in kept if t), keep_extra_min=4)
    out = case_from_official(out, starts) if starts else match_case(out, words)
    info = {"lyrics_fix": model, "second_opinion": os.getenv("TRANSCRIBE_TEXT_MODEL", "gpt-4o-transcribe"),
            "official_lyrics": bool(official), "lines": len(lines), "lines_changed": changed, "lines_dropped": dropped}
    print(f"  versuri: {changed}/{len(lines)} versuri corectate, {dropped} aruncate ({model}"
          f"{', cu versuri oficiale' if official else ''})", file=sys.stderr)
    return out, info
