import type { Metadata } from "next";
import { PageHead } from "@/components/ui";
import { env } from "@/lib/env";
import { currentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Setări" };
export const dynamic = "force-dynamic";

async function workerHealth(): Promise<"ok" | "down" | "missing"> {
  if (!env.workerUrl) return "missing";
  try {
    const res = await fetch(`${env.workerUrl.replace(/\/$/, "")}/health`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
    return res.ok ? "ok" : "down";
  } catch {
    return "down";
  }
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="row-between" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
    <span>{k}</span>
    <span className="mono c-fg4" style={{ fontSize: 13, textAlign: "right", overflowWrap: "anywhere" }}>{children}</span>
  </div>
);

export default async function SettingsPage() {
  const [user, worker] = await Promise.all([currentUser(), workerHealth()]);
  const W = {
    ok: { t: "Online", c: "pill-green" },
    down: { t: "Nu răspunde", c: "pill-red" },
    missing: { t: "Neconfigurat", c: "pill-grey" },
  }[worker];

  return (
    <>
      <PageHead crumb="Cont și sistem" title="Setări" />
      <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 400px), 1fr))", gap: 16 }}>
        <section className="card stack" style={{ gap: 4 }}>
          <h2 className="h3" style={{ marginBottom: 8 }}>Cont</h2>
          <Row k="Email">{user?.email ?? "—"}</Row>
          <Row k="Deconectare automată">după 1 h de inactivitate</Row>
          <form action="/auth/signout" method="post" style={{ paddingTop: 12 }}>
            <button type="submit" className="btn">Ieși din cont</button>
          </form>
        </section>

        <section className="card stack" style={{ gap: 4 }}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <h2 className="h3">Worker (analiză + randare)</h2>
            <span className={`pill pill-plain ${W.c}`}>{W.t}</span>
          </div>
          <Row k="Analiză">Demucs · Whisper · librosa · LLM</Row>
          <Row k="Randare">ffmpeg 9:16 · max 9 clipuri / rundă</Row>
        </section>

        <section className="card stack" style={{ gap: 4 }}>
          <h2 className="h3" style={{ marginBottom: 8 }}>Stocare</h2>
          <Row k="Bucket privat">{env.storageBucket}</Row>
          <Row k="Link semnat expiră după">{Math.round(env.signedUrlTtl / 60)} min</Row>
          <Row k="Magic link aprobare">{env.magicLinkTtlMinutes} min</Row>
        </section>
      </div>
    </>
  );
}
