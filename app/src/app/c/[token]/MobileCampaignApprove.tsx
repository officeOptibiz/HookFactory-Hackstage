"use client";

import { useState } from "react";
import { thumbOf } from "@/components/ClipThumb";
import { Logo } from "@/components/Icon";
import { sendCampaignDecision } from "@/app/(app)/approvals/CampaignApprovalDesk";
import type { CampaignMobileReview } from "@/lib/campaign-review";
import type { ReviewState } from "@/lib/view";

export function MobileCampaignApprove({ token, review }: { token: string; review: CampaignMobileReview }) {
  const [s, setS] = useState<ReviewState>(review.state);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function decide(next: ReviewState) {
    const prev = s;
    setS(next);
    setError(null);
    try {
      await sendCampaignDecision({ assetId: review.assetId, state: next, comment, token });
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
        <div className="c-muted" style={{ fontSize: 12 }}>{review.position} · campanie</div>
        <h1 className="display" style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" }}>{review.campaign}</h1>
        {review.title ? <div className="c-muted" style={{ fontSize: 13, marginTop: 4 }}>{review.title}</div> : null}
      </div>

      <div className="phone mobile-clip" style={{ background: "#000" }}>
        <video src={review.video} poster={thumbOf(review.video)} controls playsInline preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", zIndex: 3 }} />
        <div className="phone-tag" style={{ fontSize: 10, color: "#B9B3E0", zIndex: 4 }}>{review.ratio} · {review.duration} · generat cu AI</div>
      </div>

      {s === "pending" ? (
        <>
          <label htmlFor="cm" className="c-muted" style={{ fontSize: 12, marginBottom: -8 }}>Comentariu (opțional)</label>
          <textarea id="cm" rows={2} className="textarea" style={{ background: "var(--card)" }} placeholder="ex: produsul să se vadă mai clar" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row" style={{ gap: 10, marginTop: "auto" }}>
            <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
            <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.4 }} onClick={() => decide("approved")}>Aprobă</button>
          </div>
        </>
      ) : (
        <div className={`stack-sm ${ok ? "decision-ok" : "decision-no"}`} style={{ marginTop: "auto", padding: 16, borderRadius: 14, gap: 6 }}>
          <div className="display" style={{ fontSize: 17, fontWeight: 600 }}>{ok ? "Aprobat" : "Respins"}</div>
          <div style={{ fontSize: 13, color: "var(--fg-3)", lineHeight: 1.45 }}>
            {ok ? "Decizia a fost înregistrată. Link-ul temporar e doar pentru video-urile acestei campanii." : "Decizia și comentariul tău au fost înregistrate în jurnal."}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-sm" style={{ height: 44 }} onClick={() => decide("pending")}>Anulează</button>
            {review.pendingLeft > 1 ? (
              <button type="button" className="btn btn-sm btn-primary" style={{ height: 44 }} onClick={() => window.location.reload()}>Următorul video →</button>
            ) : null}
          </div>
        </div>
      )}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}

      <div style={{ fontSize: 11, color: "var(--muted-2)", textAlign: "center" }}>Acțiunea ta intră în jurnalul de aprobări · semnat ca {review.signedAs}</div>
    </div>
  );
}
