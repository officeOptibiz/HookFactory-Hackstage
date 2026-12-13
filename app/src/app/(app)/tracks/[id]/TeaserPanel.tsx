"use client";

import { useState } from "react";

type Teaser = { titlu_intern: string; script: string; de_ce: string; limba: string; secunde_estimate: number };

/** Artists named in "A feat. B & C" → ["A", "B", "C"]. */
function speakers(artist: string | null) {
  return (artist ?? "").split(/\s+(?:feat\.?|ft\.?|x|&|și|and)\s+|,\s*/i).map((s) => s.trim()).filter(Boolean);
}

/**
 * AI Twin teaser: the app writes what the artist says to camera (15–20 s), editable and copyable,
 * to generate by hand (HeyGen / Dreamina) with the artist's photo and voice — no API cost.
 */
export function TeaserPanel({ trackId, artist }: { trackId: string; artist: string | null }) {
  const names = speakers(artist);
  const [speaker, setSpeaker] = useState(names[0] ?? "");
  const [lang, setLang] = useState<"ro" | "en" | "es">("ro");
  const [release, setRelease] = useState("acum pe toate platformele");
  const [t, setT] = useState<Teaser | null>(null);
  const [script, setScript] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function gen() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/tracks/${trackId}/teaser-script`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ speaker, lang, release }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || r.statusText);
      setT(d as Teaser);
      setScript((d as Teaser).script);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Scriptul nu a mers");
    } finally {
      setBusy(false);
    }
  }

  const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  const field = { fontSize: 13, background: "var(--bg)", color: "var(--fg)", border: "1px solid var(--line)", borderRadius: 8, padding: "6px 8px", fontFamily: "inherit" } as const;
  const seg = (on: boolean) => ({ className: "btn btn-sm", style: on ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined });

  return (
    // Not built yet: shown greyed out with a "coming soon" band, so the idea is visible but nothing runs.
    <div className="soon-wrap">
    <section className="card stack soon-off" style={{ padding: 24, gap: 14 }} aria-label="Teaser AI Twin (în curând)" inert>
      <div className="row-between" style={{ alignItems: "baseline" }}>
        <h2 className="h2">Teaser AI Twin</h2>
        <span className="sub">scriptul e gratuit · video-ul îl faci cu poza și vocea artistului (doar cu acordul lui)</span>
      </div>
      <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
        <span className="c-muted" style={{ fontSize: 12 }}>Vorbește:</span>
        {names.map((n) => <button key={n} type="button" {...seg(speaker === n)} onClick={() => setSpeaker(n)}>{n}</button>)}
        <input style={{ ...field, width: 160 }} value={speaker} onChange={(e) => setSpeaker(e.target.value)} placeholder="alt nume" aria-label="Cine vorbește" />
        <span className="c-muted" style={{ fontSize: 12, marginLeft: 8 }}>Limba:</span>
        {(["ro", "en", "es"] as const).map((l) => <button key={l} type="button" {...seg(lang === l)} onClick={() => setLang(l)}>{l === "ro" ? "Română" : l === "en" ? "Engleză" : "Spaniolă"}</button>)}
      </div>
      <div className="wrap" style={{ gap: 8, alignItems: "center" }}>
        <span className="c-muted" style={{ fontSize: 12 }}>Lansare:</span>
        <input style={{ ...field, width: 260 }} value={release} onChange={(e) => setRelease(e.target.value)} aria-label="Lansare" />
        <button type="button" className="btn btn-sm btn-primary" onClick={gen} disabled={busy} aria-busy={busy}>
          {busy ? <><span className="spin" aria-hidden="true" />Se scrie… (~20 s)</> : t ? "Alt script" : "Scrie scriptul"}
        </button>
      </div>
      {err ? <div style={{ color: "var(--danger, #e5484d)", fontSize: 13 }}>{err}</div> : null}
      {t ? (
        <div className="stack-sm" style={{ gap: 8 }}>
          <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={4}
            style={{ ...field, width: "100%", lineHeight: 1.5, fontSize: 14 }} aria-label="Scriptul teaserului" />
          <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="c-muted" style={{ fontSize: 12 }}>{words} cuvinte · ~{Math.round(words / 2.5)} s · {t.de_ce}</span>
            <button type="button" className="btn btn-sm" onClick={async () => {
              try { await navigator.clipboard.writeText(script); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
            }}>{copied ? "Copiat ✓" : "Copiază scriptul"}</button>
          </div>
          <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
            Lipește-l în HeyGen (avatar din poză + vocea clonată) sau în Dreamina (OmniHuman: poza + audio cu textul), format 9:16.
          </div>
        </div>
      ) : null}
    </section>
      <div className="soon-band" role="note">Insuficiente imagini · Coming soon</div>
    </div>
  );
}
