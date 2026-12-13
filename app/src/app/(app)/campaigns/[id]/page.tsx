import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHead } from "@/components/ui";
import { getCampaign } from "@/lib/campaigns";
import { StatusPill } from "../StatusPill";
import { DeleteCampaign } from "./DeleteCampaign";
import { VideoPromptPanel } from "./VideoPromptPanel";
import { CampaignVideoPanel } from "./CampaignVideoPanel";
import { VoiceoverPanel } from "./VoiceoverPanel";

export const metadata: Metadata = { title: "Campanie" };

const VIDEO_STATE: Record<string, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: "de aprobat", cls: "pill-amber" },
  APPROVED: { label: "aprobat", cls: "pill-green" },
  REJECTED: { label: "respins", cls: "pill-red" },
  SCHEDULED: { label: "în Buffer", cls: "pill-violet" },
};
export const dynamic = "force-dynamic";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCampaign(id);
  if (!c) notFound();
  const products = c.assets.filter((a) => a.kind === "product");
  const logo = c.assets.find((a) => a.kind === "logo");
  const outputs = c.assets.filter((a) => a.kind === "output").reverse(); // cel mai nou primul
  const error = typeof c.result?.error === "string" ? c.result.error : null;

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb={<Link href="/campaigns">Campanii</Link>} title={c.name}>
        <StatusPill status={c.status} />
        <DeleteCampaign id={c.id} />
      </PageHead>

      <div className="cmp-layout">
        <div className="stack" style={{ gap: 16 }}>
          <Suspense>
            <CampaignVideoPanel id={c.id} status={c.status} error={error} videoUrl={outputs[0]?.url ?? null} poster={outputs[0] ? `/api/campaign-videos/${outputs[0].id}/thumb` : null} canRecover={typeof c.result?.request_id === "string" || typeof c.result?.job_id === "string"} />
          </Suspense>
          {outputs.length ? (
            <VoiceoverPanel
              id={c.id}
              durationS={c.duration_s}
              videos={outputs.map((o, i) => ({
                id: o.id,
                url: o.url,
                label: `Video ${outputs.length - i}${o.storage_key.includes("/output/vo_") ? " (cu voce)" : ""}${i === 0 ? " · cel mai nou" : ""}${o.status ? ` · ${VIDEO_STATE[o.status]?.label ?? o.status}` : ""}`,
              }))}
            />
          ) : null}
          <VideoPromptPanel key={c.video_prompt_at ?? "none"} id={c.id} brief={c.prompt} initial={c.video_prompt} initialMeta={c.video_prompt_meta} />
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
            <div className="row-between">
              <h2 className="h3">Toate video-urile</h2>
              {outputs.length ? <Link className="btn btn-sm" href={`/approvals?tip=campanii&campanie=${c.id}`}>Aprobări →</Link> : null}
            </div>
            {outputs.length ? (
              <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
                {outputs.map((o) => (
                  <div key={o.id} className="stack-sm">
                    {o.url ? <video src={o.url} poster={`/api/campaign-videos/${o.id}/thumb`} controls playsInline preload="metadata" style={{ width: "100%", borderRadius: 10, background: "#000" }} /> : null}
                    <div className="row-between" style={{ gap: 8 }}>
                      {o.status ? <span className={`pill pill-mono pill-plain ${VIDEO_STATE[o.status]?.cls ?? "pill-grey"}`}>{VIDEO_STATE[o.status]?.label ?? o.status}</span> : <span />}
                      {o.url ? <a className="sub" href={o.url} download>Descarcă mp4</a> : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="sub">Încă niciun video generat.</div>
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
            <div>Video: <span className="mono" style={{ color: "var(--fg-3)" }}>{c.aspect_ratio} · {c.duration_s}s · {c.resolution}</span></div>
            <div>Creată: <span className="mono" style={{ color: "var(--fg-3)" }}>{new Date(c.created_at).toLocaleString("ro-RO")}</span></div>
            <div>ID: <span className="mono" style={{ color: "var(--fg-3)" }}>{c.id}</span></div>
          </div>
        </aside>
      </div>
    </div>
  );
}
