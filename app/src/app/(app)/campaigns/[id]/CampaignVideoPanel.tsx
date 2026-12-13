"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PlayIcon } from "@/components/Icon";
import type { CampaignStatus } from "@/lib/campaigns";

type Launch = {
  dry_run?: boolean;
  job_id?: string;
  endpoint: string;
  body: { prompt: string; image_urls: string[]; duration: number; aspect_ratio: string; resolution: string };
  prompt_chars: number;
  adjustments?: string[];
  tags?: { artist: string[]; product: string[]; logo: string[] };
  price_usd?: number | null;
  refs: { artist: number; product: number; logo: number; dropped: number };
  output: string;
  live: boolean;
  has_key: boolean;
  estimate?: { usd?: string; error?: string } | null;
  prompt_generated?: boolean;
};

/**
 * Lansarea video-ului: regia (OpenAI) → Kling prin Higgsfield cu toate pozele ca referințe → mp4 în bucket.
 * Pornește singur după „Creează campania” (?launch=1).
 */
export function CampaignVideoPanel({ id, status: initialStatus, error: initialError, videoUrl, poster, canRecover }: { id: string; status: CampaignStatus; error: string | null; videoUrl: string | null; poster?: string | null; canRecover: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [status, setStatus] = useState<CampaignStatus>(initialStatus);
  const [phase, setPhase] = useState<"idle" | "prompt" | "sending">("idle");
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [hf, setHf] = useState<{ hf_status?: string; elapsed_s?: number } | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const auto = useRef(false);

  async function go() {
    setError(null);
    setLaunch(null);
    setPhase("prompt");
    const t = setTimeout(() => setPhase("sending"), 25_000);
    try {
      const res = await fetch(`/api/campaigns/${id}/launch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dry_run: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || res.statusText);
      if (data.dry_run) throw new Error("Generarea reală e oprită pe worker (setează CAMPAIGN_VIDEO_LIVE=true).");
      setLaunch(data);
      setStatus("GENERATING");
      router.refresh(); // regia nou generată apare în panoul de prompt
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lansarea a eșuat");
    } finally {
      clearTimeout(t);
      setPhase("idle");
    }
  }

  async function recover() {
    setError(null);
    setPhase("sending");
    try {
      const res = await fetch(`/api/campaigns/${id}/launch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recover: true }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setStatus("GENERATING");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Recuperarea a eșuat");
    } finally {
      setPhase("idle");
    }
  }

  // După „Creează campania”: pornește singur generarea reală.
  useEffect(() => {
    if (params.get("launch") === "1" && initialStatus === "DRAFT" && !auto.current) {
      auto.current = true;
      router.replace(`/campaigns/${id}`, { scroll: false });
      void go();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Cât timp se generează: întreabă la 10 s.
  useEffect(() => {
    if (status !== "GENERATING") return;
    let stop = false;
    const tick = async () => {
      const res = await fetch(`/api/campaigns/${id}/video`, { cache: "no-store" }).catch(() => null);
      const data = res?.ok ? await res.json() : null;
      if (stop || !data) return;
      if (data.job) setHf(data.job);
      if (data.status !== "GENERATING") {
        setStatus(data.status);
        if (data.status === "FAILED") setError((data.result?.error as string) ?? "Generarea a eșuat");
        router.refresh();
      }
    };
    void tick();
    const iv = setInterval(tick, 10_000);
    return () => { stop = true; clearInterval(iv); };
  }, [status, id, router]);

  const busy = phase !== "idle" || status === "GENERATING";

  return (
    <section className="card stack">
      <div className="row-between">
        <h2 className="h3">Video Kling</h2>
        <span className="pill pill-mono">Higgsfield · Kling 4.0 · reference-to-video</span>
      </div>

      {videoUrl && status === "READY" ? (
        <video src={videoUrl} poster={poster ?? undefined} controls playsInline style={{ width: "100%", maxHeight: 640, borderRadius: 12, background: "#000" }} />
      ) : null}

      {phase !== "idle" ? (
        <div className="stack-sm" role="status">
          <Step on={phase === "prompt"} done={phase === "sending"} text="OpenAI transformă cererea ta în regie shot cu shot (se uită la poze)…" />
          <Step on={phase === "sending"} done={false} text="Trimit regia + toate pozele ca referințe către Kling…" />
        </div>
      ) : null}

      {status === "GENERATING" ? (
        <div className="row" style={{ gap: 10 }}>
          <span className="dot" style={{ background: "var(--violet)", animation: "pulse 1.2s infinite" }} />
          <span>
            Kling generează video-ul{hf?.hf_status ? ` (${hf.hf_status})` : ""}
            {hf?.elapsed_s ? ` · ${Math.floor(hf.elapsed_s / 60)}:${String(hf.elapsed_s % 60).padStart(2, "0")}` : ""}. Durează de obicei câteva minute; poți închide pagina.
          </span>
        </div>
      ) : null}

      {launch ? <div className="sub">Trimis la Kling · job <span className="mono">{launch.job_id}</span></div> : null}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}
      {status === "FAILED" && canRecover ? (
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-cyan" onClick={recover} disabled={busy}>Recuperează video-ul (fără cost nou)</button>
          <span className="sub">Kling l-a generat deja; îl luăm de la Higgsfield (păstrat 7 zile) și îl salvăm în bucket.</span>
        </div>
      ) : null}

      {status !== "GENERATING" ? (
        <button type="button" className="btn btn-primary btn-glow" style={{ alignSelf: "flex-start" }} onClick={() => go()} disabled={busy}>
          <PlayIcon />
          {phase !== "idle" ? "Se pregătește…" : status === "READY" || status === "FAILED" ? "Generează din nou" : "Generează video-ul"}
        </button>
      ) : null}
    </section>
  );
}

function Step({ on, done, text }: { on: boolean; done: boolean; text: string }) {
  return (
    <div className="row" style={{ gap: 10, opacity: on || done ? 1 : 0.45 }}>
      <span className="dot" style={{ background: done ? "var(--accent)" : on ? "var(--violet)" : "var(--line-3)" }} />
      <span>{text}</span>
    </div>
  );
}
