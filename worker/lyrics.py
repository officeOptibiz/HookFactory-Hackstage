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
- "versuri_whisper": lista versurilor, cu index. Structura e de încredere: fiecare vers chiar a fost cântat, inclusiv repetițiile. Cuvintele pot fi auzite greșit.
- "a_doua_transcriere": un text independent al aceleiași piese. Poate avea cuvinte mai corecte, dar poate sări repetiții sau poate greși alte cuvinte.
- opțional "versuri_oficiale": textul oficial. Dacă există, are prioritate pentru cuvinte și ortografie.
Pentru FIECARE index întorci versul corect, cel mai plauzibil:
- Română corectă: diacritice (ă â î ș ț), cratime la clitice (s-o, ți-am, l-a, uitându-mi, n-am), majusculă la începutul versului, fără punctuație la final.
- Când transcrierile nu se potrivesc, alege varianta gramaticală care are sens în contextul piesei.
- Versurile repetate (refrenul) se scriu identic peste tot.
- Nu uni și nu împărți versuri; păstrează aproximativ aceleași cuvinte ca versul whisper (corectezi, nu rescrii).
- Nu inventa conținut pe care nicio sursă nu îl susține. Dacă un vers e doar zgomot de neînțeles, întoarce "".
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


def correct(words, path, official=None, title=None, artist=None):
    """Întoarce (cuvinte corectate cu timpi, info)."""
    if not words:
        return words, {"lyrics_fix": "skipped (fără cuvinte)"}
    second = second_opinion(path, title, artist)
    lines = lines_from_words(words)
    payload = {"versuri_whisper": [{"i": k, "text": " ".join(w["w"] for w in ln)} for k, ln in enumerate(lines)],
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

    out, changed, dropped = [], 0, 0
    for k, ln in enumerate(lines):
        text = fixed.get(k, "")
        if not text:
            dropped += 1
            continue
        if text != " ".join(w["w"] for w in ln):
            changed += 1
        new, _ = align(ln, text, keep_extra_min=10 ** 6)  # în interiorul versului, textul corectat are prioritate
        out += match_case(new, ln)
    info = {"lyrics_fix": model, "second_opinion": os.getenv("TRANSCRIBE_TEXT_MODEL", "gpt-4o-transcribe"),
            "official_lyrics": bool(official), "lines": len(lines), "lines_changed": changed, "lines_dropped": dropped}
    print(f"  versuri: {changed}/{len(lines)} versuri corectate, {dropped} aruncate ({model}"
          f"{', cu versuri oficiale' if official else ''})", file=sys.stderr)
    return out, info
