"""Campanii: brief-ul liber al artistului („vreau o campanie la L'Oréal în care să fiu așa…”) → prompt video
regizat, shot cu shot, în formatul folosit pentru reclamele generate (Seedance / Veo / Higgsfield).

LLM-ul vede pozele (artist, produs, logo) prin URL-uri semnate, ca să descrie exact cum arată artistul,
produsul și logo-ul. Un singur apel, cenți.
"""
import base64
import io
import os
from typing import Optional
from urllib.parse import urlparse

from llm import chat_json

EXAMPLE = """A 20-second high-fashion music-video ad in a clean white photo studio, ten shots with hard cuts on the beat. The woman has long, straight, glossy black hair parted in the middle, smoky eye makeup, a black sequined top, sheer black mesh arm sleeves with small gold rings on the upper arms and light blue jeans; she stays exactly the same in every shot.

0–2s: extreme close-up of her eyes, she slowly lifts her gaze straight into the lens while a strand of hair drifts across her face. 2–4.5s: hard cut to a medium shot, a strong gust of wind hits her from the left and her long hair whips out to the side in one shiny black sheet, she lifts her chin and holds the stare, quick snap zoom in. 4.5–5.5s: hard cut to the product standing alone on the white floor, macro shot, a fast streak of light glides across it. 5.5–8s: hard cut to a slow-motion profile shot, she turns her head away and her hair falls heavily over her shoulder like a black wave, the camera circles a quarter turn around her. 8–9s: hard cut to an extreme close-up of the product slowly rotating, sharp reflections, soft blurred background. 9–11.5s: hard cut to a close-up, she raises the product next to her cheek with the front facing the camera and looks into the lens with a slight smile, the camera pushes in fast and stops. 11.5–12.5s: hard cut to the product on the white floor while a few strands of black hair fall past it in the foreground, focus shifts from the hair to the product. 12.5–15.5s: hard cut to a wide shot of her full figure against the white wall, she runs her fingers through her hair, the product held loosely in her other hand, the gold rings catch the light, the camera pulls back fast. 15.5–18.2s: hard cut to a final close-up, the wind calms down and her hair settles, she gives a small confident smirk straight into the lens and holds it. 18.2–20s: hard cut to the brand logo alone in the centre of a pure white screen, perfectly still and sharp, one soft streak of light passes over it, nothing else on screen.

Keep her face, hair and outfit identical in every shot, and keep the product and the logo exactly as they look, same shape, colours and lettering. Every shot has its own camera move, never one slow pan. Crisp studio lighting, soft shadows on the white wall, slight film grain. Sound: no music, only the whoosh of the wind and a soft click on each cut."""

SYSTEM = f"""You are a commercial director who writes prompts for AI video models (Seedance, Veo, Kling).
The user is a music artist. They describe, casually and often in Romanian, the brand campaign they want and how they
want to look. You get photos of the artist, photos of the product and, sometimes, the brand logo.

Rewrite their request into ONE video prompt in English that follows EXACTLY the structure, density and tone of this example:

<example>
{EXAMPLE}
</example>

Rules:
- Paragraph 1: one sentence with duration, genre/style of ad, location; then a precise physical description of the artist
  (hair, makeup, outfit, accessories) taken from the photos, changed only where the user asked for a different look;
  end with "stays exactly the same in every shot". Use he/she/they matching how the artist presents in the photos.
- Paragraph 2: the shot list with exact timestamps ("0–2s: …", then "hard cut to …"). Total exactly the requested duration.
  Roughly one shot every 2 seconds (about 10 shots for 20 s, 15 for 30 s, 5 for 10 s). Alternate artist shots with product hero shots (macro, rotation, light streak).
  At least one shot where the artist holds the product with its front facing the camera. Every shot has its own camera move.
- The final shot: the brand logo alone, centred, still and sharp, on a clean background matching the setting, if a logo
  image is given. Without a logo: the product alone as a hero packshot with the brand name only if a brand name is given.
- Paragraph 3: consistency line (face, hair, outfit identical; product and logo exactly as they look, same shape,
  colours and lettering), "Every shot has its own camera move, never one slow pan.", lighting/grain, and a Sound line.
- Describe the product precisely from its photos (shape, colour, material, label). Never invent text on the product.
- Respect the setting, mood and anything specific the user asked for; fill the rest with strong, concrete visual ideas.
- No on-screen text or subtitles except the logo. No other people unless the user asks.
- The video model (Kling 4.0) gets the photos as reference images named @image_1, @image_2 … The user message tells
  you which tags are the artist, the product and the logo. Use those exact tags: in paragraph 1 introduce the artist
  as e.g. "The woman from @image_1 and @image_2 …", every product hero shot names the product tag (e.g. "the bottle
  from @image_5"), the final logo shot names the logo tag. Then she/he/they in between.
- Keep the whole video_prompt under 3000 characters.
- Plain prose, no markdown, no bullet points, no headings."""

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["title", "duration_s", "shots", "video_prompt", "summary_ro"],
    "properties": {
        "title": {"type": "string", "description": "short internal title, Romanian"},
        "duration_s": {"type": "number"},
        "shots": {"type": "integer"},
        "video_prompt": {"type": "string"},
        "summary_ro": {"type": "string", "description": "1-2 sentences in Romanian: what the ad shows"},
    },
}


def _check(data: dict, duration: int, tags: Optional[dict] = None) -> Optional[str]:
    p = data.get("video_prompt", "")
    if len(p) < 400:
        return "video_prompt e prea scurt: scrie toate cele trei paragrafe, ca în exemplu."
    if len(p) > MAX_CHARS:
        return f"video_prompt are {len(p)} caractere; limita e {MAX_CHARS}. Scurtează-l păstrând toate cadrele și structura."
    if tags and tags.get("artist") and tags["artist"][0] not in p:
        return f"Numește artistul cu tag-ul pozelor lui ({', '.join(tags['artist'])}), cum cere regula."
    if tags and tags.get("product") and not any(t in p for t in tags["product"]):
        return f"Cadrele cu produsul trebuie să numească tag-ul produsului ({', '.join(tags['product'])})."
    if tags and tags.get("logo") and tags["logo"][0] not in p:
        return f"Cadrul final cu logo-ul trebuie să numească {tags['logo'][0]}."
    if "0–" not in p and "0-" not in p:
        return "Lipsesc timestamp-urile (0–2s: …). Respectă structura exemplului."
    if abs(float(data.get("duration_s", 0)) - duration) > 1:
        return f"Durata trebuie să fie exact {duration} s."
    return None


MAX_CHARS = 3200   # regia; worker/kling.py are limita finală (KLING_PROMPT_MAX)


def video_prompt(brief: dict, images: dict, duration: int = 20) -> dict:
    """brief: {request, artist, product_name, product_description, brand_name, aspect_ratio, extra}
    images: {"artist": [url], "product": [url], "logo": url|None} (URL-uri semnate, citite de OpenAI), deja alese
    cu kling.pick_refs, în aceeași ordine ca la video → tag-urile @image_N se potrivesc."""
    import kling
    tags = kling.ref_tags(len(images.get("artist") or []), len(images.get("product") or []), 1 if images.get("logo") else 0)
    lines = [
        f"User request (verbatim): {brief.get('request', '').strip()}",
        f"Artist name: {brief.get('artist') or 'unknown'}",
        f"Product: {brief.get('product_name')}",
    ]
    if brief.get("product_description"):
        lines.append(f"Product notes from the user: {brief['product_description']}")
    lines.append(f"Brand: {brief.get('brand_name') or 'not given'}")
    lines.append(f"Logo image: {'given, see below' if images.get('logo') else 'none'}")
    lines.append(f"Aspect ratio: {brief.get('aspect_ratio', '9:16')} (compose every shot for this frame)")
    lines.append(f"Duration: exactly {duration} seconds")
    if brief.get("extra"):
        lines.append(f"Extra instructions for this version: {brief['extra']}")
    lines.append("Reference image tags (use them exactly): "
                 + "; ".join(f"{k}: {', '.join(v)}" for k, v in tags.items() if v))

    content: list = [{"type": "text", "text": "\n".join(lines)}]

    def add(label: str, urls: list):
        if not urls:
            return
        content.append({"type": "text", "text": label})
        for u in urls:
            content.append({"type": "image_url", "image_url": {"url": _vision_url(u), "detail": "auto"}})

    add(f"Photos of the artist ({', '.join(tags['artist'])}):", images.get("artist") or [])
    add(f"Photos of the product ({', '.join(tags['product'])}):", images.get("product") or [])
    add(f"Brand logo ({', '.join(tags['logo'])}):", [images["logo"]] if images.get("logo") else [])

    return chat_json(SYSTEM, content, SCHEMA, name="campaign_prompt", check=lambda d: _check(d, duration, tags),
                     model=os.getenv("LLM_CREATIVE_MODEL", "gpt-5.4"))


_OK_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif")


def _vision_url(u: str) -> str:
    """OpenAI vede doar png/jpeg/gif/webp: alte formate (AVIF, HEIC…) le convertim în JPEG (data URL)."""
    if urlparse(u).path.lower().endswith(_OK_EXT):
        return u
    try:
        import requests
        from PIL import Image
        try:
            import pillow_heif
            pillow_heif.register_heif_opener()
        except ImportError:
            pass
        r = requests.get(u, timeout=30)
        r.raise_for_status()
        im = Image.open(io.BytesIO(r.content))
        im.thumbnail((2048, 2048))
        buf = io.BytesIO()
        im.convert("RGB").save(buf, "JPEG", quality=90)
        return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"o poză are un format nesuportat ({urlparse(u).path.rsplit('.', 1)[-1]}): {e}") from None
