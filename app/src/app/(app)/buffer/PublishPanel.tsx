"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { campaignThumb, ClipThumb } from "@/components/ClipThumb";

type Channel = { id: string; name: string; service: string; isDisconnected: boolean };
type Clip = {
  id: string; title: string; track: string; overlay: string; bg: string; video?: string; duration: string;
  defaultText: string; defaultTags: string; defaultYtTitle: string; ai?: boolean;
  /** campaign video: POST /api/campaign-videos/:id/publish, only channels where Buffer sets the AI label */
  campaign?: boolean;
};

const AI_LABEL = new Set(["youtube", "instagram"]);

const SERVICE: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram Reels", youtube: "YouTube Shorts", facebook: "Facebook" };
const svc = (s: string) => SERVICE[s] ?? s;

/** One approved clip -> Buffer: pick channels and when, then send. Locked while sending. */
function PublishRow({ clip, channels }: { clip: Clip; channels: Channel[] }) {
  const router = useRouter();
  const usable = channels.filter((c) => !c.isDisconnected && (!clip.campaign || AI_LABEL.has(c.service)));
  const [picked, setPicked] = useState<string[]>(usable.map((c) => c.id));
  const [mode, setMode] = useState<"queue" | "now" | "at">("queue");
  const [at, setAt] = useState("");
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [ytTitle, setYtTitle] = useState("");
  const [ytPrivacy, setYtPrivacy] = useState<"public" | "unlisted" | "private">("public");
  const [phase, setPhase] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState<string | null>(null);
  const hasYoutube = usable.some((c) => c.service === "youtube" && picked.includes(c.id));
  const hasInstagram = usable.some((c) => c.service === "instagram" && picked.includes(c.id));
  const [igFeed, setIgFeed] = useState(true);
  const locked = phase !== "idle";

  async function send() {
    if (locked || !picked.length) return;
    const names = usable.filter((c) => picked.includes(c.id)).map((c) => svc(c.service)).join(" + ");
    if (mode === "now" && !window.confirm(`Publici acum pe ${names}?`)) return;
    setPhase("busy");
    setErr(null);
    try {
      const res = await fetch(clip.campaign ? `/api/campaign-videos/${clip.id}/publish` : `/api/clips/${clip.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel_ids: picked,
          mode,
          due_at: mode === "at" && at ? new Date(at).toISOString() : undefined,
          text: text.trim() || undefined,
          tags: tags.trim() || undefined,
          yt_title: hasYoutube && ytTitle.trim() ? ytTitle.trim() : undefined,
          yt_privacy: hasYoutube ? ytPrivacy : undefined,
          ig_feed: hasInstagram ? igFeed : undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      if (data?.failed?.length) setErr(`Trimis parțial. Eșuat: ${data.failed.map((f: { channel: string; error: string }) => `${svc(f.channel)} (${f.error})`).join(", ")}`);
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
        {clip.video ? <ClipThumb video={clip.video} thumb={clip.campaign ? campaignThumb(clip.id) : undefined} style={{ position: "absolute", inset: 0 }} /> : <span>{clip.overlay}</span>}
      </div>
      <div className="stack-sm" style={{ flex: 1, minWidth: 0, gap: 8 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{clip.title}</div>
          <div className="c-muted" style={{ fontSize: 12 }}>{clip.track} · {clip.duration}</div>
        </div>
        {clip.campaign ? (
          <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.45 }}>
            <span className="pill" style={{ background: "#3A1F5C", color: "#E2CCFF", borderColor: "#5A3A8A" }}>AI</span>{" "}
            Video de campanie generat cu AI: pleacă cu eticheta „generat cu AI” pe YouTube / Instagram. TikTok: descarcă și postează manual, cu eticheta AI
            {clip.video ? <> · <a href={clip.video} download>Descarcă mp4</a></> : null}.
          </div>
        ) : null}
        {clip.ai ? (
          <div className="stack-sm" style={{ gap: 8, fontSize: 13, lineHeight: 1.45 }}>
            <div><span className="pill" style={{ background: "#3A1F5C", color: "#E2CCFF", borderColor: "#5A3A8A" }}>AI</span> Clip cu cadre generate cu AI: nu pleacă automat în Buffer (eticheta AI nu se poate pune prin API).</div>
            <div className="c-muted">Descarcă-l și postează-l manual în TikTok / YouTube, bifând „Conținut generat cu AI”.</div>
            {clip.video ? <a className="btn btn-sm" style={{ alignSelf: "flex-start" }} href={clip.video} download>Descarcă mp4</a> : null}
          </div>
        ) : (<>
        <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
          {usable.map((c) => {
            const on = picked.includes(c.id);
            return (
              <label key={c.id} className="pill" style={{ cursor: locked ? "default" : "pointer", gap: 6, borderColor: on ? "var(--accent)" : undefined, color: on ? "var(--fg)" : "var(--fg-4)" }}>
                <input type="checkbox" checked={on} disabled={locked} onChange={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))} />
                {svc(c.service)} · {c.name}
              </label>
            );
          })}
          <select className="input" style={{ width: "auto", height: 36 }} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Când" disabled={locked}>
            <option value="queue">Următorul slot din coadă</option>
            <option value="at">La o dată anume</option>
            <option value="now">Publică acum</option>
          </select>
          {mode === "at" ? (
            <input type="datetime-local" className="input" style={{ width: "auto", height: 36 }} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Data și ora" disabled={locked} />
          ) : null}
          <button type="button" className="btn btn-sm btn-primary" onClick={send} disabled={locked || !picked.length || (mode === "at" && !at)} aria-busy={phase === "busy"}>
            {phase === "busy" ? <><span className="spin" aria-hidden="true" />Trimit în Buffer…</> : phase === "done" ? "Trimis ✓" : "Trimite în Buffer"}
          </button>
        </div>
        <details className="publish-caption">
          <summary>Descriere și tag-uri <span className="c-muted">(opțional{text || tags || ytTitle ? " · modificat" : ""})</span></summary>
          <div className="stack-sm" style={{ gap: 8, marginTop: 8 }}>
            <label className="c-muted" style={{ fontSize: 12 }} htmlFor={`txt-${clip.id}`}>Descriere · gol = cea de mai jos</label>
            <textarea id={`txt-${clip.id}`} className="textarea" rows={3} maxLength={2000} placeholder={clip.defaultText} value={text} onChange={(e) => setText(e.target.value)} disabled={locked} />
            <label className="c-muted" style={{ fontSize: 12 }} htmlFor={`tag-${clip.id}`}>Tag-uri · separate prin spațiu sau virgulă · gol = cele din concept</label>
            <input id={`tag-${clip.id}`} className="input" placeholder={clip.defaultTags || "#nouamuzica #themotans"} value={tags} onChange={(e) => setTags(e.target.value)} disabled={locked} />
            {hasYoutube ? (
              <>
                <label className="c-muted" style={{ fontSize: 12 }} htmlFor={`yt-${clip.id}`}>Titlu YouTube Short (max 100) · gol = cel de mai jos</label>
                <input id={`yt-${clip.id}`} className="input" maxLength={100} placeholder={clip.defaultYtTitle} value={ytTitle} onChange={(e) => setYtTitle(e.target.value)} disabled={locked} />
                <label className="c-muted" style={{ fontSize: 12 }} htmlFor={`ytp-${clip.id}`}>Vizibilitate YouTube</label>
                <select id={`ytp-${clip.id}`} className="input" style={{ width: "auto", height: 36 }} value={ytPrivacy} onChange={(e) => setYtPrivacy(e.target.value as typeof ytPrivacy)} disabled={locked}>
                  <option value="public">Public</option>
                  <option value="unlisted">Nelistat (doar cu link)</option>
                  <option value="private">Privat</option>
                </select>
              </>
            ) : null}
            {hasInstagram ? (
              <label className="row" style={{ gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={igFeed} onChange={(e) => setIgFeed(e.target.checked)} disabled={locked} />
                Instagram: Reel-ul apare și în grila profilului
              </label>
            ) : null}
          </div>
        </details>
        </>)}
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
