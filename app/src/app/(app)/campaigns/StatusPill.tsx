import type { CampaignStatus } from "@/lib/campaigns";

const MAP: Record<CampaignStatus, [string, string]> = {
  DRAFT: ["Ciornă", "pill-grey"],
  QUEUED: ["În coadă", "pill-amber"],
  GENERATING: ["Se generează", "pill-violet"],
  READY: ["Gata", "pill-green"],
  FAILED: ["Eșuat", "pill-red"],
};

export function StatusPill({ status }: { status: CampaignStatus }) {
  const [label, cls] = MAP[status] ?? [status, "pill-grey"];
  return <span className={`pill ${cls}`}>{label}</span>;
}
