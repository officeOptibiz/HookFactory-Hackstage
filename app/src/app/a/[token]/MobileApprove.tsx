"use client";

import { useState } from "react";
import { Logo } from "@/components/Icon";
import { ClipVideo } from "@/components/ClipVideo";
import { ReviseButton } from "@/components/ReviseButton";
import { sendDecision } from "@/lib/client-api";
import type { MobileReview, ReviewState } from "@/lib/view";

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

      {/* Exact 9:16 frame: as tall as the screen allows, width follows, so nothing is cropped. */}
      <div className="phone mobile-clip">
        <div style={{ position: "absolute", inset: 0, background: "radial-gradient(120% 70% at 30% 20%, #2B2350 0%, #15131F 55%, #0B0B10 100%)" }} />
        {review.overlay ? <div className="phone-text" style={{ fontSize: 24 }}>{review.overlay}</div> : null}
        <ClipVideo src={review.video} />
        <div className="phone-tag" style={{ fontSize: 10, color: "#B9B3E0", zIndex: 4 }}>9:16 · {review.duration} · watermark {review.wm}</div>
      </div>

      <div className="wrap" style={{ gap: 6 }}>
        {review.tags.map((t) => <span key={t} className="pill pill-plain">{t}</span>)}
      </div>

      {s === "pending" ? (
        <>
          <label htmlFor="cm" className="c-muted" style={{ fontSize: 12, marginBottom: -8 }}>Comentariu (opțional · cu el poți cere o versiune refăcută)</label>
          <textarea id="cm" rows={2} className="textarea" style={{ background: "var(--card)" }} placeholder="ex: scoate ultimul vers, text mai mare, fără versuri" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row" style={{ gap: 10, marginTop: "auto" }}>
            <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
            <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.4 }} onClick={() => decide("approved")}>Aprobă</button>
          </div>
          <ReviseButton clipId={review.clipId} feedback={comment} token={token} className="btn btn-lg" style={{ width: "100%" }} />
        </>
      ) : (
        <div className={`stack-sm ${ok ? "decision-ok" : "decision-no"}`} style={{ marginTop: "auto", padding: 16, borderRadius: 14, gap: 6 }}>
          <div className="display" style={{ fontSize: 17, fontWeight: 600 }}>{ok ? "Aprobat" : "Respins"}</div>
          <div style={{ fontSize: 13, color: "var(--fg-3)", lineHeight: 1.45 }}>
            {ok
              ? "Decizia a fost înregistrată. Link-ul temporar e doar pentru clipuri, nu pentru piesă."
              : "Clipul revine în DRAFT cu comentariul tău. Echipa primește notificare."}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-sm" style={{ height: 44 }} onClick={() => decide("pending")}>Anulează</button>
            {review.pendingLeft && review.pendingLeft > 1 ? (
              <button type="button" className="btn btn-sm btn-primary" style={{ height: 44 }} onClick={() => window.location.reload()}>Următorul clip →</button>
            ) : null}
          </div>
          {comment.trim().length >= 2 ? (
            <ReviseButton clipId={review.clipId} feedback={comment} token={token} className="btn btn-sm" style={{ height: 44, width: "100%" }} />
          ) : null}
        </div>
      )}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}

      <div style={{ fontSize: 11, color: "var(--muted-2)", textAlign: "center" }}>Acțiunea ta intră în jurnalul de aprobări · semnat ca {review.signedAs}</div>
    </div>
  );
}
