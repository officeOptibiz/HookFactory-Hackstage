"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { campaignThumb, ClipThumb } from "@/components/ClipThumb";
import { ShareLink } from "@/components/ShareLink";
import { PageHead, Tile } from "@/components/ui";
import type { CampaignReviewItem } from "@/lib/campaign-review";
import type { ReviewState } from "@/lib/view";

const STATE: Record<ReviewState, { label: string; cls: string }> = {
  pending: { label: "PENDING", cls: "pill-amber" },
  approved: { label: "APPROVED", cls: "pill-green" },
  rejected: { label: "REJECTED", cls: "pill-red" },
};
const ACTION: Record<ReviewState, string> = { approved: "APPROVE", rejected: "REJECT", pending: "UNDO" };

type QueueCampaign = { id: string; title: string; pending: number };

export async function sendCampaignDecision(input: { assetId: string; state: ReviewState; comment?: string; token?: string }) {
  const res = await fetch("/api/campaign-approvals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: input.token ?? "desk-session", asset_id: input.assetId, action: ACTION[input.state], comment: input.comment || null }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || res.statusText);
}

/** Aprobări pentru video-urile campaniilor: aceeași logică și același jurnal ca la clipurile pieselor. */
export function CampaignApprovalDesk({ campaigns, initial, focus }: { campaigns: QueueCampaign[]; initial: CampaignReviewItem[]; focus: string | null }) {
  const [items, setItems] = useState(initial);
  useEffect(() => setItems(initial), [initial]);
  const [cmpId, setCmpId] = useState<string | null>(
    () => campaigns.find((c) => c.id === focus)?.id ?? campaigns.find((c) => c.pending > 0)?.id ?? campaigns[0]?.id ?? null,
  );
  const shown = items.filter((i) => i.campaignId === cmpId);
  const [selId, setSelId] = useState<string | null>(null);
  const cur = shown.find((i) => i.assetId === selId) ?? shown[0];
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = shown.filter((i) => i.state === "pending").length;
  const cmp = campaigns.find((c) => c.id === cmpId);

  async function decide(next: ReviewState) {
    const id = cur.assetId;
    const prev = cur.state;
    setError(null);
    setItems((xs) => xs.map((x) => (x.assetId === id ? { ...x, state: next } : x)));
    try {
      await sendCampaignDecision({ assetId: id, state: next, comment });
    } catch (e) {
      setItems((xs) => xs.map((x) => (x.assetId === id ? { ...x, state: prev } : x)));
      setError(e instanceof Error ? e.message : "Nu s-a putut salva decizia");
    }
  }

  if (!cur || !cmp) {
    return (
      <>
        <PageHead crumb="Aprobări · campanii" title="Aprobări" />
        <div className="card" style={{ padding: 24 }}>
          Niciun video de campanie trimis spre aprobare încă. Video-urile generate în <Link href="/campaigns">Campanii</Link> apar aici în starea PENDING_APPROVAL.
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead crumb={<><Link href={`/campaigns/${cmp.id}`}>{cmp.title}</Link> · campanie trimisă spre aprobare</>} title="Aprobări">
        <span className="pill mono" style={{ borderColor: "#4A3A1C", color: "var(--amber)", background: "transparent", padding: "6px 10px", borderRadius: 8 }}>{pending} în așteptare</span>
        <ShareLink key={cmp.id} trackId={null} campaignId={cmp.id} label={`Link de aprobare pentru jurat · ${cmp.title}`} className="btn btn-sm" />
      </PageHead>

      {campaigns.length > 1 ? (
        <div className="row" role="tablist" aria-label="Campania" style={{ gap: 6, flexWrap: "wrap", marginTop: -8 }}>
          {campaigns.map((c) => (
            <button key={c.id} type="button" role="tab" className="tab" aria-selected={c.id === cmpId} aria-pressed={c.id === cmpId}
              onClick={() => { setCmpId(c.id); setSelId(null); setError(null); }}>
              {c.title}{c.pending ? ` · ${c.pending}` : ""}
            </button>
          ))}
        </div>
      ) : null}

      <div className="approve-layout">
        <section aria-label="Coadă" className="queue stack-sm">
          {shown.map((q, k) => (
            <button key={q.assetId} type="button" className="queue-item" aria-pressed={q.assetId === cur.assetId} onClick={() => { setSelId(q.assetId); setError(null); setComment(""); }}>
              <span className="queue-thumb" style={{ background: "#000", overflow: "hidden", position: "relative" }}>
                {q.video ? <ClipThumb video={q.video} thumb={campaignThumb(q.assetId)} /> : null}
              </span>
              <span className="stack-sm" style={{ gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>Video {shown.length - k}</span>
                <span className="c-muted" style={{ fontSize: 12 }}>{q.created} · {q.duration}</span>
                <span className={`pill pill-mono pill-plain ${STATE[q.state].cls}`} style={{ alignSelf: "flex-start" }}>{STATE[q.state].label}</span>
              </span>
            </button>
          ))}
        </section>

        <section aria-label="Preview" className="approve-preview">
          <div className="phone" style={{ background: "#000" }}>
            {cur.video ? <video key={cur.assetId} src={cur.video} poster={campaignThumb(cur.assetId)} controls playsInline preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", zIndex: 3 }} /> : null}
            <div className="phone-tag" style={{ zIndex: 4 }}>{cur.ratio} · {cur.duration} · {cur.resolution}</div>
          </div>
        </section>

        <section aria-label="Detalii" className="approve-details stack" style={{ minWidth: 0 }}>
          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label c-accent" style={{ fontSize: 11 }}>Campanie · Kling 4.0</div>
            <div className="display" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>{cur.campaign}</div>
            <div style={{ fontSize: 14, color: "#B4B4BE", lineHeight: 1.55 }}>{cur.summary ?? cur.prompt}</div>
            <div className="grid-3 keep">
              <Tile k="Artist" v={<span style={{ fontFamily: "var(--font-body)" }}>{cur.artist}</span>} size={13} />
              <Tile k="Produs" v={<span style={{ fontFamily: "var(--font-body)" }}>{[cur.brand, cur.product].filter(Boolean).join(" · ")}</span>} size={13} />
            </div>
          </div>

          <div className="card stack" style={{ padding: 20, gap: 12 }}>
            <div className="label">Comentariu</div>
            <div style={{ fontSize: 12, color: "#E2CCFF" }}>Video generat integral cu AI (Kling 4.0): în Buffer pleacă doar pe canalele unde se pune eticheta „generat cu AI” (YouTube, Instagram).</div>
            <label htmlFor="cmc" className="sr-only">Comentariu</label>
            <textarea id="cmc" rows={2} className="textarea" placeholder="ex: produsul trebuie să se vadă mai clar, final mai lung pe logo…" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>

          {cur.state === "pending" ? (
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="btn btn-lg btn-danger" style={{ flex: 1 }} onClick={() => decide("rejected")}>Respinge</button>
              <button type="button" className="btn btn-lg btn-primary" style={{ flex: 1.6 }} onClick={() => decide("approved")}>Aprobă și programează</button>
            </div>
          ) : (
            <div className={`decision ${cur.state === "approved" ? "decision-ok" : "decision-no"}`}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>
                {cur.state === "approved" ? <>Aprobat · gata de publicare în <Link href="/buffer">Coada Buffer</Link></> : "Respins · cu comentariul în jurnal"}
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
