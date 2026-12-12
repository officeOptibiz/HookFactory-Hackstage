import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHead } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { HookExplorer } from "./HookExplorer";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ws = await getWorkspace((await params).id);
  return { title: ws?.title ?? "Piesă" };
}

export default async function WorkspacePage({ params }: Props) {
  const ws = await getWorkspace((await params).id);
  if (!ws) notFound();

  return (
    <div className="stack main-narrow" style={{ gap: 24 }}>
      <PageHead crumb={ws.crumb} title={ws.title} xl>
        <button type="button" className="btn">Trimite spre aprobare</button>
        <button type="button" className="btn btn-primary">Randează 9 clipuri</button>
      </PageHead>
      <div className="wrap" style={{ gap: 8, marginTop: -12 }}>
        <span className="pill pill-red">● NELANSAT</span>
        <span className="pill">Stocare privată · R2</span>
        <span className="pill mono">link semnat expiră în {ws.linkExpires}</span>
        <span className="pill">{ws.duration} · {ws.bpm} BPM</span>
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

      <HookExplorer hooks={ws.hooks} concepts={ws.concepts} signals={ws.signals} axis={ws.axis} />
    </div>
  );
}
