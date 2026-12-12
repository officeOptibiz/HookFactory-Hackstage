"""Trenduri TikTok (hashtag-uri + sunete) prin Apify, potrivite cu AI pe hook-urile piesei.

Sursa: actorul Apify `automation-lab/tiktok-trends-scraper` (date publice TikTok: Creative Center / Explore), variabila APIFY_TOKEN.
(`eunit/tiktok-trends-scraper` a picat la redesign-ul paginii de trenduri TikTok, 12 dec.)
Varianta oficială (TikTok Research / Commercial Content API) cere aprobare de câteva săptămâni; pentru demo
folosim un furnizor terț. Fără APIFY_TOKEN: un set de EXEMPLU (marcat `source: "example"`, fără cifre inventate).

Utilizare (test):  python trends.py RO segments.json "Din trecut" "The Motans"
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ACTOR = os.getenv("APIFY_TRENDS_ACTOR", "automation-lab~tiktok-trends-scraper")
CACHE_H = float(os.getenv("TRENDS_CACHE_HOURS", "12"))
CACHE_DIR = Path(__file__).resolve().parent / "tmp" / "trends"
MAX_ITEMS = 30
MIN_SCORE = 50      # sub asta: potrivire slabă, nu o arătăm

# Fără token: formate și hashtag-uri generice, ca exemplu de interfață. Fără cifre (nu sunt date reale).
EXAMPLE = [
    {"type": "hashtag", "name": "muzicaromaneasca"}, {"type": "hashtag", "name": "romania"},
    {"type": "hashtag", "name": "lyrics"}, {"type": "hashtag", "name": "pov"},
    {"type": "hashtag", "name": "breakup"}, {"type": "hashtag", "name": "nostalgia"},
    {"type": "hashtag", "name": "singalong"}, {"type": "hashtag", "name": "newmusic"},
    {"type": "hashtag", "name": "transition"}, {"type": "hashtag", "name": "fyp"},
    {"type": "format", "name": "POV cu text pe ecran peste refren"},
    {"type": "format", "name": "Lip sync pe versul-cheie"},
    {"type": "format", "name": "Tranziții tăiate pe beat"},
    {"type": "format", "name": "Before / after (atunci vs. acum)"},
    {"type": "format", "name": "Karaoke: „cântă cu noi”, versurile pe ecran"},
]


FORMATS = [dict(x, generic=True) for x in EXAMPLE if x["type"] == "format"]


def _norm(it):
    t = it.get("type")
    if t == "hashtag":
        return {"type": "hashtag", "name": (it.get("name") or "").lstrip("#"), "author": None, "rank": it.get("rank"),
                "trend": it.get("trend") or it.get("trendStage"), "videos": it.get("publishedVideoCount"),
                "views": it.get("videoViews"), "url": it.get("hashtagUrl")}
    if t == "sound":
        if it.get("isOriginal"):          # „original sound” al unui creator: nu e un trend de piesă
            return None
        return {"type": "sound", "name": it.get("name"), "author": it.get("soundAuthor"), "rank": it.get("rank"),
                "trend": None, "videos": it.get("videosInSample"), "views": None,
                "url": it.get("linkedVideoUrl") or it.get("exampleVideoUrl")}
    return None


def _run(token, body):
    url = f"https://api.apify.com/v2/acts/{ACTOR}/run-sync-get-dataset-items?" + urllib.parse.urlencode(
        {"timeout": 240, "memory": 2048})
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())


def fetch(region="RO", period=7, max_items=MAX_ITEMS, refresh=False):
    """{source, region, period, fetched_at, items[]} — din cache (12 h), din Apify sau exemplu.
    Pe lângă trendurile reale, mereu și câteva formate generice (`generic: true`)."""
    from concurrent.futures import ThreadPoolExecutor
    region = region.upper()
    token = os.getenv("APIFY_TOKEN")
    if not token:
        return {"source": "example", "region": region, "period": period, "fetched_at": None,
                "note": "fără APIFY_TOKEN: exemplu, nu date reale", "items": EXAMPLE}
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / f"{region}_{period}_{max_items}.json"
    if not refresh and cache.exists() and time.time() - cache.stat().st_mtime < CACHE_H * 3600:
        return json.loads(cache.read_text())
    per = {7: 7, 30: 30}.get(int(period), 90)
    bodies = [{"trendType": "hashtag", "countryCode": region, "period": per, "maxResults": max_items},
              {"trendType": "sound", "countryCode": region, "period": per, "maxResults": 20}]
    with ThreadPoolExecutor(2) as ex:
        raws = list(ex.map(lambda b: _run(token, b), bodies))
    items = [x for x in (_norm(i) for raw in raws for i in raw) if x and x["name"]]
    seen, uniq = set(), []
    for x in items:
        k = (x["type"], x["name"].lower())
        if k not in seen:
            seen.add(k)
            uniq.append(x)
    if not uniq:
        raise RuntimeError("Apify nu a întors niciun trend")
    out = {"source": "apify:" + ACTOR.replace("~", "/"), "region": region, "period": period,
           "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "items": uniq + FORMATS}
    cache.write_text(json.dumps(out, ensure_ascii=False))
    return out


SYSTEM = """Ești strateg de conținut TikTok pentru un label din România. Primești hook-urile unei piese
(fragmentele alese pentru clipuri, cu versurile lor) și lista trendurilor actuale (hashtag-uri, sunete, formate).
Alege trendurile care se potrivesc REAL cu piesa (temă, emoție, energie, tip de video) și spune pe ce hook.
Reguli:
- Folosește DOAR trenduri din listă, cu numele exact (câmpul `trend`). Nu inventa trenduri sau cifre.
- Sunetele altor artiști NU se folosesc ca audio (clipul are piesa noastră): le poți propune doar ca idee de format.
- Ignoră trendurile fără legătură (make-up, branduri, sport, produse, creatori anume). Preferă trendurile reale
  (fără `generic`) când chiar se potrivesc; formatele `generic` sunt rezervă. Dacă nimic real nu se potrivește, spune-o în `de_ce`.
- `idee`: o propoziție concretă despre clip (ce se vede, ce text e pe ecran), în română naturală, fără emoji.
- `text_pe_ecran`: textul scurt pentru clip (max ~70 de caractere; la pov începe cu „POV:”).
- `template`: karaoke | pov | beat_montage — cel mai potrivit pentru idee.
- `hashtags`: 3–5, fără #, din listă sau evidente pentru piesă (numele artistului, genul).
- Varietate: fiecare trend o singură dată; folosește toate hook-urile și cel puțin două template-uri diferite.
- Sortează după potrivire; `scor` 0–100. Dacă un trend nu se potrivește, nu-l include (mai bine mai puține)."""

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["potriviri"],
    "properties": {"potriviri": {"type": "array", "items": {
        "type": "object", "additionalProperties": False,
        "required": ["trend", "tip", "segment_id", "scor", "de_ce", "idee", "text_pe_ecran", "template", "hashtags"],
        "properties": {
            "trend": {"type": "string"}, "tip": {"type": "string", "enum": ["hashtag", "sound", "format"]},
            "segment_id": {"type": "string"}, "scor": {"type": "integer"},
            "de_ce": {"type": "string"}, "idee": {"type": "string"}, "text_pe_ecran": {"type": "string"},
            "template": {"type": "string", "enum": ["karaoke", "pov", "beat_montage"]},
            "hashtags": {"type": "array", "items": {"type": "string"}},
        }}}},
}


def match(trends, segments, title="", artist="", n=5):
    """Trendurile potrivite pe hook-uri: listă de {trend, tip, segment_id, scor, de_ce, idee, template, hashtags}."""
    from llm import chat_json
    items = [t for t in trends["items"] if not t.get("promoted")]
    names = {t["name"] for t in items}
    seg_ids = {s["id"] for s in segments}
    user = json.dumps({
        "piesa": {"titlu": title, "artist": artist},
        "hooks": [{"segment_id": s["id"], "label": s.get("label"), "durata_s": round(s["end_s"] - s["start_s"], 1),
                   "versuri": " ".join(w["w"] for w in s.get("words", []))[:400]} for s in segments],
        "trenduri": [{k: v for k, v in t.items() if k in ("type", "name", "author", "rank", "trend", "views", "generic")}
                     for t in items[:60]],
        "cate": n,
    }, ensure_ascii=False)

    def check(d):
        bad = [p["trend"] for p in d["potriviri"] if p["trend"] not in names]
        badseg = [p["segment_id"] for p in d["potriviri"] if p["segment_id"] not in seg_ids]
        if bad:
            return f"Trenduri care nu sunt în listă: {bad}. Folosește doar numele exacte din listă."
        if badseg:
            return f"segment_id inexistent: {badseg}. Valori permise: {sorted(seg_ids)}."
        names_used = [p["trend"] for p in d["potriviri"]]
        if len(set(names_used)) < len(names_used):
            return "Fiecare trend o singură dată (ai repetat unul)."
        if len(d["potriviri"]) >= 3 and len({p["template"] for p in d["potriviri"]}) < 2:
            return "Folosește cel puțin două template-uri diferite."
        if not d["potriviri"]:
            return "Alege cel puțin o potrivire."
        return None

    d = chat_json(SYSTEM, user, SCHEMA, name="trenduri", check=check)
    by_name = {t["name"]: t for t in items}
    out = [p for p in sorted(d["potriviri"], key=lambda p: -p["scor"]) if p["scor"] >= MIN_SCORE][:n]
    for i, p in enumerate(out, 1):
        t = by_name.get(p["trend"], {})
        p["hashtags"] = [h.lstrip("#").strip() for h in p["hashtags"] if h.strip()][:5]
        p["url"] = t.get("url")
        p["rank"] = t.get("rank")
        # concept gata de trimis la /render (concepts.schema)
        p["concept"] = {"id": f"con_tr_{i}", "segment_id": p["segment_id"], "template": p["template"],
                        "on_screen_text": p["text_pe_ecran"], "description": p["idee"], "hashtags": p["hashtags"],
                        "trend": p["trend"]}
    return out


if __name__ == "__main__":
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    tr = fetch(sys.argv[1] if len(sys.argv) > 1 else "RO")
    print(tr["source"], len(tr["items"]), "trenduri")
    if len(sys.argv) > 2:
        segs = json.loads(Path(sys.argv[2]).read_text())["segments"]
        for p in match(tr, segs, *(sys.argv[3:5])):
            print(f"{p['scor']:3d}  {p['tip']:7s} {p['trend'][:40]:40s} → {p['segment_id']} [{p['template']}]  {p['idee']}")
