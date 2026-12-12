"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

type Match = { id: string; recipient: string; track: string; track_id: string; created_at: string };
type Result = {
  detected: boolean; confidence: number; reason: string | null; candidates: number;
  file: { name: string; size: number }; match: Match | null; unknown_bits: string | null;
};

const when = (iso: string) => new Date(iso).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" });

/** Upload a file found online -> worker /detect -> which recipient's preview it came from. */
export function DetectPanel() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  async function run(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/leaks/detect", { method: "POST", body: fd });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || r.statusText);
      setRes(data as Result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Detectarea a eșuat");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const hit = res?.match;
  return (
    <div className="wrap" style={{ gap: 16 }}>
      <label
        className="dropzone stack"
        style={{ flex: "1 1 360px", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 8, padding: 28, borderRadius: 16, border: `1.5px dashed ${over ? "var(--accent)" : "var(--fg-4)"}`, cursor: busy ? "progress" : "pointer", minHeight: 220 }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void run(e.dataTransfer.files?.[0]); }}
      >
        <input ref={input} type="file" accept="audio/*,video/*,.mp3,.m4a,.wav,.aac,.mp4,.mov" style={{ display: "none" }} disabled={busy} onChange={(e) => void run(e.target.files?.[0])} />
        {busy ? <span className="spin" aria-hidden="true" style={{ width: 22, height: 22 }} /> : null}
        <div className="display" style={{ fontSize: 18, fontWeight: 600 }}>{busy ? "Caut watermark-ul…" : "Trage aici fișierul suspect"}</div>
        <div className="c-muted" style={{ fontSize: 13 }}>mp3, wav, m4a sau mp4 · și înregistrări de pe TikTok · min. ~10 s</div>
        {res ? <div className="mono c-fg3" style={{ fontSize: 12, padding: "6px 10px", borderRadius: 8, background: "var(--chip)", wordBreak: "break-all" }}>{res.file.name} · analizat</div> : null}
      </label>

      <div className="stack" style={{ flex: "1.4 1 480px", borderRadius: 16, padding: 24, gap: 14, background: hit ? "#1A1012" : "var(--card)", border: `1px solid ${hit ? "#5A2A2A" : "var(--line)"}` }}>
        {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
        {!res && !err ? (
          <>
            <span className="label">Rezultat</span>
            <div className="c-muted" style={{ fontSize: 14, lineHeight: 1.5 }}>Urcă fișierul găsit online. Îl comparăm cu toate preview-urile cu watermark trimise de tine și îți spunem din ce link a plecat.</div>
          </>
        ) : null}
        {res && hit ? (
          <>
            <div className="row-between">
              <span className="label" style={{ color: "var(--red)" }}>Watermark detectat</span>
              <span className="mono" style={{ fontSize: 12, color: "#FFC2C2" }}>încredere {Math.round(res.confidence * 100)}%</span>
            </div>
            <div className="row" style={{ gap: 16 }}>
              <div className="avatar display" style={{ width: 56, height: 56, background: "#2E1A1C", border: "1px solid #5A2A2A", fontSize: 18, fontWeight: 700, color: "var(--red)" }}>{hit.recipient.slice(0, 2).toUpperCase()}</div>
              <div style={{ minWidth: 0 }}>
                <div className="display" style={{ fontSize: 24, fontWeight: 700 }}>{hit.recipient}</div>
                <div className="c-fg3" style={{ fontSize: 13, marginTop: 2 }}>Preview <span className="mono">{hit.id}</span> · {hit.track}</div>
              </div>
            </div>
            <div className="grid-3" style={{ gap: 10 }}>
              {[["Creat", when(hit.created_at)], ["Piesa", hit.track], ["Fișier analizat", res.file.name]].map(([k, v]) => (
                <div key={k} style={{ padding: 12, borderRadius: 10, background: "#221416" }}>
                  <div style={{ fontSize: 12, color: "#C9A3A3" }}>{k}</div>
                  <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{v}</div>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {res && !hit ? (
          <>
            <span className="label">{res.detected ? "Watermark necunoscut" : "Niciun watermark găsit"}</span>
            <div style={{ fontSize: 14, lineHeight: 1.5 }}>
              {res.detected
                ? `Fișierul are un watermark (${res.unknown_bits}), dar nu e al unui preview din contul tău.`
                : res.reason
                  ? `Nu am putut citi watermark-ul: ${res.reason}.`
                  : `Fișierul nu se potrivește cu niciunul din cele ${res.candidates} preview-uri trimise. Poate e prea scurt, prea distorsionat, sau nu a plecat de la noi.`}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** New watermarked preview for one recipient. */
export function PreviewForm({ tracks }: { tracks: { id: string; title: string }[] }) {
  const router = useRouter();
  const [track, setTrack] = useState(tracks[0]?.id ?? "");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ recipient: string; url: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    setMade(null);
    try {
      const r = await fetch("/api/watermarks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ track_id: track, recipient }) });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || r.statusText);
      setMade({ recipient: data.recipient, url: data.url });
      setRecipient("");
      router.refresh();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Nu s-a putut crea preview-ul");
    } finally {
      setBusy(false);
    }
  }

  if (!tracks.length) return <div className="c-muted" style={{ fontSize: 13 }}>Urcă întâi o piesă.</div>;
  return (
    <form className="stack" style={{ gap: 10 }} onSubmit={create}>
      <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
        <select className="input" style={{ width: "auto", height: 40 }} value={track} onChange={(e) => setTrack(e.target.value)} aria-label="Piesa" disabled={busy}>
          {tracks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
        <input className="input" style={{ flex: "1 1 220px", height: 40 }} required maxLength={200} placeholder="Destinatar (ex: Jurat 1, Studio mix)" value={recipient} onChange={(e) => setRecipient(e.target.value)} disabled={busy} />
        <button type="submit" className="btn btn-primary" disabled={busy || !track || !recipient.trim()} aria-busy={busy}>
          {busy ? <><span className="spin" aria-hidden="true" />Generez (~10 s)…</> : "Creează preview cu watermark"}
        </button>
      </div>
      {err ? <div role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</div> : null}
      {made?.url ? (
        <div className="card stack-sm" style={{ padding: 12, gap: 8 }}>
          <div style={{ fontSize: 13 }}>Preview pentru <b>{made.recipient}</b>, link valabil 24 h:</div>
          <div className="row" style={{ gap: 8 }}>
            <input className="input mono" readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} style={{ fontSize: 11 }} />
            <button type="button" className="btn btn-sm" onClick={async () => { await navigator.clipboard.writeText(made.url as string); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copiat ✓" : "Copiază"}</button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
