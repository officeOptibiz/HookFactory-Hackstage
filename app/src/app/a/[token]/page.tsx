import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getMobileReview } from "@/lib/data";
import { MobileApprove } from "./MobileApprove";

export const metadata: Metadata = { title: "Aprobare clip", robots: { index: false, follow: false } };

export default async function MagicLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const review = await getMobileReview(token);
  if (!review) notFound();
  return <MobileApprove token={token} review={review} />;
}
