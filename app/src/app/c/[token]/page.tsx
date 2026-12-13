import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCampaignMobileReview } from "@/lib/campaign-review";
import { MobileCampaignApprove } from "./MobileCampaignApprove";

export const metadata: Metadata = { title: "Aprobare campanie", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function CampaignLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const review = await getCampaignMobileReview(token);
  if (!review) notFound();
  return <MobileCampaignApprove token={token} review={review} />;
}
