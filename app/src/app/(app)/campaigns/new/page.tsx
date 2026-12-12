import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/ui";
import { listArtists } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { CampaignForm } from "./CampaignForm";

export const metadata: Metadata = { title: "Campanie nouă" };
export const dynamic = "force-dynamic";

export default async function NewCampaignPage() {
  const artists = await listArtists();
  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb={<Link href="/campaigns">Campanii</Link>} title="Campanie nouă" />
      {dataMode === "mock" ? <div className="card body-text">Campaniile au nevoie de Supabase configurat.</div> : <CampaignForm artists={artists} />}
    </div>
  );
}
