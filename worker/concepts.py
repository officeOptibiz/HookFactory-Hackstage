"""Concepte de clip pentru fiecare hook: 3 per hook (karaoke / pov / beat_montage), generate de LLM.

Utilizare:
    python concepts.py segments.json [--title "Din Trecut"] [--artist "The Motans feat. Alina Eremia"]
                                     [--lyrics versuri.txt] [--out concepts.json]

Ieșire: JSON valid după contracts/schemas/concepts.schema.json
"""
import argparse
import json
import sys
from pathlib import Path

import jsonschema
from dotenv import load_dotenv

from llm import chat_json, provider

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "contracts" / "schemas" / "concepts.schema.json"
TEMPLATES = ["karaoke", "pov", "beat_montage"]
KIND_LABEL = {"chorus": "refren", "drop": "drop", "verse": "strofă"}

# Schema cerută LLM-ului (fără limite de lungime: le verificăm noi după contract și cerem refacere)
LLM_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["hooks"],
    "properties": {"hooks": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["segment_id", "concepts"],
        "properties": {
            "segment_id": {"type": "string"},
            "concepts": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["template", "on_screen_text", "description", "hashtags", "creator_brief"],
                "properties": {
                    "template": {"type": "string", "enum": TEMPLATES},
                    "on_screen_text": {"type": "string"},
                    "description": {"type": "string"},
                    "hashtags": {"type": "array", "items": {"type": "string"}},
                    "creator_brief": {"type": "string"},
                },
            }},
        },
    }}},
}

SYSTEM = """Ești social media strategist la un label muzical din România. Faci concepte de clipuri verticale 9:16 (TikTok, Reels, Shorts) pentru fragmente dintr-o piesă.
Pentru FIECARE hook primit faci exact 3 concepte, câte unul pe fiecare template:
- karaoke: versurile fragmentului apar pe ecran cuvânt cu cuvânt, peste un fundal; textul de pe ecran invită la cântat.
- pov: un text „POV: ...” scurt, relatabil, care leagă emoția versurilor de o situație din viața reală.
- beat_montage: montaj rapid cu imagini ale artistului tăiate pe beat; textul de pe ecran e scurt și puternic.
Reguli:
- on_screen_text: max 80 de caractere, în limba piesei, fără hashtag-uri. Poate avea un emoji.
- description: caption-ul postării, max 300 de caractere, natural, fără clișee de marketing.
- hashtags: 3-6, fiecare începe cu # și nu are spații; amestecă generale (#newmusic) cu specifice piesei/artistului.
- creator_brief: 1-2 propoziții pentru creatori sau fani care vor să folosească sunetul (ce să filmeze), max 300 de caractere.
- Folosește versurile și tipul fragmentului (refren / drop / strofă). Un drop cere ceva vizual și energic, o strofă ceva narativ, un refren ceva de cântat împreună.
- Dacă primești versurile oficiale, folosește-le pentru ortografia corectă: transcrierea automată poate avea greșeli.
- Nu inventa fapte despre artist (premii, colaborări, evenimente)."""


def build_concepts(segments_doc, title=None, artist=None, lyrics=None):
    segs = segments_doc["segments"]
    hooks = [{
        "segment_id": s["id"], "rank": s["rank"], "tip": KIND_LABEL.get(s.get("kind"), "hook"),
        "interval": f"{s['start_s']:.1f}-{s['end_s']:.1f} s",
        "versuri": s.get("lyrics") or "(fără versuri / instrumental)",
        "de_ce_e_hook": s.get("reason", ""),
    } for s in segs]
    info = []
    if artist or title:
        info.append(f"Piesa: {artist or '?'} – {title or '?'}")
    info.append(f"Tempo {segments_doc.get('tempo_bpm', 0):.0f} BPM, durată {segments_doc.get('duration_s', 0):.0f} s")
    if lyrics:
        info.append("Versurile oficiale:\n" + lyrics.strip()[:4000])
    user = "\n".join(info) + "\n\nHook-uri:\n" + json.dumps(hooks, ensure_ascii=False, indent=1)

    contract = json.loads(SCHEMA.read_text())
    seg_ids = [s["id"] for s in segs]
    result = {}

    def to_contract(data):
        concepts = []
        for h in data["hooks"]:
            for n, c in enumerate(h["concepts"], 1):
                item = {
                    "id": f"con_{h['segment_id'].removeprefix('seg_')}_{n}",
                    "segment_id": h["segment_id"],
                    "template": c["template"],
                    "on_screen_text": c["on_screen_text"].strip(),
                    "description": c["description"].strip(),
                    "hashtags": [t.strip() if t.strip().startswith("#") else "#" + t.strip() for t in c["hashtags"]],
                }
                if c["creator_brief"].strip():
                    item["creator_brief"] = c["creator_brief"].strip()
                concepts.append(item)
        return {"track_id": segments_doc["track_id"], "llm_provider": provider(), "concepts": concepts}

    def check(data):
        got = [h["segment_id"] for h in data["hooks"]]
        if sorted(got) != sorted(seg_ids):
            return f"Trebuie câte o intrare pentru fiecare hook: {seg_ids}; ai trimis {got}."
        for h in data["hooks"]:
            if sorted(c["template"] for c in h["concepts"]) != sorted(TEMPLATES):
                return f"{h['segment_id']}: trebuie exact 3 concepte, câte unul pe template-urile {TEMPLATES}."
        out = to_contract(data)
        errors = [f"{'/'.join(map(str, e.absolute_path))}: {e.message}"
                  for e in jsonschema.Draft202012Validator(contract).iter_errors(out)]
        if errors:
            return "Nu respectă limitele: " + "; ".join(errors[:6]) + ". Scurtează / corectează și trimite din nou tot."
        result["out"] = out
        return None

    chat_json(SYSTEM, user, LLM_SCHEMA, name="concepts", check=check)
    out = result["out"]
    template_order = {t: k for k, t in enumerate(TEMPLATES)}
    out["concepts"].sort(key=lambda c: (seg_ids.index(c["segment_id"]), template_order[c["template"]]))
    for c in out["concepts"]:  # id-urile după ordinea finală: con_<hook>_<1..3>
        c["id"] = f"con_{c['segment_id'].removeprefix('seg_')}_{template_order[c['template']] + 1}"
    return out


def main():
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("segments")
    ap.add_argument("--title")
    ap.add_argument("--artist")
    ap.add_argument("--lyrics", help="fișier text cu versurile oficiale (opțional)")
    ap.add_argument("--out")
    a = ap.parse_args()

    doc = json.loads(Path(a.segments).read_text())
    lyrics = Path(a.lyrics).read_text() if a.lyrics else None
    out = build_concepts(doc, a.title, a.artist, lyrics)
    text = json.dumps(out, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(text)
        print(f"OK -> {a.out}", file=sys.stderr)
    else:
        print(text)
    for c in out["concepts"]:
        print(f"  {c['id']} [{c['template']}] {c['on_screen_text']}", file=sys.stderr)


if __name__ == "__main__":
    main()
