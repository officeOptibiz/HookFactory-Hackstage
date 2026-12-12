import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh, ClipGrid } from "@/components/ClipGrid";
import { ShareLink } from "@/components/ShareLink";
import { PageHead } from "@/components/ui";
import { getTrackClips, getWorkspace } from "@/lib/data";
import { HookExplorer } from "./HookExplorer";
import { AssetsPanel } from "./AssetsPanel";
import { RenderButton } from "./RenderButton";
import { StylePicker } from "./StylePicker";
import { ImagePicker } from "./ImagePicker";
import { TrendsPanel } from "./TrendsPanel";
import { ReleaseToggle } from "./ReleaseToggle";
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
  const id = (await params).id;
  const [ws, gallery] = await Promise.all([getWorkspace(id), getTrackClips(id)]);
  if (!ws) notFound();
  const clips = gallery?.clips ?? [];
  const busy = ws.rendering > 0 || ws.status === "ANALYZING";

  return (
    <div className="stack main-narrow" style={{ gap: 24 }}>
      <PageHead crumb={ws.crumb} title={ws.title} xl>
        <ShareLink trackId={ws.trackId} />
        {ws.owned ? <TrackActions trackId={ws.trackId} status={ws.status} rendering={ws.rendering > 0} /> : null}
        {ws.owned && ws.status === "ANALYZED" && ws.hooks.length && ws.concepts.length ? (
          <RenderButton
            trackId={ws.trackId}
            label={`Randează ${Math.min(ws.concepts.length, 9)} clipuri`}
            busyLabel={ws.aiGenerating ? `Se generează cadrele AI… (${ws.aiGenerating} ${ws.aiGenerating === 1 ? "clip" : "clipuri"}, câteva minute)` : `În randare · ${ws.rendering} rămase`}
            state={ws.rendering > 0 ? "rendering" : ws.rendered > 0 ? "done" : "none"}
            className="btn btn-primary"
          />
        ) : null}
      </PageHead>
      <div className="wrap" style={{ gap: 8, marginTop: -12 }}>
        <ReleaseToggle trackId={ws.trackId} released={ws.released} owned={ws.owned} />
        <span className="pill">Stocare privată · Supabase</span>
        <span className="pill mono">link semnat expiră în {ws.linkExpires}</span>
        {ws.bpm ? <span className="pill">{ws.duration} · {ws.bpm} BPM</span> : null}
      </div>

      {ws.owned && ws.status === "ANALYZED" && ws.concepts.length ? <ImagePicker trackId={ws.trackId} assetCount={ws.assetCount} /> : null}
      {ws.owned && ws.status === "ANALYZED" && ws.concepts.length ? <StylePicker trackId={ws.trackId} /> : null}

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

      <AutoRefresh active={busy} />

      {clips.length ? (
        <section className="card stack" style={{ padding: 24, gap: 16 }} aria-label="Clipuri randate">
          <div className="row-between" style={{ alignItems: "baseline" }}>
            <h2 className="h2">Clipuri randate</h2>
            <span className="row" style={{ gap: 12 }}>
              <span className="sub">{ws.rendered} gata{ws.rendering ? ` · ${ws.rendering} în randare` : ""}{ws.aiGenerating ? ` · se generează cadrele AI pentru ${ws.aiGenerating}…` : ""}</span>
              <Link href={`/clips/${ws.trackId}`} className="btn btn-sm">Vezi toate</Link>
            </span>
          </div>
          <ClipGrid clips={clips.slice(0, 9)} narrow />
        </section>
      ) : null}

      {ws.owned ? <AssetsPanel trackId={ws.trackId} count={ws.assetCount} /> : null}

      {ws.status === "ANALYZED" && ws.hooks.length && (ws.owned || ws.trends) ? (
        <TrendsPanel trackId={ws.trackId} initial={ws.trends} at={ws.trendsAt} hooks={ws.hooks} conceptState={ws.conceptState} canRender={ws.owned} />
      ) : null}

      {ws.hooks.length ? (
        <HookExplorer hooks={ws.hooks} concepts={ws.concepts} signals={ws.signals} axis={ws.axis} trackId={ws.trackId} canRender={ws.owned && ws.status === "ANALYZED"} conceptState={ws.conceptState} />
      ) : (
        <section className="card stack" style={{ padding: 24, gap: 8 }}>
          <h2 className="h2">Hook-uri</h2>
          <div className="body-text">{STATUS_NOTE[ws.status] ?? STATUS_NOTE.UPLOADED}</div>
        </section>
      )}
    </div>
  );
}
