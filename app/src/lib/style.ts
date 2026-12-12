import { cleanPlan, type TextCue } from "./text-plan";

/**
 * Per-clip look sent to the worker's /render as `style` (table in worker/README.md).
 * Everything is optional; missing keys use the template default (POV: no lyrics, only the POV box).
 */
export type ClipStyle = {
  lyrics?: "word" | "phrase" | "none";
  header?: boolean;
  text_scale?: number;
  accent?: string;
  text_color?: string;
  font?: "poppins" | "anton";
  position?: "top" | "middle" | "bottom";
  progress_bar?: boolean;
  beat_zoom?: boolean;
  /** text edited on the timeline (lib/text-plan.ts): replaces the title / the automatic lyrics */
  header_text?: string;
  text_cues?: TextCue[];
  /** [start_s, end_s] of the cut the cues were made for */
  text_span?: [number, number];
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Keeps only known keys with valid values; null when nothing is left. */
export function cleanStyle(input: unknown): ClipStyle | null {
  if (!input || typeof input !== "object") return null;
  const s = input as Record<string, unknown>;
  const out: ClipStyle = {};
  if (s.lyrics === "word" || s.lyrics === "phrase" || s.lyrics === "none") out.lyrics = s.lyrics;
  if (typeof s.header === "boolean") out.header = s.header;
  if (typeof s.text_scale === "number" && s.text_scale >= 0.6 && s.text_scale <= 1.6) out.text_scale = Math.round(s.text_scale * 100) / 100;
  if (typeof s.accent === "string" && HEX.test(s.accent)) out.accent = s.accent.toUpperCase();
  if (typeof s.text_color === "string" && HEX.test(s.text_color)) out.text_color = s.text_color.toUpperCase();
  if (s.font === "poppins" || s.font === "anton") out.font = s.font;
  if (s.position === "top" || s.position === "middle" || s.position === "bottom") out.position = s.position;
  if (typeof s.progress_bar === "boolean") out.progress_bar = s.progress_bar;
  if (typeof s.beat_zoom === "boolean") out.beat_zoom = s.beat_zoom;
  if (Array.isArray(s.text_cues)) {
    const plan = cleanPlan({ header_text: s.header_text, text_cues: s.text_cues });
    if (plan) {
      out.text_cues = plan.text_cues;
      if (typeof s.header_text === "string") out.header_text = plan.header_text;
      const sp = s.text_span;
      if (Array.isArray(sp) && sp.length === 2 && sp.every((x) => typeof x === "number" && Number.isFinite(x))) out.text_span = [sp[0], sp[1]];
    }
  } else if (typeof s.header_text === "string") out.header_text = s.header_text.trim().slice(0, 160);
  return Object.keys(out).length ? out : null;
}

/** Short human label, e.g. "fără versuri · text mare · #FF3B7F". */
export function styleLabel(s: ClipStyle | null | undefined): string {
  if (!s) return "";
  const p: string[] = [];
  if (s.lyrics === "none") p.push("fără versuri");
  if (s.lyrics === "phrase") p.push("versuri pe frază");
  if (s.lyrics === "word") p.push("versuri pe cuvânt");
  if (s.text_scale && s.text_scale > 1.05) p.push("text mare");
  if (s.text_scale && s.text_scale < 0.95) p.push("text mic");
  if (s.font === "anton") p.push("Anton");
  if (s.position) p.push(`text ${s.position === "top" ? "sus" : s.position === "middle" ? "la mijloc" : "jos"}`);
  if (s.accent) p.push(s.accent);
  if (s.progress_bar === false) p.push("fără bară");
  if (s.beat_zoom === false) p.push("fără zoom");
  if (s.header === false) p.push("fără titlu");
  if (s.text_cues || s.header_text !== undefined) p.push("text editat");
  return p.join(" · ");
}
