"use client";

import Link from "next/link";
import { useState } from "react";
import { PlayIcon } from "@/components/Icon";
import { ClipVideo } from "@/components/ClipVideo";
import { ShareLink } from "@/components/ShareLink";
import { PageHead, Tile } from "@/components/ui";
import { sendDecision } from "@/lib/client-api";
import type { ReviewItem, ReviewState } from "@/lib/demo";

const STATE: Record<ReviewState, { label: string; cls: string }> = {
  pending: { label: "PENDING", cls: "pill-amber" },
  approved: { label: "APPROVED", cls: "pill-green" },
  rejected: { label: "REJECTED", cls: "pill-red" },
};

export function ApprovalDesk({ track, trackId, live, initial }: { track: string; trackId: string | null; live: boolean; initial: ReviewItem[] }) {
  const [items, setItems] = useState(initial);
  const [sel, setSel] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cur = items[sel];
  const pending = items.filter((i) => i.state === "pending").length;

  async function decide(next: ReviewState) {
    const prev = cur.state;
    const idx = sel;
    setError(null);
    setItems((xs) => xs.map((x, k) => (k === idx ? { ...x, state: next } : x)));
    try {
      await sendDecision({ clipId: cur.clipId, state: next, comment });
      setComment("");
    } catch (e) {
      setItems((xs) => xs.map((x, k) => (k === idx ? { ...x, state: prev } : x)));
      setError(e instanceof Error ? e.message : "Nu s-a putut salva decizia");
    }
  }

  if (!cur) {
    return (
      <>
        <PageHead crumb="Aprobări" title="Aprobări" />
        <div className="card" style={{ padding: 24 }}>Niciun clip trimis spre aprobare încă. Clipurile randate apar aici în starea PENDING_APPROVAL.</div>
      </>
    );
  }

  return (
    <>
      <PageHead crumb={`${track} · trimise spre aprobare`} title="Aprobări">
        <span className="pill mono" style={{ borderColor: "#4A3A1C", color: "var(--amber)", background: "transparent", padding: "6px 10px", borderRadius: 8 }}>{pending} în așteptare</span>
        {live ? <ShareLink trackId={trackId} label="Link de aprobare pentru jurat" className="btn btn-sm" /> : <button type="button" className="btn btn-sm" style={{ height: 40 }}>Generează QR pentru jurat</button>}
      </PageHead>

      <div className="approve-layout">
        <section aria-label="Coadă" className="queue stack-sm">
          {items.map((q, k) => (
            <button key={q.clipId} type="button" className="queue-item" aria-pressed={k === sel} onClick={() => { setSel(k); setError(null); }}>
              <span className="queue-thumb" style={{ background: q.thumb }} />
              <span className="stack-sm" style={{ gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{q.title}</span>
                <span className="c-muted" style={{ fontSize: 12 }}>{q.hook}</span>
                <span className={`pill pill-mono pill-plain ${STATE[q.state].cls}`} style={{ alignSelf: "flex-start" }}>{STATE[q.state].label}</span>
              </span>
            </button>
          ))}
        </section>

        <section aria-label="Preview" className="approve-preview">
          <div className="phone" style={{ background: cur.thumb }}>
            <ClipVideo src={cur.video} />
            <div className="phone-sheen" />
            <div className="phone-tag">9:16 · 17 s · {cur.wm}</div>
            <div className="phone-text">{cur.overlay}</div>
            <div className="player">
              <button type="button" className="play" aria-label="Redă clipul"><PlayIcon /></button>
              <div className="progress"><span /></div>
              <span className="mono" style={{ fontSize: 11, color: "var(--fg-2)" }}>0:06 / 0:17</span>
            </div>
          </div>
        </section>

        <section aria-label="Detalii" className="approve-details stack" style={{ minWidth: 0 }}>
          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label c-accent" style={{ fontSize: 11 }}>{cur.kind}</div>
            <div className="display" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>{cur.title}</div>
            <div style={{ fontSize: 14, color: "#B4B4BE", lineHeight: 1.55 }}>{cur.desc}</div>
            <div className="grid-3 keep">
              <Tile k="Hook" v={cur.range} size={13} />
              <Tile k="Cost" v={cur.cost} size={13} />
              <Tile k="Platforme" v={<span style={{ fontFamily: "var(--font-body)" }}>TikTok, Reels</span>} size={13} />
            </div>
            <div className="sub">{cur.tags}</div>
          </div>

          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label">Comentarii</div>
            <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
              <span className="avatar" style={{ width: 28, height: 28, background: "#3A2218", color: "#FFC6A8", fontSize: 11 }}>IR</span>
              <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--fg-2)" }}>
                <span style={{ fontWeight: 600 }}>Ioana R.</span> <span style={{ color: "var(--muted-2)" }}>· manager</span><br />
                Primul vers intră perfect pe beat. Ok din partea mea.
              </div>
            </div>
            <label htmlFor="cm2" className="sr-only">Comentariu</label>
            <textarea id="cm2" rows={2} className="textarea" placeholder="Scrie un comentariu…" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>

          {cur.state === "pending" ? (
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
              <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.6 }} onClick={() => decide("approved")}>Aprobă și programează</button>
            </div>
          ) : (
            <div className={`decision ${cur.state === "approved" ? "decision-ok" : "decision-no"}`}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>
                {cur.state === "approved" ? "Aprobat · intră în coada Buffer, vineri 19:00" : "Respins · revine în DRAFT cu comentariul"}
              </span>
              <button type="button" className="btn btn-sm" style={{ height: 40 }} onClick={() => decide("pending")}>Anulează</button>
            </div>
          )}
          {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}
          <div style={{ fontSize: 12, color: "var(--muted-2)" }}>
            Decizia intră în <Link href="/journal">jurnalul de aprobări</Link>, cu ora, persoana și link-ul folosit.
          </div>
        </section>
      </div>
    </>
  );
}
