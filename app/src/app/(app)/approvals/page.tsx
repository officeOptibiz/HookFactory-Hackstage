import type { Metadata } from "next";
import Link from "next/link";
import { getCampaignReviewQueue } from "@/lib/campaign-review";
import { getReviewQueue } from "@/lib/data";
import { ApprovalDesk } from "./ApprovalDesk";
import { CampaignApprovalDesk } from "./CampaignApprovalDesk";

export const metadata: Metadata = { title: "Aprobări" };
export const dynamic = "force-dynamic";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ tip?: string; campanie?: string }> }) {
  const { tip, campanie } = await searchParams;
  const [clips, campaigns] = await Promise.all([getReviewQueue(), getCampaignReviewQueue()]);
  const clipPending = clips.tracks.reduce((n, t) => n + t.pending, 0);
  const cmpPending = campaigns.campaigns.reduce((n, t) => n + t.pending, 0);
  // Implicit: piese; dacă nu e nimic de aprobat la piese dar e la campanii, deschide campaniile.
  const showCampaigns = tip === "campanii" || (tip !== "piese" && !clipPending && cmpPending > 0);
  return (
    <>
      <div className="row" role="tablist" aria-label="Ce aprobi" style={{ gap: 6 }}>
        <Link href="/approvals?tip=piese" role="tab" className="tab" aria-selected={!showCampaigns} aria-pressed={!showCampaigns}>Piese{clipPending ? ` · ${clipPending}` : ""}</Link>
        <Link href="/approvals?tip=campanii" role="tab" className="tab" aria-selected={showCampaigns} aria-pressed={showCampaigns}>Campanii{cmpPending ? ` · ${cmpPending}` : ""}</Link>
      </div>
      {showCampaigns ? (
        <CampaignApprovalDesk campaigns={campaigns.campaigns} initial={campaigns.items} focus={campanie ?? null} />
      ) : (
        <ApprovalDesk tracks={clips.tracks} initial={clips.items} />
      )}
    </>
  );
}
