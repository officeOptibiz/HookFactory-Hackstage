"use client";

import { useMemo, useState } from "react";
import type { Concept, Hook } from "@/lib/view";
import { RenderLauncher } from "./RenderLauncher";

const BARS = 140;

export function HookExplorer({ hooks, concepts, signals, axis, trackId, canRender, conceptState = {} }: { hooks: Hook[]; concepts: Concept[]; signals: { v: string; k: string }[]; axis: string[]; trackId?: string; canRender?: boolean; conceptState?: Record<string, "none" | "rendering" | "done"> }) {
  const [sel, setSel] = useState(0);

  const bars = useMemo(() => {
    const out: { h: string; c: string }[] = [];
    for (let i = 0; i < BARS; i++) {
      const v = 0.25 + 0.45 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)) + 0.3 * Math.abs(Math.sin(i * 1.7));
      const k = hooks.findIndex((h) => i >= h.bars[0] && i < h.bars[1]);
      const c = k === -1 ? "#2C2C36" : k === sel ? "var(--accent)" : "var(--violet)";
      out.push({ h: `${Math.min(100, Math.round(v * 92 * (k === -1 ? 1 : 1.15)))}%`, c });
    }
    return out;
  }, [hooks, sel]);

  const cur = hooks[sel];
  const shown = cur?.segmentId ? concepts.filter((c) => !c.segmentId || c.segmentId === cur.segmentId) : concepts;

  return (
    <>
      <section className="card stack" style={{ padding: 24, gap: 20 }}>
        <div className="row-between">
          <div>
            <h2 className="h2">Hook-uri găsite din semnal</h2>
            <div className="sub" style={{ marginTop: 4 }}>Demucs izolează vocea · Whisper dă versurile pe cuvânt · librosa propune · LLM-ul ordonează</div>
          </div>
          <div className="row" style={{ gap: 14, fontSize: 12, color: "var(--fg-4)" }}>
            <span className="row" style={{ gap: 6 }}><span className="dot" style={{ borderRadius: 2, background: "var(--accent)" }} />hook selectat</span>
            <span className="row" style={{ gap: 6 }}><span className="dot" style={{ borderRadius: 2, background: "var(--violet)" }} />candidați</span>
          </div>
        </div>

        <div>
          <div className="waveform" role="img" aria-label={`Forma de undă, ${cur.label} evidențiat`}>
            {bars.map((b, i) => <div key={i} style={{ height: b.h, background: b.c }} />)}
          </div>
          <div className="row-between mono" style={{ fontSize: 11, color: "var(--muted-2)", marginTop: 6 }}>
            {axis.map((a) => <span key={a}>{a}</span>)}
          </div>
        </div>

        <div className="grid-3" style={{ gap: 12 }}>
          {hooks.map((h, k) => (
            <button key={h.label} type="button" className="hook-card" aria-pressed={k === sel} onClick={() => setSel(k)}>
              <span className="row-between" style={{ width: "100%", flexWrap: "nowrap" }}>
                <span className="display" style={{ fontWeight: 600, fontSize: 15 }}>{h.label}</span>
                <span className="mono" style={{ fontSize: 13, color: k === sel ? "var(--accent)" : "var(--violet-2)" }}>{h.score}</span>
              </span>
              <span className="mono c-fg4" style={{ fontSize: 12 }}>{h.range}</span>
              <span style={{ fontSize: 13, color: "var(--fg-3)", lineHeight: 1.45 }}>„{h.lyric}”</span>
            </button>
          ))}
        </div>

        <div className="wrap" style={{ gap: 20, paddingTop: 4 }}>
          <div className="stack-sm" style={{ flex: "1 1 320px", gap: 10 }}>
            <div className="label">De ce acest hook</div>
            <div className="body-text">{cur.why}</div>
          </div>
          <div className="stack-sm" style={{ flex: "1 1 320px", gap: 10 }}>
            <div className="label">Semnale</div>
            <div className="grid-3 keep">
              {signals.map((s) => (
                <div key={s.k} className="tile">
                  <div className="mono c-accent" style={{ fontSize: 18 }}>{s.v}</div>
                  <div style={{ fontSize: 12, color: "var(--fg-4)", marginTop: 4 }}>{s.k}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="stack">
        <div className="row-between" style={{ alignItems: "baseline" }}>
          <h2 className="h2">Concepte pentru {cur.label}</h2>
          <span className="sub">JSON validat · 3 template-uri ffmpeg</span>
        </div>
        <div className="grid-auto">
          {shown.length === 0 ? <div className="c-muted" style={{ fontSize: 13 }}>Niciun concept pentru acest hook încă.</div> : null}
          {shown.map((c, i) => (
            <article key={`${c.kind}-${i}`} className="concept">
              <div className="concept-thumb">
                <div className="mono c-muted" style={{ position: "absolute", top: 8, left: 8, fontSize: 10 }}>9:16</div>
                <div className="display" style={{ fontWeight: 700, fontSize: 11, lineHeight: 1.2, color: c.tint }}>{c.overlay}</div>
              </div>
              <div className="stack-sm" style={{ flex: "1 1 auto", minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", color: c.tint }}>{c.kind}</div>
                <div className="display" style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.25 }}>{c.title}</div>
                <div style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.45 }}>{c.desc}</div>
                <div className="c-muted" style={{ fontSize: 12 }}>{c.tags}</div>
                {canRender && trackId && c.id ? (
                  <div className="row" style={{ marginTop: "auto", justifyContent: "flex-end" }}>
                    <RenderLauncher preset={{ kind: "concepts", conceptIds: [c.id] }} label={conceptState[c.id] === "done" ? "Randează din nou…" : "Randează…"} state={conceptState[c.id] ?? "none"} />
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
