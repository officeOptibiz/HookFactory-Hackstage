"use client";

import { useState } from "react";
import { QrCode, QrOverlay } from "./QrCode";

/**
 * Creates an expiring magic link for a track (POST /api/magic-links) and shows it
 * once, with copy. The token is not stored anywhere readable afterwards.
 */
export function ShareLink({ trackId, campaignId, label = "Trimite spre aprobare", className = "btn" }: { trackId: string | null; campaignId?: string; label?: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [big, setBig] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(campaignId ? "/api/campaign-magic-links" : "/api/magic-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(campaignId ? { campaign_id: campaignId, recipient } : { track_id: trackId, recipient }),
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

  if (!trackId && !campaignId) return null;
  if (!open) {
    return <button type="button" className={className} style={{ height: 40 }} onClick={() => setOpen(true)}>{label}</button>;
  }
  return (
    <div className="card stack" style={{ padding: 14, gap: 10, minWidth: 280, maxWidth: 420 }}>
      {!url ? (
        <form className="stack" style={{ gap: 8 }} onSubmit={create}>
          <label htmlFor={`rcp-${campaignId ?? trackId}`} style={{ fontSize: 13, color: "var(--fg-3)" }}>Cine aprobă? (nume sau email)</label>
          <input id={`rcp-${campaignId ?? trackId}`} className="input" required maxLength={200} placeholder="ex: Jurat 1, manager artist" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Renunță</button>
            <button type="submit" className="btn btn-sm btn-primary" style={{ flex: 1 }} disabled={busy}>{busy ? "Se creează…" : "Creează link"}</button>
          </div>
        </form>
      ) : (
        <>
          <div style={{ fontSize: 13, color: "var(--fg-3)" }}>Link pentru <b>{recipient}</b> · expiră la <span className="mono c-accent">{expires}</span>. Îl vezi o singură dată (link + QR).</div>
          <div className="row" style={{ gap: 12, alignItems: "center" }}>
            <button type="button" onClick={() => setBig(true)} title="Arată QR pe tot ecranul" style={{ padding: 0, border: 0, background: "none", cursor: "zoom-in" }}>
              <QrCode value={url} size={132} label={`Cod QR pentru link-ul lui ${recipient}`} />
            </button>
            <div style={{ fontSize: 12, color: "var(--fg-4)", lineHeight: 1.45 }}>Juratul scanează codul cu telefonul și ajunge direct la aprobare. Click pe cod = ecran complet.</div>
          </div>
          {big ? <QrOverlay value={url} title={`Scanează ca să aprobi · ${recipient}`} sub={`Link valabil până la ${expires}`} onClose={() => setBig(false)} /> : null}
          <input className="input mono" readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ fontSize: 12 }} aria-label="Link de aprobare" />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); }}>{copied ? "Copiat" : "Copiază"}</button>
            <button type="button" className="btn btn-sm" onClick={() => setBig(true)}>QR mare</button>
            <button type="button" className="btn btn-sm" onClick={() => { setUrl(null); setRecipient(""); setCopied(false); setBig(false); setOpen(false); }}>Gata</button>
          </div>
        </>
      )}
      {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
    </div>
  );
}
