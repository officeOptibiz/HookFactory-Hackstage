import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { PageHead } from "@/components/ui";
import { listCampaigns } from "@/lib/campaigns";
import { dataMode } from "@/lib/env";
import { StatusPill } from "./StatusPill";

export const metadata: Metadata = { title: "Campanii" };
export const dynamic = "force-dynamic";

export default async function CampaignsPage() {
  const campaigns = await listCampaigns();
  const pending = campaigns.reduce((n, c) => n + c.pending_count, 0);

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb="Artist × brand" title="Campanii">
        <Link href="/approvals?tip=campanii" className="btn">
          Aprobări{pending ? <span className="pill pill-mono pill-amber" style={{ marginLeft: 8 }}>{pending}</span> : null}
        </Link>
        <Link href="/campaigns/new" className="btn btn-primary btn-glow">
          <Icon d="M12 5v14M5 12h14" /> Creează campanie nouă
        </Link>
      </PageHead>

      {dataMode === "mock" ? (
        <div className="card body-text">Campaniile au nevoie de Supabase configurat.</div>
      ) : campaigns.length === 0 ? (
        <section className="card stack" style={{ padding: 32, gap: 10, alignItems: "flex-start" }}>
          <span className="pill pill-violet">Nou</span>
          <h2 className="h2">Prima ta campanie</h2>
          <div className="body-text" style={{ maxWidth: 560 }}>
            Pune laolaltă poze profesionale cu artistul, produsul promovat și (opțional) logo-ul brandului. Descrii în câteva rânduri cum
            vrei să arate campania, iar noi pregătim materialele.
          </div>
          <Link href="/campaigns/new" className="btn btn-primary">Creează campanie nouă</Link>
        </section>
      ) : (
        <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" }}>
          {campaigns.map((c) => (
            <Link key={c.id} href={`/campaigns/${c.id}`} className="cmp-card">
              <div className="cmp-cover">{c.cover ? <img src={c.cover} alt="" /> : null}</div>
              <div className="row-between" style={{ flexWrap: "nowrap" }}>
                <span className="display" style={{ fontWeight: 600, fontSize: 16, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                <StatusPill status={c.status} />
              </div>
              <div className="sub">
                {c.artist_name ?? "Fără artist"} × {c.brand_name || c.product_name}
              </div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <span className="pill pill-mono">{c.photo_count} poze artist</span>
                <span className="pill pill-mono">{c.product_count} produs</span>
                {c.has_logo ? <span className="pill pill-mono">logo</span> : null}
                <span className="pill pill-mono">{c.aspect_ratio}</span>
                {c.pending_count ? <span className="pill pill-mono pill-amber">{c.pending_count} de aprobat</span> : null}
                {c.approved_count ? <span className="pill pill-mono pill-green">{c.approved_count} aprobat</span> : null}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
