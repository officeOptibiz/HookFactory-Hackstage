import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ShareLink } from "@/components/ShareLink";
import { PageHead } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { dataMode } from "@/lib/env";
import { HookExplorer } from "./HookExplorer";
import { AssetsPanel } from "./AssetsPanel";
import { RenderButton } from "./RenderButton";
import { TrackActions } from "./TrackActions";

type Props = { params: Promise<{ id: string }> };

const STATUS_NOTE: Record<string, string> = {
  UPLOADED: "Fișierul e în stocarea privată. Pornește analiza ca să găsim hook-urile.",
  ANALYZING: "Worker-ul analizează piesa (voce, versuri, beat). Durează câteva minute.",
  FAILED: "Analiza a eșuat. Verifică worker-ul și încearcă din nou.",
  ANALYZED: "Analiza nu a găsit hook-uri pentru această piesă.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ws = await getWorkspace((await params).id);
  return { title: ws?.title ?? "Piesă" };
}

export default async function WorkspacePage({ params }: Props) {
  const ws = await getWorkspace((await params).id);
  if (!ws) notFound();
  const live = dataMode === "live";

  return (
    <div className="stack main-narrow" style={{ gap: 24 }}>
      <PageHead crumb={ws.crumb} title={ws.title} xl>
        {live ? <ShareLink trackId={ws.trackId} /> : <button type="button" className="btn">Trimite spre aprobare</button>}
        {live && ws.owned ? <TrackActions trackId={ws.trackId} status={ws.status} /> : null}
        {ws.hooks.length && ws.concepts.length ? (
          live && ws.owned
            ? <RenderButton trackId={ws.trackId} label={`Randează ${Math.min(ws.concepts.length, 9)} clipuri`} className="btn btn-primary" />
            : <button type="button" className="btn btn-primary">Randează {ws.concepts.length} clipuri</button>
        ) : null}
      </PageHead>
      <div className="wrap" style={{ gap: 8, marginTop: -12 }}>
        <span className="pill pill-red">● NELANSAT</span>
        <span className="pill">Stocare privată · Supabase</span>
        <span className="pill mono">link semnat expiră în {ws.linkExpires}</span>
        {ws.bpm ? <span className="pill">{ws.duration} · {ws.bpm} BPM</span> : null}
      </div>

      <section aria-label="Pipeline" className="grid-6">
        {ws.steps.map((s) => (
          <div key={s.name} className="card-sm stack-sm" style={{ background: "var(--card)", border: "1px solid var(--line)", padding: "12px 14px", gap: 6 }}>
            <div className="row" style={{ gap: 8, fontSize: 13, fontWeight: 500 }}>
              <span className="dot" style={{ background: s.done ? "var(--accent)" : "var(--amber)" }} />
              {s.name}
            </div>
            <div className="mono c-muted" style={{ fontSize: 12 }}>{s.meta}</div>
          </div>
        ))}
      </section>

      {live && ws.owned ? <AssetsPanel trackId={ws.trackId} count={ws.assetCount} /> : null}

      {ws.hooks.length ? (
        <HookExplorer hooks={ws.hooks} concepts={ws.concepts} signals={ws.signals} axis={ws.axis} trackId={ws.trackId} canRender={live && ws.owned && ws.status === "ANALYZED"} />
      ) : (
        <section className="card stack" style={{ padding: 24, gap: 8 }}>
          <h2 className="h2">Hook-uri</h2>
          <div className="body-text">{STATUS_NOTE[ws.status] ?? STATUS_NOTE.UPLOADED}</div>
        </section>
      )}
    </div>
  );
}
