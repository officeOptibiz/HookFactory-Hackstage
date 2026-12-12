import type { Metadata } from "next";
import { getReviewQueue } from "@/lib/data";
import { ApprovalDesk } from "./ApprovalDesk";

export const metadata: Metadata = { title: "Aprobări" };

export default async function ApprovalsPage() {
  const { track, items } = await getReviewQueue();
  return <ApprovalDesk track={track} initial={items} />;
}
