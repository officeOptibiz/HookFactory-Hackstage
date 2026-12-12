"use client";

import { useState } from "react";
import { Logo, PlayIcon } from "@/components/Icon";
import { ClipVideo } from "@/components/ClipVideo";
import { sendDecision } from "@/lib/client-api";
import type { MobileReview, ReviewState } from "@/lib/demo";

export function MobileApprove({ token, review }: { token: string; review: MobileReview }) {
  const [s, setS] = useState<ReviewState>(review.state ?? "pending");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function decide(next: ReviewState) {
    const prev = s;
    setS(next);
    setError(null);
    try {
      await sendDecision({ clipId: review.clipId, state: next, comment, token });
    } catch (e) {
      setS(prev);
      setError(e instanceof Error ? e.message : "Nu s-a putut salva decizia");
    }
  }

  const ok = s === "approved";
  return (
    <div className="mobile-page">
      <div className="row-between" style={{ flexWrap: "nowrap" }}>
        <div className="row" style={{ gap: 8 }}>
          <Logo size={26} />
          <span className="display" style={{ fontWeight: 700, fontSize: 15 }}>Hook Factory</span>
        </div>
        <span className="pill mono" style={{ fontSize: 11, color: "var(--amber)", borderColor: "#4A3A1C", background: "transparent" }}>link expiră {review.expires}</span>
      </div>

      <div>
        <div className="c-muted" style={{ fontSize: 12 }}>{review.position} · {review.track}</div>
        <h1 className="display" style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" }}>{review.title}</h1>
      </div>

      <div className="phone" style={{ background: "#15131F", border: "1px solid var(--line-2)", borderRadius: 16, aspectRatio: "auto", height: "min(52vh, 440px)", minHeight: 340 }}>
        <div style={{ position: "absolute", inset: 0, background: "radial-gradient(120% 70% at 30% 20%, #2B2350 0%, #15131F 55%, #0B0B10 100%)" }} />
        <ClipVideo src={review.video} />
        <div style={{ position: "absolute", left: -40, top: 60, width: 220, height: 220, borderRadius: "50%", border: "1px solid #3B3270" }} />
        <div style={{ position: "absolute", right: -60, top: 150, width: 260, height: 260, borderRadius: "50%", border: "1px solid #2F2860" }} />
        <div className="phone-tag" style={{ fontSize: 10, color: "#B9B3E0" }}>9:16 · {review.duration} · watermark {review.wm}</div>
        <div className="phone-text" style={{ fontSize: 28 }}>
          {review.overlay ? <span style={{ whiteSpace: "pre-line" }}>{review.overlay}</span> : <><span>Ține-mă </span><span className="c-accent">aproape</span><br /><span style={{ color: "#6E6A86" }}>până se aprind luminile</span></>}
        </div>
        <div className="player">
          <button type="button" className="play" aria-label="Redă clipul"><PlayIcon /></button>
          <div className="progress"><span /></div>
          <span className="mono" style={{ fontSize: 11, color: "var(--fg-2)" }}>0:06</span>
        </div>
      </div>

      <div className="wrap" style={{ gap: 6 }}>
        {review.tags.map((t) => <span key={t} className="pill pill-plain">{t}</span>)}
        <span className="pill pill-plain mono">{review.cost}</span>
      </div>

      {s === "pending" ? (
        <>
          <label htmlFor="cm" className="c-muted" style={{ fontSize: 12, marginBottom: -8 }}>Comentariu (opțional)</label>
          <textarea id="cm" rows={2} className="textarea" style={{ background: "var(--card)" }} placeholder="ex: scoate ultimul vers" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row" style={{ gap: 10, marginTop: "auto" }}>
            <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
            <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.4 }} onClick={() => decide("approved")}>Aprobă</button>
          </div>
        </>
      ) : (
        <div className={`stack-sm ${ok ? "decision-ok" : "decision-no"}`} style={{ marginTop: "auto", padding: 16, borderRadius: 14, gap: 6 }}>
          <div className="display" style={{ fontSize: 17, fontWeight: 600 }}>{ok ? "Aprobat · programat în Buffer" : "Respins"}</div>
          <div style={{ fontSize: 13, color: "var(--fg-3)", lineHeight: 1.45 }}>
            {ok
              ? "Clipul intră în coada Buffer pentru vineri, 19:00. Link-ul temporar e doar pentru clip, nu pentru piesă."
              : "Clipul revine în DRAFT cu comentariul tău. Echipa primește notificare."}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-sm" style={{ height: 44 }} onClick={() => decide("pending")}>Anulează</button>
            {review.pendingLeft && review.pendingLeft > 1 ? (
              <button type="button" className="btn btn-sm btn-primary" style={{ height: 44 }} onClick={() => window.location.reload()}>Următorul clip →</button>
            ) : null}
          </div>
        </div>
      )}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}

      <div style={{ fontSize: 11, color: "var(--muted-2)", textAlign: "center" }}>Acțiunea ta intră în jurnalul de aprobări · semnat ca {review.signedAs}</div>
    </div>
  );
}
