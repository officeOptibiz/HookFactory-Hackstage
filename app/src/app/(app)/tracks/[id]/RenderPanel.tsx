"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClipStyle } from "@/lib/style";
import { closeRenderPanel, useRenderPanel, type ImageMode } from "@/lib/style-store";
import type { TextPlan } from "@/lib/text-plan";
import { TextEditor } from "./TextEditor";

type PanelConcept = { id: string; segmentId?: string; kind: string; title: string; overlay: string; trend?: string | null };
type PanelHook = { segmentId?: string; label: string; range: string };

const MAX_CLIPS = 9;
/** Worker caps AI generation at 20 shots / day (same limits as the render route). */
const AI_MAX: Record<Exclude<ImageMode, "video">, number> = { mix: 4, only: 2, secventa: 2 };
const AI_USD: Record<Exclude<ImageMode, "video">, number> = { mix: 1.8, only: 3.6, secventa: 2.2 }; // ~0.10 $/s of AI video
type Engine = "omni" | "seedance";
const ENGINE: { v: Engine; label: string; hint: string; x: number }[] = [
  { v: "omni", label: "Gemini Omni Flash", hint: "~0,10 $/s la 1080p; planul-secvență din 2 bucăți (≤15 s + continuare)", x: 1 },
  { v: "seedance", label: "Seedance 2.5", hint: "Higgsfield · ~0,26 $/s la 720p; planul-secvență dintr-o bucată (până la 30 s), mai rapid", x: 2.5 },
];
const MIN_PER_CLIP: Record<ImageMode, number> = { video: 0.4, mix: 5, only: 12, secventa: 9 };

type Plan = {
  mode: string;
  intelegere?: { poveste_piesa?: string; stare?: string; ritm_vizual?: string } | null;
  cadre?: { vers?: string; ce_arata?: string; prompt: string }[];
  secventa?: { inceput: string; continuare: string; secunde: number[]; ce_arata?: string };
  cost_estimat_usd?: number; minute_estimate?: number[];
};

const IMAGE: { v: ImageMode; label: string; hint: string }[] = [
  { v: "video", label: "Videoclip", hint: "cadrele din videoclipul / pozele artistului" },
  { v: "mix", label: "Videoclip + cadre AI", hint: "3 cadre AI pe beat printre cadrele reale" },
  { v: "secventa", label: "Plan-secvență AI", hint: "un singur cadru AI continuu pe tot hook-ul, fără tăieturi (și fără videoclip)" },
  { v: "only", label: "Doar AI · 6 cadre", hint: "tot clipul din 6 cadre AI, câte unul pe vers (și fără videoclip)" },
];
const ACCENTS = ["#FFD60A", "#C6F24E", "#FF3B7F", "#3BC9FF", "#FFFFFF"];
const TPL: Record<string, string> = { karaoke: "Karaoke", pov: "POV", beat_montage: "Montaj pe beat" };

const money = (n: number) => `~${n.toFixed(2).replace(".", ",")} $`;
const minutes = (m: number) => (m < 1 ? "sub 1 min" : `~${Math.round(m)} min`);

/**
 * The one "Randează" panel of the track page: what to render (all / some concepts / a trend),
 * the image (video, + AI shots, AI only), the text look, then a summary with cost and time.
 */
export function RenderPanel({ trackId, concepts, hooks, conceptState, assetCount }: {
  trackId: string; concepts: PanelConcept[]; hooks: PanelHook[];
  conceptState: Record<string, "none" | "rendering" | "done">; assetCount: number;
}) {
  const preset = useRenderPanel();
  if (!preset) return null;
  return <Panel key={JSON.stringify(preset)} {...{ trackId, concepts, hooks, conceptState, assetCount, preset }} />;
}

function Panel({ trackId, concepts, hooks, conceptState, assetCount, preset }: {
  trackId: string; concepts: PanelConcept[]; hooks: PanelHook[];
  conceptState: Record<string, "none" | "rendering" | "done">; assetCount: number;
  preset: NonNullable<ReturnType<typeof useRenderPanel>>;
}) {
  const router = useRouter();
  const free = concepts.filter((c) => conceptState[c.id] !== "rendering");
  const [picked, setPicked] = useState<string[]>(() =>
    preset.kind === "concepts" ? preset.conceptIds : preset.kind === "all" ? free.filter((c) => !c.trend).slice(0, MAX_CLIPS).map((c) => c.id) : [],
  );
  const [image, setImageRaw] = useState<ImageMode>(assetCount === 0 ? "secventa" : "video");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [trendConcept, setTrendConcept] = useState<{ id: string; idea?: string } | null>(null);
  const setImage = (v: ImageMode) => { setImageRaw(v); setPlan(null); };
  const [engine, setEngineRaw] = useState<Engine>("omni");
  const setEngine = (v: Engine) => { setEngineRaw(v); setPlan(null); };
  const [artistRef, setArtistRefRaw] = useState(false);
  const setArtistRef = (v: boolean) => { setArtistRefRaw(v); setPlan(null); };
  const [cast, setCastRaw] = useState<"oameni" | "anonim">("oameni");
  const setCast = (v: "oameni" | "anonim") => { setCastRaw(v); setPlan(null); };
  const artistOn = engine === "seedance" && artistRef;
  /** optional: the scene the user wants, sent to the AI director before the proposal (priority over the concept) */
  const [scene, setScene] = useState("");
  const [latestOnly, setLatestOnly] = useState(false);
  const anyDone = preset.kind !== "trend" && picked.some((id) => conceptState[id] === "done");
  const [lookMode, setLookMode] = useState<"last" | "custom">(anyDone ? "last" : "custom");
  const [style, setStyle] = useState<ClipStyle>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [textMode, setTextMode] = useState<"auto" | "edit">("auto");
  const [textPlan, setTextPlan] = useState<TextPlan | null>(null);
  const onTextChange = useCallback((p: TextPlan | null) => setTextPlan(p), []);
  // text on the timeline belongs to one cut: only with a single concept
  const textConcept = preset.kind !== "trend" && picked.length === 1 ? picked[0] : null;
  const editingText = textMode === "edit" && Boolean(textConcept);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) closeRenderPanel(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy]);

  const n = preset.kind === "trend" ? 1 : picked.length;
  const cap = image === "video" ? MAX_CLIPS : AI_MAX[image];
  const over = n > cap;
  const cost = image === "video" ? 0 : plan?.cost_estimat_usd ?? n * AI_USD[image] * ENGINE.find((e) => e.v === engine)!.x;
  const time = plan?.minute_estimate?.length ? plan.minute_estimate[1] : n * MIN_PER_CLIP[image];
  const trendInfo = preset.kind === "trend" ? { nume: preset.title, format: preset.template, idee: preset.idea } : null;

  /** The trend's concept is created once (first proposal or render) and reused. */
  async function conceptIdsAndIdea(): Promise<{ conceptIds: string[]; idea?: string }> {
    if (preset.kind !== "trend") return { conceptIds: picked };
    if (trendConcept) return { conceptIds: [trendConcept.id], idea: trendConcept.idea ?? preset.idea };
    const r = await fetch(`/api/tracks/${trackId}/trends/concept`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ match: preset.match }) });
    const c = await r.json().catch(() => null);
    if (!r.ok) throw new Error(c?.error || r.statusText);
    setTrendConcept({ id: c.concept_id, idea: c.idea });
    return { conceptIds: [c.concept_id], idea: c.idea ?? preset.idea };
  }

  async function loadPlan() {
    if (planBusy || image === "video" || n !== 1) return;
    setPlanBusy(true);
    setErr(null);
    try {
      const { conceptIds, idea } = await conceptIdsAndIdea();
      const r = await fetch(`/api/tracks/${trackId}/ai-plan`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ concept_id: conceptIds[0], image, engine, cast, ...(artistOn ? { artist_ref: true } : {}), ...(idea ? { idea } : {}), ...(scene.trim() ? { scene: scene.trim() } : {}), ...(trendInfo ? { trend: trendInfo } : {}) }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || r.statusText);
      setPlan(data as Plan);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Propunerea AI nu a mers");
    } finally {
      setPlanBusy(false);
    }
  }
  const hookOf = (segId?: string) => hooks.find((h) => h.segmentId === segId);
  const byHook = useMemo(() => {
    const m = new Map<string, PanelConcept[]>();
    for (const c of concepts) {
      const k = hookOf(c.segmentId)?.label ?? "Alte concepte";
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [concepts, hooks]);

  const set = (patch: Partial<ClipStyle>) => {
    setLookMode("custom");
    setStyle((s) => {
      const next: ClipStyle = { ...s, ...patch };
      for (const k of Object.keys(next) as (keyof ClipStyle)[]) if (next[k] === undefined) delete next[k];
      return next;
    });
  };
  const seg = (on: boolean) => ({ className: `btn btn-sm${on ? " btn-primary" : ""}`, "aria-pressed": on });

  async function start() {
    if (busy || !n || over) return;
    setBusy(true);
    setErr(null);
    try {
      const { conceptIds, idea } = await conceptIdsAndIdea();
      const res = await fetch(`/api/tracks/${trackId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          concept_ids: conceptIds,
          ...(idea ? { idea } : {}),
          ...(lookMode === "custom" ? { style } : {}),
          ...(image !== "video" ? { image, engine, cast, ...(scene.trim() ? { scene: scene.trim() } : {}) } : {}),
          ...(image === "video" && latestOnly ? { latest_asset_only: true } : {}),
          ...(image !== "video" && engine === "seedance" && artistRef ? { artist_ref: true } : {}),
          ...(image !== "video" && trendInfo ? { trend: trendInfo } : {}),
          ...(image !== "video" && plan && n === 1 ? { plan: plan.secventa ? { secventa: plan.secventa } : { cadre: plan.cadre } } : {}),
          ...(editingText && textConcept && textPlan ? { texts: { [textConcept]: textPlan } } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      closeRenderPanel();
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Randarea nu a pornit");
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Randează" onClick={() => { if (!busy) closeRenderPanel(); }}
      style={{ position: "fixed", inset: 0, zIndex: 90, background: "rgba(6,6,10,0.78)", display: "grid", placeItems: "center", padding: 16 }}>
      <div className="card stack" onClick={(e) => e.stopPropagation()}
        style={{ width: "min(760px, 100%)", maxHeight: "calc(100vh - 32px)", overflowY: "auto", padding: 24, gap: 20 }}>
        <div className="row-between">
          <h2 className="h2" style={{ margin: 0 }}>Randează</h2>
          <button type="button" className="btn btn-sm" onClick={closeRenderPanel} disabled={busy}>Închide</button>
        </div>

        {/* 1. What */}
        <section className="stack-sm" style={{ gap: 10 }}>
          <span className="label">1 · Ce randezi</span>
          {preset.kind === "trend" ? (
            <div className="card-sm stack-sm" style={{ padding: 14, gap: 6, background: "var(--card)", border: "1px solid var(--accent)" }}>
              <div style={{ fontWeight: 600 }}>Din trend: {preset.title} <span className="pill pill-plain" style={{ marginLeft: 6 }}>{TPL[preset.template] ?? preset.template}</span></div>
              <div className="c-muted" style={{ fontSize: 13, lineHeight: 1.45 }}>{preset.idea}</div>
            </div>
          ) : (
            <>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setPicked(free.filter((c) => !c.trend).slice(0, MAX_CLIPS).map((c) => c.id))}>Toate conceptele</button>
                <button type="button" className="btn btn-sm" onClick={() => setPicked([])}>Niciunul</button>
                <span className="c-muted" style={{ fontSize: 12 }}>{picked.length} alese</span>
              </div>
              <div className="stack-sm" style={{ gap: 10, maxHeight: 260, overflowY: "auto" }}>
                {byHook.map(([hook, list]) => (
                  <div key={hook} className="stack-sm" style={{ gap: 6 }}>
                    <div className="c-muted" style={{ fontSize: 12 }}>{hook}{hookOf(list[0]?.segmentId)?.range ? ` · ${hookOf(list[0]?.segmentId)?.range}` : ""}</div>
                    <div className="wrap" style={{ gap: 6 }}>
                      {list.map((c) => {
                        const st = conceptState[c.id];
                        const on = picked.includes(c.id);
                        return (
                          <label key={c.id} className="pill" style={{ cursor: st === "rendering" ? "not-allowed" : "pointer", gap: 6, borderColor: on ? "var(--accent)" : undefined, color: on ? "var(--fg)" : "var(--fg-4)", opacity: st === "rendering" ? 0.5 : 1 }}>
                            <input type="checkbox" checked={on} disabled={st === "rendering"}
                              onChange={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))} />
                            {c.kind}{c.trend ? ` · trend ${c.trend}` : ""} · „{c.overlay.slice(0, 36)}{c.overlay.length > 36 ? "…" : ""}”
                            {st === "done" ? <span className="c-muted">· randat</span> : st === "rendering" ? <span className="c-muted">· în randare</span> : null}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {/* 2. Image */}
        <section className="stack-sm" style={{ gap: 10 }}>
          <span className="label">2 · Imagine</span>
          <div className="wrap" style={{ gap: 6 }}>
            {IMAGE.map((o) => (
              <button key={o.v} type="button" {...seg(image === o.v)} onClick={() => setImage(o.v)} title={o.hint}>{o.label}</button>
            ))}
          </div>
          <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
            {IMAGE.find((o) => o.v === image)!.hint}.
            {image !== "video" ? " Clipul primește eticheta „Conținut generat cu AI” și nu pleacă automat în Buffer." : ""}
            {image === "video" && assetCount === 0 ? " Piesa nu are videoclip sau poze: alege „Doar AI” sau încarcă materiale." : ""}
            {image === "video" && assetCount > 1 ? " Fundalul e materialul cel mai nou; la montaj se amestecă toate." : ""}
            {preset.kind === "trend" && image !== "video" ? " Cadrele AI pornesc de la ideea trendului." : ""}
          </div>
          {image === "video" && assetCount > 1 ? (
            <label className="wrap" style={{ gap: 6, fontSize: 13, alignItems: "center" }}>
              <input type="checkbox" checked={latestOnly} onChange={(e) => setLatestOnly(e.target.checked)} />
              Doar ultimul material încărcat (ex. video-ul generat în Dreamina / Higgsfield), fără videoclipul oficial
            </label>
          ) : null}
          {image !== "video" ? (
            <div className="stack-sm" style={{ gap: 6 }}>
              <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
                <span className="c-muted" style={{ fontSize: 12 }}>Motor video:</span>
                {ENGINE.map((o) => (
                  <button key={o.v} type="button" {...seg(engine === o.v)} onClick={() => setEngine(o.v)} title={o.hint}>{o.label}</button>
                ))}
              </div>
              <div className="c-muted" style={{ fontSize: 12 }}>{ENGINE.find((o) => o.v === engine)!.hint}.</div>
              <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
                <span className="c-muted" style={{ fontSize: 12 }}>Personaje:</span>
                <button type="button" {...seg(cast === "oameni" && !artistOn)} onClick={() => { setCast("oameni"); setArtistRef(false); }} title="1–2 personaje inventate, cu față și emoții, în locuri reale din România — ca un scurtmetraj">Oameni (personaje inventate)</button>
                <button type="button" {...seg(cast === "anonim" && !artistOn)} onClick={() => { setCast("anonim"); setArtistRef(false); }} title="Siluete, mâini, oameni de la spate; metafore vizuale">Anonim (siluete)</button>
              </div>
              {engine === "seedance" && assetCount > 0 ? (
                <label className="wrap" style={{ gap: 6, fontSize: 13, alignItems: "center" }}>
                  <input type="checkbox" checked={artistRef} onChange={(e) => setArtistRef(e.target.checked)} />
                  Artistul în cadre (din pozele încărcate, cu acordul lui)
                </label>
              ) : null}
            </div>
          ) : null}
          {image !== "video" ? (
            <div className="stack-sm" style={{ gap: 6 }}>
              <label htmlFor="ai-scene" style={{ fontSize: 13, color: "var(--fg-3)" }}>
                Scena dorită <span className="c-muted">(opțional · regizorul AI pornește de la ea)</span>
              </label>
              <textarea id="ai-scene" className="textarea" rows={3} maxLength={800} value={scene} onChange={(e) => setScene(e.target.value)}
                placeholder="ex: un tânăr și o tânără pe acoperișul unui bloc din București la apus, vorbesc și râd, camera se rotește încet în jurul lor; haine casual, lumină caldă" />
              {plan && scene.trim() ? <div className="c-muted" style={{ fontSize: 12 }}>Ai schimbat scena? Cere din nou propunerea ca să o folosească.</div> : null}
            </div>
          ) : null}
          {image !== "video" ? (
            <AiProposal plan={plan} setPlan={setPlan} busy={planBusy} canLoad={n === 1} onLoad={loadPlan} />
          ) : null}
        </section>

        {/* 3. Text look */}
        <section className="stack-sm" style={{ gap: 10 }}>
          <span className="label">3 · Aspect text</span>
          <div className="wrap" style={{ gap: 6 }}>
            {anyDone ? <button type="button" {...seg(lookMode === "last")} onClick={() => setLookMode("last")}>Ca la ultima randare</button> : null}
            <button type="button" {...seg(lookMode === "custom" && !Object.keys(style).length)} onClick={() => { setLookMode("custom"); setStyle({}); }}>Implicit</button>
            {lookMode === "custom" && Object.keys(style).length > 0 ? <span className="pill" style={{ borderColor: "var(--accent)" }}>Personalizat</span> : null}
          </div>
          <details>
            <summary style={{ cursor: "pointer", fontSize: 13 }}>Personalizează versurile, mărimea, culoarea…</summary>
            <div className="stack-sm" style={{ gap: 10, marginTop: 10, fontSize: 13 }}>
              <Row label="Versuri">
                <button type="button" {...seg(!style.lyrics)} onClick={() => set({ lyrics: undefined })}>Implicit</button>
                <button type="button" {...seg(style.lyrics === "word")} onClick={() => set({ lyrics: "word" })}>Pe cuvânt</button>
                <button type="button" {...seg(style.lyrics === "phrase")} onClick={() => set({ lyrics: "phrase" })}>Pe frază</button>
                <button type="button" {...seg(style.lyrics === "none")} onClick={() => set({ lyrics: "none" })}>Fără versuri</button>
              </Row>
              <Row label="Mărime">
                <button type="button" {...seg(!style.text_scale)} onClick={() => set({ text_scale: undefined })}>Normal</button>
                <button type="button" {...seg(style.text_scale === 1.3)} onClick={() => set({ text_scale: 1.3 })}>Text mare</button>
                <button type="button" {...seg(style.text_scale === 0.8)} onClick={() => set({ text_scale: 0.8 })}>Text mic</button>
              </Row>
              <Row label="Culoare">
                <button type="button" {...seg(!style.accent)} onClick={() => set({ accent: undefined })}>Implicit</button>
                {ACCENTS.map((c) => (
                  <button key={c} type="button" aria-label={`Accent ${c}`} aria-pressed={style.accent === c} onClick={() => set({ accent: c })}
                    style={{ width: 28, height: 28, borderRadius: 999, background: c, border: style.accent === c ? "3px solid var(--fg)" : "1px solid var(--line)", cursor: "pointer" }} />
                ))}
              </Row>
              <Row label="Font">
                <button type="button" {...seg(!style.font)} onClick={() => set({ font: undefined })}>Implicit</button>
                <button type="button" {...seg(style.font === "poppins")} onClick={() => set({ font: "poppins" })}>Poppins</button>
                <button type="button" {...seg(style.font === "anton")} onClick={() => set({ font: "anton" })}>ANTON</button>
              </Row>
              <Row label="Poziție">
                <button type="button" {...seg(!style.position)} onClick={() => set({ position: undefined })}>Implicit</button>
                <button type="button" {...seg(style.position === "top")} onClick={() => set({ position: "top" })}>Sus</button>
                <button type="button" {...seg(style.position === "middle")} onClick={() => set({ position: "middle" })}>Mijloc</button>
                <button type="button" {...seg(style.position === "bottom")} onClick={() => set({ position: "bottom" })}>Jos</button>
              </Row>
              <div className="wrap" style={{ gap: 14 }}>
                <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={style.progress_bar !== false} onChange={(e) => set({ progress_bar: e.target.checked ? undefined : false })} />Bară de progres</label>
                <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={style.beat_zoom !== false} onChange={(e) => set({ beat_zoom: e.target.checked ? undefined : false })} />Zoom pe beat</label>
                <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={style.header !== false} onChange={(e) => set({ header: e.target.checked ? undefined : false })} />Titlu / casetă concept</label>
              </div>
              <div className="c-muted" style={{ fontSize: 12 }}>POV are implicit <b>fără versuri</b> (doar caseta POV); alege „Pe cuvânt” ca să apară. „Poziție” mută versurile; la POV fără versuri mută caseta.</div>
              {style.header === false && (style.lyrics === "none" || !style.lyrics) ? (
                <div role="alert" className="c-amber" style={{ fontSize: 12, color: "var(--amber)" }}>
                  Fără titlu și {style.lyrics === "none" ? "fără versuri" : "cu versurile implicite"}: la POV clipul iese <b>fără niciun text</b>. Bifează „Titlu / casetă concept” sau alege versuri.
                </div>
              ) : null}
            </div>
          </details>
        </section>

        {/* 3b. On-screen text, edited on the timeline */}
        {preset.kind !== "trend" ? (
          <section className="stack-sm" style={{ gap: 10 }}>
            <span className="label">Textul pe ecran</span>
            <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
              <button type="button" {...seg(!editingText)} onClick={() => setTextMode("auto")}>Automat (titlu + versuri)</button>
              <button type="button" {...seg(editingText)} disabled={!textConcept} onClick={() => setTextMode("edit")}>Editează textul</button>
              {!textConcept ? <span className="c-muted" style={{ fontSize: 12 }}>alege un singur concept ca să editezi textul</span> : null}
            </div>
            {editingText && textConcept ? <TextEditor key={textConcept} trackId={trackId} conceptId={textConcept} onChange={onTextChange} /> : null}
          </section>
        ) : null}

        {/* 4. Summary */}
        <section className="stack-sm" style={{ gap: 10, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
          <span className="label">4 · Rezumat</span>
          <div style={{ fontSize: 15 }}>
            <b>{n} {n === 1 ? "clip" : "clipuri"}</b> · {IMAGE.find((o) => o.v === image)!.label}
            {" · "}{lookMode === "last" ? "aspect ca la ultima randare" : Object.keys(style).length ? "aspect personalizat" : "aspect implicit"}
            {editingText && textPlan ? ` · text editat (${textPlan.text_cues.length} ${textPlan.text_cues.length === 1 ? "replică" : "replici"})` : ""}
            {" · "}{minutes(time)}{cost ? ` · cost estimat ${money(cost)}` : " · fără cost AI"}
          </div>
          {over ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>Cu {IMAGE.find((o) => o.v === image)!.label.toLowerCase()} merg cel mult {cap} clipuri odată (plafon de cadre AI pe zi). Alege mai puține concepte.</div> : null}
          {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
          <div className="row" style={{ gap: 10, justifyContent: "flex-end" }}>
            <button type="button" className="btn" onClick={closeRenderPanel} disabled={busy}>Renunță</button>
            <button type="button" className="btn btn-primary" onClick={start} disabled={busy || planBusy || !n || over} aria-busy={busy}>
              {busy ? <><span className="spin" aria-hidden="true" />Pornesc…</>
                : image !== "video" ? `Generează și randează${n > 1 ? ` (${n})` : ""} · ${money(cost)}`
                : `Pornește randarea${n > 1 ? ` (${n})` : ""}`}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
      <span className="c-muted" style={{ width: 80 }}>{label}</span>
      {children}
    </div>
  );
}

/**
 * The AI director's proposal before any video cost: what it understood from the song, then the shots
 * (or the one continuous take). The English prompts are what the video model gets: editable; a shot can
 * be removed. "Generează" sends exactly this.
 */
/** Copies a prompt for generating by hand in a browser tool (e.g. Dreamina), without API cost. */
function CopyBtn({ text, label = "Copiază promptul" }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn btn-sm" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* clipboard blocked */ }
    }}>{ok ? "Copiat ✓" : label}</button>
  );
}

/** The two halves of the sequence as one prompt; the shared style tail is kept once. */
function oneTake(a: string, b: string, secs: number) {
  let k = 0;
  while (k < Math.min(a.length, b.length) && a[a.length - 1 - k] === b[b.length - 1 - k]) k++;
  const tail = k > 20 ? a.slice(a.length - k) : "";
  const head = tail ? a.slice(0, a.length - k) : a;
  const cont = tail ? b.slice(0, b.length - k) : b;
  return `${head.trim()} Then, in the same continuous take without any cut: ${cont.trim()} ${tail.trim()} Vertical 9:16, ${secs} seconds.`.replace(/\s+/g, " ").trim();
}

function AiProposal({ plan, setPlan, busy, canLoad, onLoad }: {
  plan: Plan | null; setPlan: (p: Plan | null) => void; busy: boolean; canLoad: boolean; onLoad: () => void;
}) {
  if (!plan) {
    return (
      <div className="card-sm row" style={{ padding: 12, gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm" onClick={onLoad} disabled={busy || !canLoad} aria-busy={busy}>
          {busy ? <><span className="spin" aria-hidden="true" />Regizorul AI citește piesa… (~30 s)</> : "Vezi propunerea AI înainte (fără cost)"}
        </button>
        <span className="c-muted" style={{ fontSize: 12 }}>
          {canLoad ? "Vezi ce a înțeles AI-ul din piesă și ce cadre propune; le poți modifica înainte să consumi credite." : "Propunerea se face pe un singur concept: alege unul."}
        </span>
      </div>
    );
  }
  const area = { width: "100%", minHeight: 64, fontSize: 12, fontFamily: "inherit", background: "var(--bg)", color: "var(--fg)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 } as const;
  const i = plan.intelegere;
  return (
    <div className="card-sm stack-sm" style={{ padding: 14, gap: 10, border: "1px solid var(--accent)" }}>
      <div className="row-between">
        <b>Propunerea AI</b>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={onLoad} disabled={busy} aria-busy={busy}>{busy ? "…" : "Altă propunere"}</button>
          <button type="button" className="btn btn-sm" onClick={() => setPlan(null)} disabled={busy}>Renunță la ea</button>
        </div>
      </div>
      {i ? (
        <div className="stack-sm" style={{ gap: 4, fontSize: 13, lineHeight: 1.45 }}>
          {i.poveste_piesa ? <div><span className="c-muted">Ce a înțeles din piesă: </span>{i.poveste_piesa}</div> : null}
          {i.stare ? <div><span className="c-muted">Stare: </span>{i.stare}</div> : null}
          {i.ritm_vizual ? <div><span className="c-muted">Ritm vizual: </span>{i.ritm_vizual}</div> : null}
        </div>
      ) : null}
      {plan.secventa ? (
        <div className="stack-sm" style={{ gap: 8 }}>
          <div style={{ fontSize: 13 }}><span className="c-muted">Plan-secvență ({plan.secventa.secunde.filter(Boolean).join(" s + ")} s, fără tăieturi): </span>{plan.secventa.ce_arata}</div>
          <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <CopyBtn label="Copiază promptul întreg (o filmare)" text={oneTake(plan.secventa.inceput, plan.secventa.continuare, plan.secventa.secunde.reduce((a, b) => a + b, 0))} />
            <span className="c-muted" style={{ fontSize: 12 }}>pentru generare manuală (ex. Dreamina / Seedance), fără cost API</span>
          </div>
          <label className="stack-sm" style={{ gap: 4, fontSize: 12 }}><span className="c-muted">Prima parte (prompt pentru modelul video, în engleză)</span>
            <textarea style={area} value={plan.secventa.inceput} onChange={(e) => setPlan({ ...plan, secventa: { ...plan.secventa!, inceput: e.target.value } })} /></label>
          <label className="stack-sm" style={{ gap: 4, fontSize: 12 }}><span className="c-muted">Continuarea (aceeași filmare, fără tăietură)</span>
            <textarea style={area} value={plan.secventa.continuare} onChange={(e) => setPlan({ ...plan, secventa: { ...plan.secventa!, continuare: e.target.value } })} /></label>
        </div>
      ) : (
        <ol className="stack-sm" style={{ gap: 10, paddingLeft: 18, margin: 0 }}>
          {(plan.cadre ?? []).map((c, k) => (
            <li key={k} className="stack-sm" style={{ gap: 4 }}>
              <div className="row-between" style={{ gap: 8, fontSize: 13 }}>
                <span>{c.vers ? <span className="c-muted">„{c.vers}” → </span> : null}{c.ce_arata}</span>
                <button type="button" className="btn btn-sm" disabled={(plan.cadre?.length ?? 0) <= 1}
                  onClick={() => setPlan({ ...plan, cadre: plan.cadre!.filter((_, j) => j !== k), cost_estimat_usd: plan.cost_estimat_usd && plan.cadre ? +(plan.cost_estimat_usd * (plan.cadre.length - 1) / plan.cadre.length).toFixed(2) : plan.cost_estimat_usd })}>Scoate</button>
              </div>
              <div className="row" style={{ gap: 6 }}><CopyBtn text={`${c.prompt} Vertical 9:16.`} /></div>
              <details><summary className="c-muted" style={{ cursor: "pointer", fontSize: 12 }}>Modifică promptul (engleză)</summary>
                <textarea style={area} value={c.prompt} onChange={(e) => setPlan({ ...plan, cadre: plan.cadre!.map((x, j) => (j === k ? { ...x, prompt: e.target.value } : x)) })} />
              </details>
            </li>
          ))}
        </ol>
      )}
      <div className="c-muted" style={{ fontSize: 12 }}>
        Cost estimat {money(plan.cost_estimat_usd ?? 0)}{plan.minute_estimate?.length ? ` · ${plan.minute_estimate[0]}–${plan.minute_estimate[1]} min` : ""} · se generează exact ce vezi aici.
      </div>
      <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
        Fără cost API: copiază promptul, generează video-ul în browser (ex. Dreamina), încarcă-l la „Materiale” și randează cu „Videoclip” — aplicația pune piesa, versurile și stilul peste el.
      </div>
    </div>
  );
}
