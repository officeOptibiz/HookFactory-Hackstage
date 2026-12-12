import type { Metadata } from "next";
import { getReviewQueue } from "@/lib/data";
import { dataMode } from "@/lib/env";
import { ApprovalDesk } from "./ApprovalDesk";

export const metadata: Metadata = { title: "Aprobări" };

export default async function ApprovalsPage() {
  const { track, trackId, items } = await getReviewQueue();
  return <ApprovalDesk track={track} trackId={trackId} live={dataMode === "live"} initial={items} />;
}
