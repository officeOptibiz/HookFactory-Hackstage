"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getImageMode, getPickedStyle } from "@/lib/style-store";
import { trendConceptId, type TrendMatch, type TrendsData } from "@/lib/trends";

const TPL: Record<string, string> = { karaoke: "Karaoke", pov: "POV", beat_montage: "Montaj pe beat" };
const TIP: Record<string, string> = { hashtag: "#", sound: "♪", format: "Format" };
const views = (n?: number | null) => (!n ? null : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} M vizualizări` : n >= 1e3 ? `${Math.round(n / 1e3)} K vizualizări` : `${n} vizualizări`);
const when = (iso: string) => new Date(iso).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" });

/**
 * "Trenduri": TikTok trends in RO matched with this track's hooks (worker /trends, kept on the track).
 * "Randează din trend" turns the match into a concept and renders it like any other,
 * with the page's Imagine / Aspect choices and the trend idea for AI shots.
 */
export function TrendsPanel({ trackId, initial, at, hooks, conceptState, canRender }: {
  trackId: string; initial: TrendsData | null; at: string | null;
  hooks: { segmentId?: string; label: string; range: string }[];
  conceptState: Record<string, "none" | "rendering" | "done">; canRender: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [fetchedAt, setFetchedAt] = useState(at);
  const [busy, setBusy] = useState<"load" | "refresh" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [renderBusy, setRenderBusy] = useState<number | null>(null);
  const [renderErr, setRenderErr] = useState<{ i: number; msg: string } | null>(null);

  async function load(refresh: boolean) {
    if (busy) return;
    if (refresh && !window.confirm("Reîmprospătezi trendurile din TikTok? Durează ~30 s și costă ~0,40 $ (Apify).")) return;
    setBusy(refresh ? "refresh" : "load");
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}/trends`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh }) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error || res.statusText);
      setData(out.trends);
      setFetchedAt(out.trends_at);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Trendurile nu s-au putut încărca");
    } finally {
      setBusy(null);
    }
  }

  async function renderMatch(i: number, m: TrendMatch) {
    if (renderBusy !== null) return;
    const img = getImageMode(trackId);
    if (img !== "video" && !window.confirm(`${img === "mix" ? "Videoclip + cadre AI" : "Doar AI"} din ideea trendului: câteva minute și cost (~0,10 $ / secundă de cadru). Continui?`)) return;
    setRenderBusy(i);
    setRenderErr(null);
    try {
      const r1 = await fetch(`/api/tracks/${trackId}/trends/concept`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ match: i }) });
      const c = await r1.json().catch(() => null);
      if (!r1.ok) throw new Error(c?.error || r1.statusText);
      const style = getPickedStyle(trackId);
      const r2 = await fetch(`/api/tracks/${trackId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          concept_ids: [c.concept_id],
          idea: c.idea ?? m.idee,
          ...(style !== undefined ? { style } : {}),
          ...(img !== "video" ? { image: img } : {}),
        }),
      });
      const r = await r2.json().catch(() => null);
      if (!r2.ok) throw new Error(r?.error || r2.statusText);
      router.refresh();
    } catch (e) {
      setRenderErr({ i, msg: e instanceof Error ? e.message : "Randarea nu a pornit" });
    } finally {
      setRenderBusy(null);
    }
  }

  const hook = (id: string) => hooks.find((h) => h.segmentId === id);
  const example = data?.source === "example";
  const top = (data?.trends ?? []).filter((t) => !t.generic).slice(0, 12);

  return (
    <section className="card stack" style={{ padding: 24, gap: 16 }} aria-label="Trenduri">
      <div className="row-between" style={{ gap: 12 }}>
        <div className="stack-sm" style={{ gap: 4 }}>
          <h2 className="h2" style={{ margin: 0 }}>Trenduri TikTok · România</h2>
          <div className="c-muted" style={{ fontSize: 13 }}>
            {data
              ? <>Ce merge acum pe TikTok, potrivit cu hook-urile piesei.{fetchedAt ? ` Actualizat ${when(fetchedAt)}.` : ""}{example ? " " : ""}</>
              : "Caută trendurile din ultimele 7 zile și potrivirile cu hook-urile piesei (~30 s)."}
            {example ? <span className="pill pill-amber" style={{ marginLeft: 6 }}>exemplu, nu date reale</span> : null}
          </div>
          {data?.note ? <div className="c-muted" style={{ fontSize: 12 }}>{data.note}</div> : null}
        </div>
        {canRender ? (
          <div className="row" style={{ gap: 8 }}>
            {!data ? (
              <button type="button" className="btn btn-primary" disabled={!!busy} aria-busy={busy === "load"} onClick={() => load(false)}>
                {busy === "load" ? <><span className="spin" aria-hidden="true" />Caut trenduri…</> : "Caută trenduri"}
              </button>
            ) : (
              <button type="button" className="btn btn-sm" disabled={!!busy} aria-busy={busy === "refresh"} onClick={() => load(true)}>
                {busy === "refresh" ? <><span className="spin" aria-hidden="true" />Reîmprospătez…</> : "Reîmprospătează"}
              </button>
            )}
          </div>
        ) : null}
      </div>
      {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}

      {data?.matches?.length ? (
        <div className="grid-3" style={{ gap: 12 }}>
          {data.matches.map((m, i) => {
            const h = hook(m.segment_id);
            const state = conceptState[trendConceptId(m)] ?? "none";
            const rendering = state === "rendering" || renderBusy === i;
            return (
              <article key={`${m.trend}-${i}`} className="card-sm stack-sm" style={{ background: "var(--card)", border: "1px solid var(--line)", padding: 16, gap: 10 }}>
                <div className="row-between" style={{ gap: 8, flexWrap: "nowrap" }}>
                  <span style={{ fontWeight: 600, fontSize: 15, minWidth: 0, overflowWrap: "anywhere" }}>
                    <span className="c-muted" style={{ marginRight: 6 }}>{TIP[m.tip] ?? m.tip}</span>
                    {m.url ? <a href={m.url} target="_blank" rel="noreferrer noopener">{m.trend}</a> : m.trend}
                  </span>
                  <span className="pill mono" title="Potrivire cu piesa (0–100)">{m.scor}</span>
                </div>
                <div className="wrap" style={{ gap: 6 }}>
                  <span className="pill pill-plain">{TPL[m.concept?.template ?? m.template] ?? m.template}</span>
                  {h ? <span className="pill pill-plain">{h.label} · {h.range}</span> : null}
                  {m.rank ? <span className="pill pill-plain">#{m.rank} în RO</span> : null}
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.5 }}><b>Idee:</b> {m.idee}</div>
                <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}><b>De ce:</b> {m.de_ce}</div>
                {m.text_pe_ecran ? <div className="mono" style={{ fontSize: 12, padding: "6px 10px", borderRadius: 8, background: "var(--chip)" }}>„{m.text_pe_ecran}”</div> : null}
                {canRender ? (
                  <button type="button" className={`btn btn-sm${state === "done" ? "" : " btn-primary"}`} style={{ marginTop: "auto" }} disabled={rendering || renderBusy !== null} aria-busy={rendering} onClick={() => renderMatch(i, m)}>
                    {rendering ? <><span className="spin" aria-hidden="true" />În randare…</> : state === "done" ? "Randează din nou din trend" : "Randează din trend"}
                  </button>
                ) : null}
                {renderErr?.i === i ? <div role="alert" className="c-red" style={{ fontSize: 12 }}>{renderErr.msg}</div> : null}
              </article>
            );
          })}
        </div>
      ) : data ? (
        <div className="c-muted" style={{ fontSize: 13 }}>Niciun trend nu se potrivește acum cu hook-urile piesei.</div>
      ) : null}

      {top.length ? (
        <div className="stack-sm" style={{ gap: 8 }}>
          <span className="label">Top în România</span>
          <div className="wrap" style={{ gap: 6 }}>
            {top.map((t) => (
              <a key={`${t.type}-${t.name}`} className="pill pill-plain" href={t.url ?? undefined} target="_blank" rel="noreferrer noopener" title={views(t.views) ?? undefined}>
                {TIP[t.type] ?? ""} {t.name}{t.author ? ` · ${t.author}` : ""}
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {data ? <div className="c-muted" style={{ fontSize: 12 }}>Randarea din trend folosește alegerile „Imagine” și „Aspect text” de mai sus; sunetele altor artiști sunt doar idee de format, audio-ul rămâne piesa ta.</div> : null}
    </section>
  );
}
