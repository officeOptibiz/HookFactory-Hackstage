/** Hooks adjusted by hand on the waveform (tracks.hook_edits), applied wherever a segment is used. */
export type HookEdits = Record<string, { start_s: number; end_s: number }>;
type Word = { w: string; start_s: number; end_s: number };

export const HOOK_MIN_S = 6;
export const HOOK_MAX_S = 30;

/** The segment with its hand-made edit (if any) and the words inside the final range. */
export function applyHookEdit<S extends { id: string; start_s: number; end_s: number; words?: Word[] }>(
  seg: S, edits: unknown, allWords: Word[] | undefined,
): S & { words: Word[]; edited: boolean } {
  const e = (edits && typeof edits === "object" ? (edits as HookEdits)[seg.id] : undefined) ?? null;
  if (!e) {
    const words = seg.words?.length ? seg.words : (allWords ?? []).filter((w) => w.start_s >= seg.start_s - 0.01 && w.end_s <= seg.end_s + 0.01);
    return { ...seg, words, edited: false };
  }
  const words = (allWords ?? []).filter((w) => w.start_s >= e.start_s - 0.01 && w.end_s <= e.end_s + 0.15);
  return { ...seg, start_s: e.start_s, end_s: e.end_s, words, edited: true };
}
