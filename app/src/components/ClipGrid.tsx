"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ClipTile } from "@/lib/view";
import { ClipThumb } from "./ClipThumb";

const STATUS: Record<string, { text: string; color: string }> = {
  RENDERING: { text: "în randare", color: "var(--cyan)" },
  PENDING_APPROVAL: { text: "de aprobat", color: "var(--amber)" },
  APPROVED: { text: "aprobat", color: "var(--accent)" },
  REJECTED: { text: "respins", color: "var(--red)" },
  SCHEDULED: { text: "programat", color: "var(--violet)" },
  DRAFT: { text: "eșuat", color: "var(--red)" },
};

/** 9:16 tiles; a rendered tile opens the clip in a player; a failed one can be deleted (owner). */
export function ClipGrid({ clips, narrow, canDelete }: { clips: ClipTile[]; narrow?: boolean; canDelete?: boolean }) {
  const router = useRouter();
  const [gone, setGone] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  async function remove(id: string) {
    setDeleting(id);
    const r = await fetch(`/api/clips/${id}`, { method: "DELETE" }).catch(() => null);
    setDeleting(null);
    if (r?.ok) { setGone((g) => [...g, id]); router.refresh(); }
    else window.alert((await r?.json().catch(() => null))?.error ?? "Nu am putut șterge clipul");
  }
  clips = clips.filter((c) => !gone.includes(c.id));
  const playable = clips.filter((c) => c.video);
  const [open, setOpen] = useState<number | null>(null);
  const cur = open == null ? null : playable[open];

  const step = useCallback((d: number) => setOpen((i) => (i == null ? i : (i + d + playable.length) % playable.length)), [playable.length]);

  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step]);

  return (
    <>
      <div className={narrow ? "clip-grid clip-grid-3" : "clip-grid"}>
        {clips.map((c) => {
          const st = STATUS[c.status] ?? { text: c.status, color: "var(--fg-4)" };
          const idx = c.video ? playable.indexOf(c) : -1;
          const failed = c.status === "DRAFT" && !c.video;
          return (
            <div key={c.id} style={{ position: "relative" }}>
            <button
              type="button"
              className="clip-tile"
              disabled={!c.video}
              onClick={() => idx >= 0 && setOpen(idx)}
              aria-label={c.video ? `Redă ${c.title}` : `${c.title} · ${st.text}`}
              style={{ background: c.video ? "#000" : c.bg }}
            >
              {c.video ? (
                <>
                  <ClipThumb video={c.video} alt={c.title} />
                  <span className="clip-tile-play" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z" /></svg>
                  </span>
                </>
              ) : (
                <span className="clip-tile-text">
                  {c.status === "RENDERING" ? <span className="spin" aria-hidden="true" style={{ display: "block", margin: "0 auto 10px", width: 22, height: 22 }} /> : null}
                  {c.aiPhase === "shots" ? "Se generează cadrele AI…" : c.overlay}
                </span>
              )}
              <span className="phone-tag" style={{ top: 8, left: 8, fontSize: 10, padding: "2px 6px" }}>{c.kind}</span>
              {c.ai ? (
                <span className="phone-tag" title="Conținut generat cu AI" style={{ top: 8, left: "auto", right: 8, fontSize: 10, padding: "2px 6px", background: "#3A1F5C", color: "#E2CCFF" }}>
                  AI{c.aiMode === "only" ? " · tot" : ""}{c.cost ? ` · ${c.cost}` : ""}
                </span>
              ) : null}
              <span className="clip-tile-over">
                <span style={{ fontWeight: 600, lineHeight: 1.25 }}>{c.title}</span>
                <span className="row-between mono" style={{ fontSize: 11, flexWrap: "nowrap" }}>
                  <span style={{ color: st.color }}>{c.error ?? st.text}</span>
                  <span className="c-muted">{c.video ? c.duration : c.created}</span>
                </span>
              </span>
            </button>
            {failed && canDelete ? (
              <button type="button" className="btn btn-sm" onClick={() => remove(c.id)} disabled={deleting === c.id}
                aria-label={`Șterge clipul eșuat ${c.title}`} title="Șterge clipul eșuat"
                style={{ position: "absolute", top: 34, right: 8, padding: "2px 8px", fontSize: 11, background: "#000c" }}>
                {deleting === c.id ? "…" : "Șterge"}
              </button>
            ) : null}
            </div>
          );
        })}
      </div>

      {cur ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={cur.title} onClick={() => setOpen(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <video key={cur.id} src={cur.video} controls autoPlay playsInline />
            <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              {playable.length > 1 ? <button type="button" className="btn btn-sm" onClick={() => step(-1)} aria-label="Clipul anterior">←</button> : null}
              <span style={{ fontSize: 14, fontWeight: 500 }}>{cur.title}</span>
              <span className="mono c-muted" style={{ fontSize: 12 }}>{(open ?? 0) + 1} / {playable.length}</span>
              {playable.length > 1 ? <button type="button" className="btn btn-sm" onClick={() => step(1)} aria-label="Clipul următor">→</button> : null}
              <a className="btn btn-sm" href={cur.video} download target="_blank" rel="noreferrer">Descarcă</a>
              <button type="button" className="btn btn-sm" onClick={() => setOpen(null)}>Închide</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Re-fetches the server component every few seconds while something is in progress. */
export function AutoRefresh({ active, ms = 5000 }: { active: boolean; ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => { if (!document.hidden) router.refresh(); }, ms);
    return () => window.clearInterval(id);
  }, [active, ms, router]);
  return null;
}
