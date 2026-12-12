"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Channel = { id: string; name: string; service: string; isDisconnected: boolean };
type Clip = { id: string; title: string; track: string; overlay: string; bg: string; video?: string; duration: string };

const SERVICE: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube", facebook: "Facebook" };
const svc = (s: string) => SERVICE[s] ?? s;

/** One approved clip -> Buffer: pick channel and when, then send. Locked while sending. */
function PublishRow({ clip, channels }: { clip: Clip; channels: Channel[] }) {
  const router = useRouter();
  const usable = channels.filter((c) => !c.isDisconnected);
  const [channel, setChannel] = useState(usable[0]?.id ?? "");
  const [mode, setMode] = useState<"queue" | "now" | "at">("queue");
  const [at, setAt] = useState("");
  const [phase, setPhase] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState<string | null>(null);

  async function send() {
    if (phase !== "idle") return;
    if (mode === "now" && !window.confirm(`Publici acum pe ${svc(channels.find((c) => c.id === channel)?.service ?? "")}?`)) return;
    setPhase("busy");
    setErr(null);
    try {
      const res = await fetch(`/api/clips/${clip.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel_id: channel, mode, due_at: mode === "at" && at ? new Date(at).toISOString() : undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setPhase("done");
      router.refresh();
    } catch (e) {
      setPhase("idle");
      setErr(e instanceof Error ? e.message : "Nu s-a putut trimite în Buffer");
    }
  }

  return (
    <article className="publish-row">
      <div className="publish-thumb" style={{ background: clip.video ? "#000" : clip.bg }}>
        {clip.video ? <video src={`${clip.video}#t=0.8`} preload="metadata" muted playsInline /> : <span>{clip.overlay}</span>}
      </div>
      <div className="stack-sm" style={{ flex: 1, minWidth: 0, gap: 8 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{clip.title}</div>
          <div className="c-muted" style={{ fontSize: 12 }}>{clip.track} · {clip.duration}</div>
        </div>
        <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
          {usable.length > 1 ? (
            <select className="input" style={{ width: "auto", height: 36 }} value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Canal" disabled={phase !== "idle"}>
              {usable.map((c) => <option key={c.id} value={c.id}>{svc(c.service)} · {c.name}</option>)}
            </select>
          ) : usable[0] ? <span className="pill">{svc(usable[0].service)} · {usable[0].name}</span> : null}
          <select className="input" style={{ width: "auto", height: 36 }} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Când" disabled={phase !== "idle"}>
            <option value="queue">Următorul slot din coadă</option>
            <option value="at">La o dată anume</option>
            <option value="now">Publică acum</option>
          </select>
          {mode === "at" ? (
            <input type="datetime-local" className="input" style={{ width: "auto", height: 36 }} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Data și ora" disabled={phase !== "idle"} />
          ) : null}
          <button type="button" className="btn btn-sm btn-primary" onClick={send} disabled={phase !== "idle" || !channel || (mode === "at" && !at)} aria-busy={phase === "busy"}>
            {phase === "busy" ? <><span className="spin" aria-hidden="true" />Trimit în Buffer…</> : phase === "done" ? "Trimis ✓" : "Trimite în Buffer"}
          </button>
        </div>
        {err ? <div role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</div> : null}
      </div>
    </article>
  );
}

export function PublishPanel({ clips, channels }: { clips: Clip[]; channels: Channel[] }) {
  if (!clips.length) {
    return <div className="c-muted" style={{ fontSize: 13 }}>Niciun clip aprobat de trimis. Clipurile aprobate în „Aprobări” apar aici.</div>;
  }
  return <div className="stack" style={{ gap: 10 }}>{clips.map((c) => <PublishRow key={c.id} clip={c} channels={channels} />)}</div>;
}
