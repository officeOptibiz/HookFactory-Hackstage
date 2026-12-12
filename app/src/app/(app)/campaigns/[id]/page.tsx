import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHead } from "@/components/ui";
import { getCampaign } from "@/lib/campaigns";
import { StatusPill } from "../StatusPill";
import { DeleteCampaign } from "./DeleteCampaign";

export const metadata: Metadata = { title: "Campanie" };
export const dynamic = "force-dynamic";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCampaign(id);
  if (!c) notFound();
  const products = c.assets.filter((a) => a.kind === "product");
  const logo = c.assets.find((a) => a.kind === "logo");
  const outputs = c.assets.filter((a) => a.kind === "output");

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb={<Link href="/campaigns">Campanii</Link>} title={c.name}>
        <StatusPill status={c.status} />
        <DeleteCampaign id={c.id} />
      </PageHead>

      <div className="cmp-layout">
        <div className="stack" style={{ gap: 16 }}>
          <section className="card stack">
            <div className="row-between">
              <h2 className="h3">Artist · {c.artist_name ?? "—"}</h2>
              <span className="sub">{c.photos.length} poze</span>
            </div>
            <div className="photo-grid">
              {c.photos.map((p) => (
                <div key={p.id} className="photo-tile" aria-pressed="true">{p.url ? <img src={p.url} alt="" /> : null}</div>
              ))}
            </div>
          </section>

          <section className="card stack">
            <h2 className="h3">Produs · {c.product_name}</h2>
            {c.product_description ? <div className="body-text">{c.product_description}</div> : null}
            <div className="photo-grid">
              {products.map((p) => (
                <div key={p.id} className="photo-tile" aria-pressed="true" style={{ aspectRatio: "1" }}>
                  {p.url ? <img src={p.url} alt="" style={{ objectFit: "contain", background: "#fff1" }} /> : null}
                </div>
              ))}
            </div>
          </section>

          <section className="card stack">
            <h2 className="h3">Prompt</h2>
            <div className="body-text" style={{ whiteSpace: "pre-wrap" }}>{c.prompt}</div>
          </section>

          <section className="card stack">
            <h2 className="h3">Rezultate</h2>
            {outputs.length ? (
              <div className="photo-grid">
                {outputs.map((o) => <div key={o.id} className="photo-tile" aria-pressed="true">{o.url ? <img src={o.url} alt="" /> : null}</div>)}
              </div>
            ) : (
              <div className="sub">Încă nimic generat. Generarea se leagă în pasul următor.</div>
            )}
          </section>
        </div>

        <aside className="card stack cmp-aside">
          <div className="label">Brand</div>
          <div className="row" style={{ gap: 12 }}>
            <div className="logo-box" style={{ width: 72, height: 72, cursor: "default" }}>
              {logo?.url ? <img src={logo.url} alt="Logo" /> : <span>—</span>}
            </div>
            <span style={{ fontWeight: 500 }}>{c.brand_name || "Fără brand"}</span>
          </div>
          <div className="divided stack-sm sub">
            <div>Format: <span className="mono" style={{ color: "var(--fg-3)" }}>{c.aspect_ratio}</span></div>
            <div>Creată: <span className="mono" style={{ color: "var(--fg-3)" }}>{new Date(c.created_at).toLocaleString("ro-RO")}</span></div>
            <div>ID: <span className="mono" style={{ color: "var(--fg-3)" }}>{c.id}</span></div>
          </div>
        </aside>
      </div>
    </div>
  );
}
