"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, PlayIcon, SPARK_PATH } from "@/components/Icon";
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

const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname.split("/").slice(-3).join("/").replace(/^/, "/…/")}?token=…`;
  } catch {
    return u.slice(0, 60);
  }
};

/**
 * Lansarea video-ului: regia (OpenAI) → Kling prin Higgsfield cu toate pozele ca referințe → mp4 în bucket.
 * Pornește singur după „Creează campania” (?launch=1). În mod test arată exact ce ar pleca la Higgsfield.
 */
export function CampaignVideoPanel({ id, status: initialStatus, error: initialError, videoUrl, poster, canRecover }: { id: string; status: CampaignStatus; error: string | null; videoUrl: string | null; poster?: string | null; canRecover: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [status, setStatus] = useState<CampaignStatus>(initialStatus);
  const [phase, setPhase] = useState<"idle" | "prompt" | "sending">("idle");
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [hf, setHf] = useState<{ hf_status?: string; elapsed_s?: number } | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [dryRun, setDryRun] = useState(true);
  const [estimate, setEstimate] = useState(false);
  const [showBody, setShowBody] = useState(false);
  const auto = useRef(false);

  async function go(opts: { dry_run: boolean; estimate?: boolean }) {
    setError(null);
    setLaunch(null);
    setPhase("prompt");
    const t = setTimeout(() => setPhase("sending"), 25_000);
    try {
      const res = await fetch(`/api/campaigns/${id}/launch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dry_run: opts.dry_run, estimate: !!opts.estimate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setLaunch(data);
      if (!data.dry_run) setStatus("GENERATING");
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

  // După „Creează campania”: pornește singur (în mod test până e activat CAMPAIGN_VIDEO_LIVE pe worker).
  useEffect(() => {
    if (params.get("launch") === "1" && initialStatus === "DRAFT" && !auto.current) {
      auto.current = true;
      router.replace(`/campaigns/${id}`, { scroll: false });
      void go({ dry_run: false });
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

      {launch?.dry_run ? (
        <div className="stack-sm" style={{ padding: 14, borderRadius: 12, border: "1px dashed #4A3A1C", background: "#16120A" }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="pill pill-amber">Mod test</span>
            <span style={{ color: "var(--amber)" }}>
              {launch.live ? "Doar test, la cererea ta." : "Workerul are generarea reală oprită (CAMPAIGN_VIDEO_LIVE)."} Nu s-a trimis nimic plătit la Higgsfield.
            </span>
          </div>
          <div className="sub">
            Ar pleca: <span className="mono">POST {launch.endpoint}</span> · {launch.body.duration}s · {launch.body.aspect_ratio} · {launch.body.resolution} · prompt {launch.prompt_chars} caractere ·
            referințe {launch.refs.artist} artist + {launch.refs.product} produs + {launch.refs.logo} logo{launch.refs.dropped ? ` (${launch.refs.dropped} poze peste limita de 10, neincluse)` : ""}
            {launch.price_usd != null ? <> · cost ~<b style={{ color: "var(--fg)" }}>{launch.price_usd} $</b></> : null}
          </div>
          {launch.tags ? (
            <div className="sub">
              În prompt: artist = <span className="mono">{launch.tags.artist.join(" ")}</span>
              {launch.tags.product.length ? <> · produs = <span className="mono">{launch.tags.product.join(" ")}</span></> : null}
              {launch.tags.logo.length ? <> · logo = <span className="mono">{launch.tags.logo.join(" ")}</span></> : null}
            </div>
          ) : null}
          {launch.adjustments?.length ? (
            <div className="sub" style={{ color: "var(--amber)" }}>Ajustat pentru API: {launch.adjustments.join("; ")}</div>
          ) : null}
          <div className="sub">Video-ul s-ar salva în <span className="mono">{launch.output}</span>. Cheie Higgsfield pe worker: {launch.has_key ? "da" : "NU"}.</div>
          {launch.estimate ? (
            <div className="sub">Cost estimat Higgsfield: {launch.estimate.usd ? <b style={{ color: "var(--fg)" }}>{launch.estimate.usd} $</b> : <span className="c-red">{launch.estimate.error}</span>}</div>
          ) : null}
          <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setShowBody((v) => !v)}>
            {showBody ? "Ascunde" : "Vezi"} corpul exact trimis
          </button>
          {showBody ? (
            <pre className="mono" style={{ fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0, maxHeight: 420, overflow: "auto", padding: 12, borderRadius: 10, background: "var(--bg)" }}>
              {JSON.stringify({ ...launch.body, image_urls: launch.body.image_urls.map(shortUrl) }, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}

      {launch && !launch.dry_run ? <div className="sub">Trimis la Kling · job <span className="mono">{launch.job_id}</span></div> : null}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}
      {status === "FAILED" && canRecover ? (
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-cyan" onClick={recover} disabled={busy}>Recuperează video-ul (fără cost nou)</button>
          <span className="sub">Kling l-a generat deja; îl luăm de la Higgsfield (păstrat 7 zile) și îl salvăm în bucket.</span>
        </div>
      ) : null}

      <div className="divided stack-sm">
        <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
          <label className="row" style={{ gap: 6, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} disabled={busy} /> Doar test (nu trimite la Higgsfield)
          </label>
          <label className="row" style={{ gap: 6, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} disabled={busy} /> Cere și costul estimat
          </label>
        </div>
        <button type="button" className={dryRun ? "btn" : "btn btn-primary btn-glow"} style={{ alignSelf: "flex-start" }} onClick={() => go({ dry_run: dryRun, estimate })} disabled={busy}>
          {dryRun ? <Icon d={SPARK_PATH} size={16} /> : <PlayIcon />}
          {phase !== "idle" ? "Se pregătește…" : dryRun ? "Testează apelul" : status === "READY" || status === "FAILED" ? "Generează din nou" : "Generează video-ul"}
        </button>
      </div>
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
