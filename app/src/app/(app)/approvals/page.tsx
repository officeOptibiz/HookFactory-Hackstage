import type { Metadata } from "next";
import { getReviewQueue } from "@/lib/data";
import { ApprovalDesk } from "./ApprovalDesk";

export const metadata: Metadata = { title: "Aprobări" };

export default async function ApprovalsPage() {
  const { tracks, items } = await getReviewQueue();
  return <ApprovalDesk tracks={tracks} initial={items} />;
}
