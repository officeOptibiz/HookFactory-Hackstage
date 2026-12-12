"use client";

import { useState } from "react";

/**
 * Creates an expiring magic link for a track (POST /api/magic-links) and shows it
 * once, with copy. The token is not stored anywhere readable afterwards.
 */
export function ShareLink({ trackId, label = "Trimite spre aprobare", className = "btn" }: { trackId: string | null; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/magic-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track_id: trackId, recipient }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setUrl(data.url);
      setExpires(new Date(data.expires_at).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Nu s-a putut crea link-ul");
    } finally {
      setBusy(false);
    }
  }

  if (!trackId) return null;
  if (!open) {
    return <button type="button" className={className} style={{ height: 40 }} onClick={() => setOpen(true)}>{label}</button>;
  }
  return (
    <div className="card stack" style={{ padding: 14, gap: 10, minWidth: 280, maxWidth: 420 }}>
      {!url ? (
        <form className="stack" style={{ gap: 8 }} onSubmit={create}>
          <label htmlFor={`rcp-${trackId}`} style={{ fontSize: 13, color: "var(--fg-3)" }}>Cine aprobă? (nume sau email)</label>
          <input id={`rcp-${trackId}`} className="input" required maxLength={200} placeholder="ex: Jurat 1, manager artist" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Renunță</button>
            <button type="submit" className="btn btn-sm btn-primary" style={{ flex: 1 }} disabled={busy}>{busy ? "Se creează…" : "Creează link"}</button>
          </div>
        </form>
      ) : (
        <>
          <div style={{ fontSize: 13, color: "var(--fg-3)" }}>Link pentru <b>{recipient}</b> · expiră la <span className="mono c-accent">{expires}</span>. Îl vezi o singură dată.</div>
          <input className="input mono" readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ fontSize: 12 }} aria-label="Link de aprobare" />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); }}>{copied ? "Copiat" : "Copiază"}</button>
            <button type="button" className="btn btn-sm" onClick={() => { setUrl(null); setRecipient(""); setCopied(false); setOpen(false); }}>Gata</button>
          </div>
        </>
      )}
      {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
    </div>
  );
}
