"use client";

import { useState } from "react";
import type { ClipStyle } from "@/lib/style";
import { setPickedStyle, usePickedStyle } from "@/lib/style-store";

const ACCENTS = ["#FFD60A", "#C6F24E", "#FF3B7F", "#3BC9FF", "#FFFFFF"];

/**
 * "Aspect text" for the next renders of this track (all Randează buttons on the page).
 * Untouched: every concept keeps the look of its last render (template default the first time).
 */
export function StylePicker({ trackId }: { trackId: string }) {
  const picked = usePickedStyle(trackId);
  const [open, setOpen] = useState(false);
  const s: ClipStyle = picked ?? {};
  const set = (patch: Partial<ClipStyle>) => {
    const next: ClipStyle = { ...s, ...patch };
    for (const k of Object.keys(next) as (keyof ClipStyle)[]) if (next[k] === undefined) delete next[k];
    setPickedStyle(trackId, next);
  };
  const seg = (on: boolean) => ({ className: `btn btn-sm${on ? " btn-primary" : ""}`, "aria-pressed": on });

  return (
    <details className="card" style={{ padding: "12px 16px" }} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
        Aspect text la randare{" "}
        <span className="c-muted" style={{ fontWeight: 400, fontSize: 13 }}>
          {picked === undefined ? "· ca la ultima randare" : Object.keys(s).length ? "· personalizat" : "· implicit"}
        </span>
      </summary>
      <div className="stack-sm" style={{ gap: 12, marginTop: 12, fontSize: 13 }}>
        <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
          <span className="c-muted" style={{ width: 90 }}>Versuri</span>
          <button type="button" {...seg(s.lyrics === undefined)} onClick={() => set({ lyrics: undefined })}>Implicit</button>
          <button type="button" {...seg(s.lyrics === "word")} onClick={() => set({ lyrics: "word" })}>Pe cuvânt</button>
          <button type="button" {...seg(s.lyrics === "phrase")} onClick={() => set({ lyrics: "phrase" })}>Pe frază</button>
          <button type="button" {...seg(s.lyrics === "none")} onClick={() => set({ lyrics: "none" })}>Fără versuri</button>
        </div>
        <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
          <span className="c-muted" style={{ width: 90 }}>Mărime</span>
          <button type="button" {...seg(!s.text_scale)} onClick={() => set({ text_scale: undefined })}>Normal</button>
          <button type="button" {...seg(s.text_scale === 1.3)} onClick={() => set({ text_scale: 1.3 })}>Text mare</button>
          <button type="button" {...seg(s.text_scale === 0.8)} onClick={() => set({ text_scale: 0.8 })}>Text mic</button>
        </div>
        <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
          <span className="c-muted" style={{ width: 90 }}>Culoare</span>
          <button type="button" {...seg(!s.accent)} onClick={() => set({ accent: undefined })}>Implicit</button>
          {ACCENTS.map((c) => (
            <button key={c} type="button" aria-label={`Accent ${c}`} aria-pressed={s.accent === c} onClick={() => set({ accent: c })}
              style={{ width: 28, height: 28, borderRadius: 999, background: c, border: s.accent === c ? "3px solid var(--fg)" : "1px solid var(--line)", cursor: "pointer" }} />
          ))}
        </div>
        <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
          <span className="c-muted" style={{ width: 90 }}>Font</span>
          <button type="button" {...seg(!s.font)} onClick={() => set({ font: undefined })}>Implicit</button>
          <button type="button" {...seg(s.font === "poppins")} onClick={() => set({ font: "poppins" })}>Poppins</button>
          <button type="button" {...seg(s.font === "anton")} onClick={() => set({ font: "anton" })}>ANTON</button>
        </div>
        <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
          <span className="c-muted" style={{ width: 90 }}>Poziție</span>
          <button type="button" {...seg(!s.position)} onClick={() => set({ position: undefined })}>Implicit</button>
          <button type="button" {...seg(s.position === "top")} onClick={() => set({ position: "top" })}>Sus</button>
          <button type="button" {...seg(s.position === "middle")} onClick={() => set({ position: "middle" })}>Mijloc</button>
          <button type="button" {...seg(s.position === "bottom")} onClick={() => set({ position: "bottom" })}>Jos</button>
        </div>
        <div className="wrap" style={{ gap: 14, alignItems: "center" }}>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.progress_bar !== false} onChange={(e) => set({ progress_bar: e.target.checked ? undefined : false })} />Bară de progres</label>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.beat_zoom !== false} onChange={(e) => set({ beat_zoom: e.target.checked ? undefined : false })} />Zoom pe beat</label>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.header !== false} onChange={(e) => set({ header: e.target.checked ? undefined : false })} />Titlu / casetă concept</label>
          <button type="button" className="btn btn-sm" onClick={() => setPickedStyle(trackId, {})}>Resetează la implicit</button>
        </div>
        <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
          Se aplică la următoarele randări de pe pagina asta. Neatins = fiecare concept păstrează aspectul ultimei randări.
          POV are implicit <b>fără versuri</b> (doar caseta POV); alege „Pe cuvânt” ca să apară.
        </div>
      </div>
    </details>
  );
}
