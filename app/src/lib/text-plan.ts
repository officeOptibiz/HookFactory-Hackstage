/**
 * On-screen text of one clip, edited on a timeline before rendering ("Textul pe ecran").
 * Sent to the worker inside `style` (render.Look): `header_text` replaces the concept's title / POV box,
 * `text_cues` replace the automatic lyrics. Times are relative to the start of the clip (hook start).
 * `text_span` remembers the cut the cues were made for: a later render on another cut drops them.
 */
export type CuePosition = "top" | "middle" | "bottom";
export type CueWord = { w: string; start_s: number; end_s: number };
export type TextCue = { start_s: number; end_s: number; text: string; position: CuePosition; words?: CueWord[] };
export type TextPlan = { header_text: string; text_cues: TextCue[] };

export const MAX_CUES = 40;
const MAX_CUE_CHARS = 140;
const MAX_HEADER_CHARS = 160;
const POSITIONS: CuePosition[] = ["top", "middle", "bottom"];

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Same as the worker's strip_unsupported(): emoji / symbols the fonts lack would render as boxes. */
export function stripUnsupported(text: string): string {
  return [...text].filter((ch) => {
    const c = ch.codePointAt(0)!;
    return !(c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf) || c === 0xfe0f || c === 0x200d || (c >= 0x2b00 && c <= 0x2bff));
  }).join("").replace(/\s+/g, " ").trim();
}

/** Same grouping as the worker's render.phrases(): new line at a capital or a pause, short tails merged. */
export function phrases(words: CueWord[], start: number, end: number): CueWord[][] {
  const GAP = 0.35, MAX = 7;
  const ws = words.filter((w) => start - 0.05 <= w.start_s && w.start_s <= end);
  const raw: CueWord[][] = [];
  let cur: CueWord[] = [];
  for (const w of ws) {
    const cap = /^\p{Lu}/u.test(w.w.trim());
    if (cur.length && (cap || w.start_s - cur[cur.length - 1].end_s >= GAP)) { raw.push(cur); cur = []; }
    cur.push(w);
  }
  if (cur.length) raw.push(cur);
  const merged: CueWord[][] = [];
  for (const ph of raw) {
    const last = merged[merged.length - 1];
    if (last && ph.length <= 2 && ph[0].start_s - last[last.length - 1].end_s < 0.6 && last.length + ph.length <= MAX + 2) merged[merged.length - 1] = [...last, ...ph];
    else merged.push(ph);
  }
  const out: CueWord[][] = [];
  for (let ph of merged) {
    while (ph.length > MAX + 2) { const half = Math.ceil(ph.length / 2); out.push(ph.slice(0, half)); ph = ph.slice(half); }
    out.push(ph);
  }
  return out;
}

/** Suggested plan: the concept's title + one cue per sung phrase, where the template puts them. */
export function suggestPlan(template: string, header: string, words: CueWord[], start: number, end: number): TextPlan {
  const dur = end - start;
  if (template === "pov") return { header_text: header, text_cues: [] }; // POV: only the box, like the default render
  let ph = phrases(words, start, end);
  if (template === "beat_montage") ph = ph.flatMap((p) => { const k = Math.ceil(p.length / 3), size = Math.ceil(p.length / k); return Array.from({ length: k }, (_, i) => p.slice(i * size, i * size + size)).filter((x) => x.length); });
  const position: CuePosition = template === "beat_montage" ? "middle" : "bottom";
  const cues = ph.map((p, k): TextCue => {
    const a = Math.max(0, p[0].start_s - start - 0.1);
    const next = ph[k + 1]?.[0].start_s;
    const b = Math.min(p[p.length - 1].end_s - start + 0.8, next != null ? next - start - 0.05 : dur, dur);
    const rel = p.map((w) => ({ w: w.w.trim(), start_s: r2(w.start_s - start), end_s: r2(w.end_s - start) }));
    return { start_s: r2(a), end_s: r2(Math.max(a + 0.2, b)), text: rel.map((w) => w.w).join(" "), position, words: rel };
  });
  return { header_text: header, text_cues: cues };
}

/** Validated copy of a client plan; words are kept only while the text still equals them (karaoke highlight). */
export function cleanPlan(input: unknown, dur?: number): TextPlan | null {
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  const header_text = typeof p.header_text === "string" ? stripUnsupported(p.header_text).slice(0, MAX_HEADER_CHARS) : "";
  if (!Array.isArray(p.text_cues)) return null;
  const cues: TextCue[] = [];
  for (const c of p.text_cues.slice(0, MAX_CUES)) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const text = typeof o.text === "string" ? stripUnsupported(o.text).slice(0, MAX_CUE_CHARS) : "";
    let a = Number(o.start_s), b = Number(o.end_s);
    if (!text || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    a = Math.max(0, a);
    if (dur) b = Math.min(b, dur);
    if (b - a < 0.1) continue;
    const position = POSITIONS.includes(o.position as CuePosition) ? (o.position as CuePosition) : "bottom";
    let words: CueWord[] | undefined;
    if (Array.isArray(o.words)) {
      const ws = o.words.filter((w): w is CueWord => !!w && typeof (w as CueWord).w === "string" && Number.isFinite((w as CueWord).start_s) && Number.isFinite((w as CueWord).end_s))
        .map((w) => ({ w: w.w, start_s: r2(w.start_s), end_s: r2(w.end_s) }));
      if (ws.length && ws.map((w) => w.w).join(" ").split(/\s+/).join(" ") === text.split(" ").join(" ")) words = ws;
    }
    cues.push({ start_s: r2(a), end_s: r2(b), text, position, ...(words ? { words } : {}) });
  }
  cues.sort((x, y) => x.start_s - y.start_s);
  return { header_text, text_cues: cues };
}
