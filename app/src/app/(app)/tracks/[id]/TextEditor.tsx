"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_CUES, stripUnsupported, type CuePosition, type TextCue, type TextPlan } from "@/lib/text-plan";

type Loaded = { template: string; start_s: number; end_s: number; duration_s: number; suggested: TextPlan; saved: TextPlan | null; image: string | null };

const LANES: { v: CuePosition; label: string; y: number }[] = [
  { v: "top", label: "Sus", y: 640 / 1920 },
  { v: "middle", label: "Mijloc", y: 1000 / 1920 },
  { v: "bottom", label: "Jos", y: 1300 / 1920 },
];
const MIN_CUE = 0.3;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sec = (n: number) => `${n.toFixed(1).replace(".", ",")} s`;

/**
 * "Textul pe ecran" for one concept: the title / POV box and the lines on a timeline (Sus / Mijloc / Jos),
 * suggested from the concept + the sung phrases, all editable: text, move / stretch on the timeline,
 * position, delete, add. A 9:16 preview shows what is on screen at the playhead; ▶ plays exactly the cut.
 * Untouched lyric lines keep the word-by-word highlight at render; edited ones appear whole.
 */
export function TextEditor({ trackId, conceptId, onChange }: { trackId: string; conceptId: string; onChange: (p: TextPlan | null) => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [header, setHeader] = useState("");
  const [cues, setCues] = useState<TextCue[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const raf = useRef<number>(0);

  useEffect(() => {
    let live = true;
    setData(null); setErr(null);
    fetch(`/api/tracks/${trackId}/text-plan?concept=${encodeURIComponent(conceptId)}`)
      .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || r.statusText); return j as Loaded; })
      .then((d) => {
        if (!live) return;
        const p = d.saved ?? d.suggested;
        setData(d); setHeader(p.header_text); setCues(p.text_cues); setSel(null); setT(0);
      })
      .catch((e) => live && setErr(e instanceof Error ? e.message : "Nu am putut încărca textul"));
    return () => { live = false; };
  }, [trackId, conceptId]);

  useEffect(() => { if (data) onChange({ header_text: header, text_cues: cues }); }, [data, header, cues, onChange]);
  useEffect(() => () => { cancelAnimationFrame(raf.current); audio.current?.pause(); }, []);

  const dur = data?.duration_s ?? 0;

  const patch = (i: number, p: Partial<TextCue>) => setCues((cs) => cs.map((c, k) => {
    if (k !== i) return c;
    const next = { ...c, ...p };
    // edited text: the word timings no longer match, the line appears whole at render
    if (p.text !== undefined && p.text !== c.text) delete next.words;
    if (p.start_s !== undefined || p.end_s !== undefined) {
      const shift = (p.start_s ?? c.start_s) - c.start_s;
      const moved = p.start_s !== undefined && p.end_s !== undefined && Math.abs((p.end_s - p.start_s) - (c.end_s - c.start_s)) < 0.001;
      // moved as a whole: the highlight moves with it (stretched: the sung timings stay)
      if (next.words && moved) next.words = next.words.map((w) => ({ ...w, start_s: r2(w.start_s + shift), end_s: r2(w.end_s + shift) }));
    }
    return next;
  }));
  const remove = (i: number) => { setCues((cs) => cs.filter((_, k) => k !== i)); setSel(null); };
  const add = () => {
    if (cues.length >= MAX_CUES) return;
    const a = r2(Math.min(t, Math.max(0, dur - 1)));
    const c: TextCue = { start_s: a, end_s: r2(Math.min(dur, a + 2)), text: "Text nou", position: "top" };
    setCues([...cues, c]);
    setSel(cues.length);
  };
  const reset = () => { if (data) { setHeader(data.suggested.header_text); setCues(data.suggested.text_cues); setSel(null); } };

  // ▶ exactly the cut, from the playhead; the playhead follows the audio
  const tick = useCallback(() => {
    const a = audio.current;
    if (!a || !data) return;
    const rel = a.currentTime - data.start_s;
    if (rel >= dur || a.paused) { a.pause(); setPlaying(false); setT(Math.min(dur, Math.max(0, rel))); return; }
    setT(Math.max(0, rel));
    raf.current = requestAnimationFrame(tick);
  }, [data, dur]);
  const toggle = async () => {
    const a = audio.current;
    if (!a || !data) return;
    if (playing) { a.pause(); setPlaying(false); cancelAnimationFrame(raf.current); return; }
    a.currentTime = data.start_s + (t >= dur - 0.1 ? 0 : t);
    try { await a.play(); setPlaying(true); raf.current = requestAnimationFrame(tick); } catch { setErr("Nu am putut reda piesa"); }
  };
  const seek = (v: number) => {
    const x = Math.min(dur, Math.max(0, v));
    setT(x);
    if (audio.current && data && playing) audio.current.currentTime = data.start_s + x;
  };

  // drag on the timeline: body = move, edges = stretch; vertical = change lane
  const drag = (e: React.PointerEvent, i: number, mode: "move" | "start" | "end") => {
    e.stopPropagation(); e.preventDefault();
    setSel(i);
    const box = lanes.current?.getBoundingClientRect();
    if (!box || !dur) return;
    const c0 = cues[i], x0 = e.clientX;
    const move = (ev: PointerEvent) => {
      const d = ((ev.clientX - x0) / box.width) * dur;
      if (mode === "move") {
        const len = c0.end_s - c0.start_s;
        const a = r2(Math.min(dur - len, Math.max(0, c0.start_s + d)));
        const lane = LANES[Math.min(2, Math.max(0, Math.floor(((ev.clientY - box.top) / box.height) * 3)))].v;
        patch(i, { start_s: a, end_s: r2(a + len), position: lane });
      } else if (mode === "start") patch(i, { start_s: r2(Math.min(c0.end_s - MIN_CUE, Math.max(0, c0.start_s + d))) });
      else patch(i, { end_s: r2(Math.max(c0.start_s + MIN_CUE, Math.min(dur, c0.end_s + d))) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (err && !data) return <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div>;
  if (!data) return <div className="c-muted" style={{ fontSize: 13 }}><span className="spin" aria-hidden="true" /> Încarc textul propus…</div>;

  const on = cues.map((c, i) => ({ c, i })).filter(({ c }) => c.start_s <= t && t < c.end_s);
  const tpl = data.template;
  const showHeader = header && (tpl !== "beat_montage" || on.length === 0);
  const cur = sel != null ? cues[sel] : null;

  return (
    <div className="stack-sm" style={{ gap: 12 }}>
      <audio ref={audio} src={`/api/tracks/${trackId}/audio`} preload="none" />
      <div className="wrap" style={{ gap: 16, alignItems: "flex-start" }}>
        {/* 9:16 preview at the playhead */}
        <div aria-label="Previzualizare 9:16" style={{
          position: "relative", width: 168, aspectRatio: "9 / 16", borderRadius: 14, overflow: "hidden", flexShrink: 0,
          background: data.image ? `center / cover no-repeat url("${data.image}")` : "linear-gradient(160deg, #2B2350, #1A2230 60%, #0A0A0C)",
          border: "1px solid var(--line)", fontFamily: "Poppins, Inter, sans-serif", fontWeight: 800, color: "#fff",
        }}>
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(0,0,0,.45), transparent 30%, transparent 55%, rgba(0,0,0,.55))" }} />
          {showHeader ? (
            tpl === "pov" ? (
              <div style={{ position: "absolute", top: "15%", left: "10%", right: "18%", background: "#fff", color: "#000", borderRadius: 8, padding: "6px 8px", fontSize: 10, textAlign: "center", lineHeight: 1.2 }}>{stripUnsupported(header)}</div>
            ) : tpl === "beat_montage" ? (
              <div style={{ position: "absolute", top: "40%", left: "6%", right: "14%", fontSize: 18, textAlign: "center", textTransform: "uppercase", lineHeight: 1.05, textShadow: "0 0 3px #000, 0 0 3px #000" }}>{stripUnsupported(header)}</div>
            ) : (
              <div style={{ position: "absolute", top: "12%", left: "6%", right: "14%", fontSize: 9, textAlign: "center", textShadow: "0 0 3px #000, 0 0 3px #000" }}>{stripUnsupported(header)}</div>
            )
          ) : null}
          {on.map(({ c, i }) => {
            const y = LANES.find((l) => l.v === c.position)!.y;
            const big = tpl === "beat_montage";
            return (
              <div key={i} style={{
                position: "absolute", left: "6%", right: "14%", top: `${y * 100}%`, transform: "translateY(-50%)",
                fontSize: big ? 17 : 12, textAlign: "center", lineHeight: 1.15, textTransform: big ? "uppercase" : undefined,
                textShadow: "0 0 3px #000, 0 0 3px #000", outline: sel === i ? "1px dashed var(--accent)" : undefined,
              }}>
                {c.words ? c.words.map((w, k) => {
                  const now = w.start_s <= t && (c.words![k + 1]?.start_s ?? c.end_s) > t;
                  return <span key={k} style={now ? { background: "#FFD60A", color: "#000", borderRadius: 3, padding: "0 2px", textShadow: "none" } : { opacity: w.start_s <= t ? 1 : 0.6 }}>{w.w}{" "}</span>;
                }) : stripUnsupported(c.text)}
              </div>
            );
          })}
        </div>

        {/* title + selected line */}
        <div className="stack-sm" style={{ flex: "1 1 260px", gap: 10, fontSize: 13 }}>
          <label className="stack-sm" style={{ gap: 4 }}>
            <span className="c-muted">{tpl === "pov" ? "Caseta POV" : tpl === "beat_montage" ? "Titlu mare (cât nu se cântă)" : "Titlu sus"}</span>
            <input className="input" value={header} maxLength={160} placeholder="(fără titlu)" onChange={(e) => setHeader(e.target.value)} />
          </label>
          {cur && sel != null ? (
            <div className="card-sm stack-sm" style={{ gap: 8, padding: 12, border: "1px solid var(--accent)", background: "var(--card)" }}>
              <label className="stack-sm" style={{ gap: 4 }}>
                <span className="c-muted">Text replică{cur.words ? " · vers original (evidențiat pe cuvânt)" : ""}</span>
                <textarea className="textarea" rows={2} value={cur.text} maxLength={140} onChange={(e) => patch(sel, { text: e.target.value })} style={{ minHeight: 52 }} />
              </label>
              <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
                <span className="c-muted">De la</span>
                <input className="input" type="number" step={0.1} min={0} max={dur} value={cur.start_s} style={{ width: 84, height: 34 }}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(sel, { start_s: r2(Math.min(cur.end_s - MIN_CUE, Math.max(0, v))) }); }} />
                <span className="c-muted">până la</span>
                <input className="input" type="number" step={0.1} min={0} max={dur} value={cur.end_s} style={{ width: 84, height: 34 }}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(sel, { end_s: r2(Math.max(cur.start_s + MIN_CUE, Math.min(dur, v))) }); }} />
              </div>
              <div className="wrap" style={{ gap: 6 }}>
                {LANES.map((l) => (
                  <button key={l.v} type="button" className={`btn btn-sm${cur.position === l.v ? " btn-primary" : ""}`} aria-pressed={cur.position === l.v} onClick={() => patch(sel, { position: l.v })}>{l.label}</button>
                ))}
                <button type="button" className="btn btn-sm" style={{ marginLeft: "auto", color: "var(--red)" }} onClick={() => remove(sel)}>Șterge</button>
              </div>
            </div>
          ) : (
            <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
              Click pe o replică din cronologie ca s-o editezi. Trage de ea ca s-o muți (și între Sus / Mijloc / Jos), de margini ca s-o lungești.
              Versurile neatinse rămân evidențiate pe cuvânt; cele editate apar întregi.
            </div>
          )}
        </div>
      </div>

      {/* timeline */}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={toggle} aria-pressed={playing}>{playing ? "⏸ Pauză" : "▶ Ascultă"}</button>
        <span className="mono c-muted" style={{ fontSize: 12 }}>{sec(t)} / {sec(dur)}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-sm" onClick={add} disabled={cues.length >= MAX_CUES}>+ Text</button>
        <button type="button" className="btn btn-sm" onClick={reset}>Reia sugestia</button>
      </div>
      <div className="row" style={{ gap: 6, alignItems: "stretch", userSelect: "none" }}>
        <div className="stack-sm c-muted" style={{ gap: 0, width: 46, fontSize: 11 }}>
          {LANES.map((l) => <div key={l.v} style={{ height: 30, display: "flex", alignItems: "center" }}>{l.label}</div>)}
        </div>
        <div ref={lanes} role="slider" aria-label="Cronologie text" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={r2(t)} tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowLeft") seek(t - 0.5); if (e.key === "ArrowRight") seek(t + 0.5); }}
          onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - b.left) / b.width) * dur); setSel(null); }}
          style={{ position: "relative", flex: 1, height: 90, borderRadius: 8, background: "repeating-linear-gradient(180deg, var(--card) 0 29px, var(--line) 29px 30px)", border: "1px solid var(--line)", cursor: "text", touchAction: "none" }}>
          {Array.from({ length: Math.floor(dur) + 1 }, (_, s) => (
            <div key={s} style={{ position: "absolute", left: `${(s / dur) * 100}%`, top: 0, bottom: 0, width: 1, background: s % 5 === 0 ? "var(--line)" : "transparent" }} />
          ))}
          {cues.map((c, i) => {
            const lane = LANES.findIndex((l) => l.v === c.position);
            const on = sel === i;
            return (
              <div key={i} title={c.text} onPointerDown={(e) => drag(e, i, "move")}
                style={{
                  position: "absolute", top: lane * 30 + 3, height: 24, left: `${(c.start_s / dur) * 100}%`, width: `${((c.end_s - c.start_s) / dur) * 100}%`,
                  background: on ? "var(--accent)" : c.words ? "rgba(200,255,46,.22)" : "rgba(155,140,255,.35)", color: on ? "#000" : "var(--fg)",
                  border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`, borderRadius: 6, fontSize: 11, lineHeight: "22px", padding: "0 8px",
                  overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", cursor: "grab",
                }}>
                <span onPointerDown={(e) => drag(e, i, "start")} style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 6, cursor: "ew-resize" }} />
                {c.text}
                <span onPointerDown={(e) => drag(e, i, "end")} style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 6, cursor: "ew-resize" }} />
              </div>
            );
          })}
          <div aria-hidden="true" style={{ position: "absolute", top: -4, bottom: -4, left: `${(t / dur) * 100}%`, width: 2, background: "var(--fg)", pointerEvents: "none" }} />
        </div>
      </div>
      <div className="c-muted" style={{ fontSize: 12 }}>
        {cues.length} {cues.length === 1 ? "replică" : "replici"} · verde = vers original, mov = text editat · ← → mută cursorul
        {err ? <span className="c-red"> · {err}</span> : null}
      </div>
    </div>
  );
}
