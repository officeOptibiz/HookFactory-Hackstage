"""Re-randare din comentariile de la aprobare: comentariul liber („text mai mare”, „fără versuri”,
„scoate ultimul vers”, „mai energic”) → modificări concrete, aplicate pe concept, stil și tăietură.

LLM-ul doar alege modificările dintr-o listă închisă (JSON validat); aplicarea e deterministă,
deci nu poate inventa versuri, nu poate muta hook-ul în altă parte a piesei și nu poate scoate clipul din limite.

Utilizare (test):  python revise.py segments.json concepts.json con_1_1 "text mai mare și fără bara de sus"
"""
import json
import sys

from llm import chat_json

TEMPLATES = ["karaoke", "pov", "beat_montage"]
MIN_LEN, MAX_LEN = 6.0, 30.0
TAIL = 0.5
LINE_GAP = 0.6       # pauză care desparte două versuri (pentru „scoate primul / ultimul vers”)

SYSTEM = """Ești editorul video al unei echipe de label. Primești un clip vertical (9:16) generat automat
pentru o piesă și comentariul cuiva care l-a revizuit (artist, manager, jurat). Transformă comentariul în
modificări concrete, DOAR din cele disponibile în schemă. Reguli:
- Schimbă doar ce cere comentariul; restul rămâne null (= neschimbat).
- Textele noi (on_screen_text, description) sunt în română, naturale, fără emoji; on_screen_text scurt (max ~70 de caractere).
- Nu inventa versuri și nu muta hook-ul în altă parte a piesei. Poți doar tăia versuri de la început / sfârșit
  sau scurta / lungi puțin capetele (în secunde, max ±4 s). Dacă scoți versuri de la un capăt, lasă delta pe 0
  la acel capăt (tăietura pe vers e deja corectă).
- Culorile sunt #RRGGBB. text_scale: 1 = normal, 1.3 = mare, 0.8 = mic.
- „fără text / fără versuri / mai curat” → lyrics "none" (și eventual header false dacă cere fără niciun text).
- „mai energic / mai dinamic” → de obicei template beat_montage sau beat_zoom true; „mai calm” → karaoke, beat_zoom false.
- Ce nu se poate face cu aceste opțiuni (ex. alt videoclip, alt artist, efecte speciale) trece în `nu_se_poate`.
- `rezumat`: o propoziție în română, pentru jurnal, despre ce ai schimbat."""

_nul = lambda t: {"type": [t, "null"]}  # noqa: E731

SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["rezumat", "template", "concept", "style", "taiere", "nu_se_poate"],
    "properties": {
        "rezumat": {"type": "string"},
        "template": {"type": ["string", "null"], "enum": TEMPLATES + [None]},
        "concept": {
            "type": "object", "additionalProperties": False,
            "required": ["on_screen_text", "description"],
            "properties": {"on_screen_text": _nul("string"), "description": _nul("string")},
        },
        "style": {
            "type": "object", "additionalProperties": False,
            "required": ["lyrics", "header", "text_scale", "accent", "text_color", "font", "position",
                         "progress_bar", "beat_zoom"],
            "properties": {
                "lyrics": {"type": ["string", "null"], "enum": ["word", "phrase", "none", None]},
                "header": _nul("boolean"),
                "text_scale": _nul("number"),
                "accent": _nul("string"),
                "text_color": _nul("string"),
                "font": {"type": ["string", "null"], "enum": ["poppins", "anton", None]},
                "position": {"type": ["string", "null"], "enum": ["top", "middle", "bottom", None]},
                "progress_bar": _nul("boolean"),
                "beat_zoom": _nul("boolean"),
            },
        },
        "taiere": {
            "type": "object", "additionalProperties": False,
            "required": ["scoate_versuri_inceput", "scoate_versuri_final", "start_delta_s", "end_delta_s"],
            "properties": {
                "scoate_versuri_inceput": {"type": "integer"},
                "scoate_versuri_final": {"type": "integer"},
                "start_delta_s": {"type": "number"},
                "end_delta_s": {"type": "number"},
            },
        },
        "nu_se_poate": {"type": "array", "items": {"type": "string"}},
    },
}


def lines_of(words):
    """Versurile din segment: grupuri de cuvinte despărțite de pauze sau de majusculă (început de vers)."""
    out, cur = [], []
    for w in words:
        if cur and (w["start_s"] - cur[-1]["end_s"] >= LINE_GAP or (w["w"][:1].isupper() and len(cur) >= 3)):
            out.append(cur)
            cur = []
        cur.append(w)
    if cur:
        out.append(cur)
    return out


def plan(feedback, concept, style, segment):
    """Comentariu → modificări (dict validat după SCHEMA)."""
    lines = lines_of(segment.get("words") or [])
    user = json.dumps({
        "comentariu": feedback,
        "clip": {
            "template": concept.get("template"),
            "on_screen_text": concept.get("on_screen_text"),
            "description": concept.get("description"),
            "durata_s": round(segment["end_s"] - segment["start_s"], 1),
            "versuri": [" ".join(w["w"] for w in ln) for ln in lines],
            "stil_actual": {k: v for k, v in (style or {}).items() if k not in ("text_cues", "header_text")} or "implicit",
        },
    }, ensure_ascii=False)

    def check(d):
        errs = []
        st = d["style"]
        for k in ("accent", "text_color"):
            v = st.get(k)
            if v is not None and not (isinstance(v, str) and len(v.lstrip("#")) == 6):
                errs.append(f"style.{k} trebuie să fie #RRGGBB")
        if st.get("text_scale") is not None and not 0.6 <= st["text_scale"] <= 1.6:
            errs.append("text_scale între 0.6 și 1.6")
        t = d["taiere"]
        if t["scoate_versuri_inceput"] < 0 or t["scoate_versuri_final"] < 0:
            errs.append("numărul de versuri tăiate nu poate fi negativ")
        if t["scoate_versuri_inceput"] + t["scoate_versuri_final"] >= max(1, len(lines)):
            errs.append(f"clipul are doar {len(lines)} versuri; trebuie să rămână cel puțin unul")
        if abs(t["start_delta_s"]) > 4 or abs(t["end_delta_s"]) > 4:
            errs.append("start_delta_s / end_delta_s între -4 și 4")
        return "; ".join(errs) or None

    return chat_json(SYSTEM, user, SCHEMA, name="revizie", check=check)


def apply(p, concept, style, segment, track_words=None, track_duration=None):
    """Aplică planul: întoarce (concept nou, stil nou, segment nou). Segmentul rămâne în limite."""
    new_concept = dict(concept)
    for k, v in p["concept"].items():
        if v:
            new_concept[k] = v
    if p["template"]:
        new_concept["template"] = p["template"]

    new_style = dict(style or {})
    for k, v in p["style"].items():
        if v is not None:
            new_style[k] = v

    start, end = float(segment["start_s"]), float(segment["end_s"])
    words = segment.get("words") or []
    lines = lines_of(words)
    t = p["taiere"]
    a, b = t["scoate_versuri_inceput"], t["scoate_versuri_final"]
    if lines and (a or b) and a + b < len(lines):
        kept = lines[a:len(lines) - b]
        if a:
            start = max(start, kept[0][0]["start_s"] - 0.25)
        if b:
            nxt = lines[len(lines) - b][0]["start_s"]
            end = min(end, kept[-1][-1]["end_s"] + TAIL, nxt - 0.05)
    # când se scot versuri de la un capăt, tăierea pe vers e suficientă: ignorăm secundele de la acel capăt
    if not a:
        start += t["start_delta_s"]
    if not b:
        end += t["end_delta_s"]
    start = max(0.0, start)
    if track_duration:
        end = min(end, float(track_duration))
    if end - start < MIN_LEN:                     # prea scurt: lungim simetric cât se poate
        pad = (MIN_LEN - (end - start)) / 2
        start, end = max(0.0, start - pad), end + pad
    end = min(end, start + MAX_LEN)

    source = track_words if track_words else words
    new_words = [w for w in source if w["start_s"] >= start - 0.05 and w["end_s"] <= end + 0.05]
    new_segment = dict(segment, start_s=round(start, 3), end_s=round(end, 3), words=new_words)
    # textul editat de om pe cronologie: timpii lui sunt relativi la tăietura veche → la tăietură nouă revin
    # versurile automate; titlul editat cedează dacă AI-ul schimbă textul de ecran
    if "text_cues" in new_style and (new_segment["start_s"], new_segment["end_s"]) != (round(float(segment["start_s"]), 3), round(float(segment["end_s"]), 3)):
        new_style.pop("text_cues")
    if "header_text" in new_style and p["concept"].get("on_screen_text"):
        new_style.pop("header_text")
    return new_concept, new_style, new_segment


def changed(concept, style, segment, c, s, seg):
    """True dacă revizia schimbă ceva vizibil (altfel nu are rost o randare nouă)."""
    return (c.get("template") != concept.get("template") or c.get("on_screen_text") != concept.get("on_screen_text")
            or (s or {}) != (style or {})
            or abs(seg["start_s"] - segment["start_s"]) > 0.05 or abs(seg["end_s"] - segment["end_s"]) > 0.05)


def revise(feedback, concept, style, segment, track_words=None, track_duration=None):
    p = plan(feedback, concept, style, segment)
    c, s, seg = apply(p, concept, style, segment, track_words, track_duration)
    return p, c, s, seg


if __name__ == "__main__":
    from pathlib import Path
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    segs = json.loads(Path(sys.argv[1]).read_text())
    con = next(c for c in json.loads(Path(sys.argv[2]).read_text())["concepts"] if c["id"] == sys.argv[3])
    seg = next(s for s in segs["segments"] if s["id"] == con["segment_id"])
    p, c, s, sg = revise(sys.argv[4], con, None, seg, segs.get("words"), segs.get("duration_s"))
    print(json.dumps({"plan": p, "template": c["template"], "on_screen_text": c.get("on_screen_text"),
                      "style": s, "segment": [sg["start_s"], sg["end_s"], " ".join(w["w"] for w in sg["words"])[-80:]]},
                     ensure_ascii=False, indent=1))
