"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ClipVideo } from "@/components/ClipVideo";
import { ReviseButton } from "@/components/ReviseButton";
import { ShareLink } from "@/components/ShareLink";
import { PageHead, Tile } from "@/components/ui";
import { sendDecision } from "@/lib/client-api";
import type { ReviewItem, ReviewState } from "@/lib/view";

const STATE: Record<ReviewState, { label: string; cls: string }> = {
  pending: { label: "PENDING", cls: "pill-amber" },
  approved: { label: "APPROVED", cls: "pill-green" },
  rejected: { label: "REJECTED", cls: "pill-red" },
};

type QueueTrack = { id: string; title: string; pending: number };

export function ApprovalDesk({ tracks, initial }: { tracks: QueueTrack[]; initial: ReviewItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  // A revision adds a clip server-side: take the fresh queue after router.refresh().
  useEffect(() => setItems(initial), [initial]);
  // The queue is per track: the jury link covers one track, so the desk shows one track at a time.
  const [trackId, setTrackId] = useState<string | null>(() => tracks.find((t) => t.pending > 0)?.id ?? tracks[0]?.id ?? null);
  const shown = items.filter((i) => i.trackId === trackId);
  const [selId, setSelId] = useState<string | null>(null);
  const cur = shown.find((i) => i.clipId === selId) ?? shown[0];
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = shown.filter((i) => i.state === "pending").length;
  const track = tracks.find((t) => t.id === trackId);

  async function decide(next: ReviewState) {
    const id = cur.clipId;
    const prev = cur.state;
    setError(null);
    setItems((xs) => xs.map((x) => (x.clipId === id ? { ...x, state: next } : x)));
    try {
      await sendDecision({ clipId: id, state: next, comment });
      // comment kept: "Refă cu comentariul" can still use it after Respinge / Aprobă
    } catch (e) {
      setItems((xs) => xs.map((x) => (x.clipId === id ? { ...x, state: prev } : x)));
      setError(e instanceof Error ? e.message : "Nu s-a putut salva decizia");
    }
  }

  if (!cur || !track) {
    return (
      <>
        <PageHead crumb="Aprobări" title="Aprobări" />
        <div className="card" style={{ padding: 24 }}>Niciun clip trimis spre aprobare încă. Clipurile randate apar aici în starea PENDING_APPROVAL.</div>
      </>
    );
  }

  return (
    <>
      <PageHead crumb={<><Link href={`/tracks/${track.id}`}>{track.title}</Link> · trimise spre aprobare</>} title="Aprobări">
        <span className="pill mono" style={{ borderColor: "#4A3A1C", color: "var(--amber)", background: "transparent", padding: "6px 10px", borderRadius: 8 }}>{pending} în așteptare</span>
        <ShareLink key={track.id} trackId={track.id} label={`Link de aprobare pentru jurat · ${track.title}`} className="btn btn-sm" />
      </PageHead>

      {tracks.length > 1 ? (
        <div className="row" role="tablist" aria-label="Piesa" style={{ gap: 6, flexWrap: "wrap", marginTop: -8 }}>
          {tracks.map((t) => (
            <button key={t.id} type="button" role="tab" className="tab" aria-selected={t.id === trackId} aria-pressed={t.id === trackId}
              onClick={() => { setTrackId(t.id); setSelId(null); setError(null); }}>
              {t.title}{t.pending ? ` · ${t.pending}` : ""}
            </button>
          ))}
        </div>
      ) : null}

      <div className="approve-layout">
        <section aria-label="Coadă" className="queue stack-sm">
          {shown.map((q) => (
            <button key={q.clipId} type="button" className="queue-item" aria-pressed={q.clipId === cur.clipId} onClick={() => { setSelId(q.clipId); setError(null); setComment(""); }}>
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
            <div className="phone-tag" style={{ zIndex: 4 }}>9:16 · {cur.duration} · {cur.wm}</div>
            <div className="phone-text">{cur.overlay}</div>
          </div>
        </section>

        <section aria-label="Detalii" className="approve-details stack" style={{ minWidth: 0 }}>
          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label c-accent" style={{ fontSize: 11 }}>{cur.kind}</div>
            <div className="display" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>{cur.title}</div>
            <div style={{ fontSize: 14, color: "#B4B4BE", lineHeight: 1.55 }}>{cur.desc}</div>
            <div className="grid-3 keep">
              <Tile k="Hook" v={cur.range} size={13} />
              <Tile k="Platforme" v={<span style={{ fontFamily: "var(--font-body)" }}>TikTok, Reels</span>} size={13} />
            </div>
            <div className="sub">{cur.tags}</div>
          </div>

          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label">Comentariu</div>
            {cur.revisionOf ? (
              <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--fg-2)" }}>
                Versiune refăcută din <span className="mono">{cur.revisionOf}</span> după comentariul „{cur.feedback}”.
                {cur.revisionNote ? <div className="c-muted">{cur.revisionNote}</div> : null}
              </div>
            ) : null}
            {cur.look ? <div className="c-muted" style={{ fontSize: 12 }}>Aspect: {cur.look}</div> : null}
            {cur.ai ? <div style={{ fontSize: 12, color: "#E2CCFF" }}>Conținut generat cu AI (cadre AI){cur.cost ? ` · cost estimat ${cur.cost}` : ""} · nu pleacă automat în Buffer, se postează manual cu eticheta AI.</div> : null}
            <label htmlFor="cm2" className="sr-only">Comentariu</label>
            <textarea id="cm2" rows={2} className="textarea" placeholder="ex: text mai mare, fără versuri, scoate ultimul vers…" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>

          {cur.state === "pending" ? (
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
              <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.6 }} onClick={() => decide("approved")}>Aprobă și programează</button>
            </div>
          ) : (
            <div className={`decision ${cur.state === "approved" ? "decision-ok" : "decision-no"}`}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>
                {cur.state === "approved" ? "Aprobat · gata de publicare" : "Respins · revine în DRAFT cu comentariul"}
              </span>
              <button type="button" className="btn btn-sm" style={{ height: 40 }} onClick={() => decide("pending")}>Anulează</button>
            </div>
          )}
          <ReviseButton key={cur.clipId} clipId={cur.clipId} feedback={comment} className="btn btn-lg" style={{ width: "100%" }}
            onDone={(r) => { if (r.changed) { setComment(""); router.refresh(); } }} />
          {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}
          <div style={{ fontSize: 12, color: "var(--muted-2)" }}>
            Decizia intră în <Link href="/journal">jurnalul de aprobări</Link>, cu ora, persoana și link-ul folosit.
          </div>
        </section>
      </div>
    </>
  );
}
