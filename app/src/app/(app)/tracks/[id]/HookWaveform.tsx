"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { HOOK_MAX_S, HOOK_MIN_S } from "@/lib/hooks";
import type { Hook } from "@/lib/view";

const BARS = 140;
const SNAP_S = 0.35;

const clock = (s: number) => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, "0")}`;
};

/** Placeholder bars until the real audio is decoded (or when it cannot be). */
function fakePeaks() {
  return Array.from({ length: BARS }, (_, i) => 0.25 + 0.45 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)) + 0.3 * Math.abs(Math.sin(i * 1.7)));
}

/**
 * Waveform of the track with the hooks on it. For the owner the selected hook has two handles
 * (drag start / end, snap on beats and word starts, 6–30 s), a ▶ that plays exactly that cut,
 * and Save (PATCH /api/tracks/:id/hooks): renders, revisions and trends then use the new cut.
 */
export function HookWaveform({ trackId, hooks, sel, timeline, editable, axis }: {
  trackId?: string; hooks: Hook[]; sel: number; editable: boolean; axis: string[];
  timeline?: { durationS: number; beats: number[]; wordStarts: number[] };
}) {
  const router = useRouter();
  const dur = timeline?.durationS ?? 0;
  const cur = hooks[sel];
  const canEdit = Boolean(editable && trackId && dur && cur?.segmentId && cur.startS != null && cur.endS != null);

  const [peaks, setPeaks] = useState<number[]>(fakePeaks);
  const [real, setReal] = useState(false);
  const [range, setRange] = useState<[number, number]>([cur?.startS ?? 0, cur?.endS ?? 0]);
  const [snap, setSnap] = useState(true);
  const [drag, setDrag] = useState<null | "start" | "end">(null);
  const [playing, setPlaying] = useState(false);
  const [head, setHead] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);

  // New hook selected (or saved on the server): start from its current cut.
  useEffect(() => { setRange([cur?.startS ?? 0, cur?.endS ?? 0]); setErr(null); }, [cur?.segmentId, cur?.startS, cur?.endS]);

  // Real waveform, decoded in the browser from the track's audio (owner only: the route checks).
  useEffect(() => {
    if (!editable || !trackId) return;
    let live = true;
    (async () => {
      try {
        const buf = await fetch(`/api/tracks/${trackId}/audio`).then((r) => { if (!r.ok) throw new Error(); return r.arrayBuffer(); });
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const audioBuf = await ctx.decodeAudioData(buf);
        void ctx.close();
        const data = audioBuf.getChannelData(0);
        const step = Math.floor(data.length / BARS);
        const out: number[] = [];
        for (let i = 0; i < BARS; i++) {
          let sum = 0;
          for (let j = i * step; j < (i + 1) * step; j += 16) sum += data[j] * data[j];
          out.push(Math.sqrt(sum / (step / 16)));
        }
        const max = Math.max(...out, 1e-6);
        if (live) { setPeaks(out.map((v) => 0.12 + 0.88 * (v / max))); setReal(true); }
      } catch {
        /* keep the placeholder bars */
      }
    })();
    return () => { live = false; };
  }, [editable, trackId]);

  const candidates = useMemo(() => [...(timeline?.beats ?? []), ...(timeline?.wordStarts ?? [])].sort((a, b) => a - b), [timeline]);
  const snapTo = (t: number) => {
    if (!snap || !candidates.length) return t;
    let best = t;
    let bestD = SNAP_S;
    for (const c of candidates) {
      const d = Math.abs(c - t);
      if (d < bestD) { best = c; bestD = d; }
    }
    return best;
  };

  function timeAt(clientX: number) {
    const r = box.current?.getBoundingClientRect();
    if (!r || !dur) return 0;
    return Math.max(0, Math.min(dur, ((clientX - r.left) / r.width) * dur));
  }

  function move(which: "start" | "end", clientX: number) {
    const t = snapTo(timeAt(clientX));
    setRange(([s, e]) => {
      if (which === "start") {
        const ns = Math.max(0, Math.min(t, e - HOOK_MIN_S));
        return [Math.max(ns, e - HOOK_MAX_S), e];
      }
      const ne = Math.min(dur, Math.max(t, s + HOOK_MIN_S));
      return [s, Math.min(ne, s + HOOK_MAX_S)];
    });
  }

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => move(drag, e.clientX);
    const onUp = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, snap, candidates, dur]);

  function play() {
    const a = audio.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); setHead(null); return; }
    a.currentTime = range[0];
    void a.play().then(() => setPlaying(true)).catch(() => setErr("Nu pot reda audio-ul"));
  }
  function onTime() {
    const a = audio.current;
    if (!a) return;
    setHead(a.currentTime);
    if (a.currentTime >= range[1]) { a.pause(); setPlaying(false); setHead(null); }
  }

  async function save(reset = false) {
    if (!trackId || !cur?.segmentId || saving) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}/hooks`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reset ? { segment_id: cur.segmentId, reset: true } : { segment_id: cur.segmentId, start_s: range[0], end_s: range[1] }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error || res.statusText);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Nu s-a putut salva");
    } finally {
      setSaving(false);
    }
  }

  const pct = (t: number) => (dur ? `${(t / dur) * 100}%` : "0%");
  const changed = canEdit && (Math.abs(range[0] - (cur.startS ?? 0)) > 0.01 || Math.abs(range[1] - (cur.endS ?? 0)) > 0.01);
  const len = range[1] - range[0];
  const inSel = (i: number) => {
    if (!canEdit) return i >= (cur?.bars[0] ?? -1) && i < (cur?.bars[1] ?? -1);
    const t = ((i + 0.5) / BARS) * dur;
    return t >= range[0] && t <= range[1];
  };

  return (
    <div className="stack-sm" style={{ gap: 10 }}>
      <div ref={box} style={{ position: "relative", userSelect: "none", touchAction: "none" }}>
        <div className="waveform" role="img" aria-label={`Forma de undă${real ? "" : " (aproximativă)"}, ${cur?.label ?? ""} evidențiat`}>
          {peaks.map((v, i) => {
            const other = hooks.findIndex((h) => i >= h.bars[0] && i < h.bars[1]);
            const c = inSel(i) ? "var(--accent)" : other !== -1 && other !== sel ? "var(--violet)" : "#2C2C36";
            return <div key={i} style={{ height: `${Math.min(100, Math.round(v * 96))}%`, background: c }} />;
          })}
        </div>
        {canEdit ? (
          <>
            <div aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: pct(range[0]), width: `calc(${pct(range[1])} - ${pct(range[0])})`, border: "1px solid var(--accent)", borderRadius: 6, background: "rgba(198,242,78,0.06)", pointerEvents: "none" }} />
            {(["start", "end"] as const).map((w) => (
              <div key={w} role="slider" tabIndex={0}
                aria-label={w === "start" ? "Începutul hook-ului" : "Sfârșitul hook-ului"}
                aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(range[w === "start" ? 0 : 1])}
                aria-valuetext={clock(range[w === "start" ? 0 : 1])}
                onPointerDown={(e) => { e.preventDefault(); setDrag(w); }}
                onKeyDown={(e) => {
                  const d = e.key === "ArrowLeft" ? -0.1 : e.key === "ArrowRight" ? 0.1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  setRange(([s, en]) => (w === "start"
                    ? [Math.max(0, Math.max(en - HOOK_MAX_S, Math.min(s + d, en - HOOK_MIN_S))), en]
                    : [s, Math.min(dur, Math.min(s + HOOK_MAX_S, Math.max(en + d, s + HOOK_MIN_S)))]));
                }}
                style={{ position: "absolute", top: -6, bottom: -6, left: pct(range[w === "start" ? 0 : 1]), width: 14, marginLeft: -7, cursor: "ew-resize", display: "grid", placeItems: "center" }}>
                <span style={{ width: 6, height: "70%", borderRadius: 3, background: "var(--accent)", boxShadow: drag === w ? "0 0 0 4px rgba(198,242,78,0.25)" : "none" }} />
              </div>
            ))}
            {head != null ? <div aria-hidden="true" style={{ position: "absolute", top: -4, bottom: -4, left: pct(head), width: 2, background: "#fff", pointerEvents: "none" }} /> : null}
          </>
        ) : null}
      </div>
      <div className="row-between mono" style={{ fontSize: 11, color: "var(--muted-2)" }}>
        {axis.map((a) => <span key={a}>{a}</span>)}
      </div>

      {canEdit ? (
        <div className="wrap" style={{ gap: 10, alignItems: "center" }}>
          <audio ref={audio} src={`/api/tracks/${trackId}/audio`} preload="none" onTimeUpdate={onTime} onEnded={() => { setPlaying(false); setHead(null); }} />
          <button type="button" className="btn btn-sm" onClick={play} aria-label={playing ? "Oprește" : "Ascultă bucata selectată"}>
            {playing ? "■ Oprește" : "▶ Ascultă"}
          </button>
          <span className="mono" style={{ fontSize: 13 }}>{clock(range[0])} – {clock(range[1])} · {len.toFixed(1)} s</span>
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
            lipire pe beat / început de vers
          </label>
          <span style={{ flex: 1 }} />
          {changed ? (
            <>
              <button type="button" className="btn btn-sm" onClick={() => setRange([cur.startS ?? 0, cur.endS ?? 0])} disabled={saving}>Anulează</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => save(false)} disabled={saving} aria-busy={saving}>
                {saving ? <><span className="spin" aria-hidden="true" />Salvez…</> : "Salvează hook-ul"}
              </button>
            </>
          ) : cur.edited ? (
            <button type="button" className="btn btn-sm" onClick={() => save(true)} disabled={saving} title={`Analiza: ${clock(cur.origStartS ?? 0)} – ${clock(cur.origEndS ?? 0)}`}>
              Revino la tăietura din analiză
            </button>
          ) : null}
        </div>
      ) : null}
      {canEdit ? (
        <div className="c-muted" style={{ fontSize: 12 }}>
          Trage de mânerele verzi ca să muți începutul / sfârșitul ({HOOK_MIN_S}–{HOOK_MAX_S} s); ← → pe mâner = pași de 0,1 s.
          {changed ? " Nesalvat: randarea folosește tăietura salvată." : cur.edited ? " Tăietură ajustată manual; randările o folosesc." : ""}
        </div>
      ) : null}
      {err ? <div role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</div> : null}
    </div>
  );
}
