"use client";

import { useState } from "react";
import { sendRevision, type RevisionResult } from "@/lib/client-api";

/**
 * "Refă cu comentariul": the comment goes to the worker's /revise, which renders a new
 * version (linked to this clip) back into the approval queue. Nothing applicable -> says why.
 */
export function ReviseButton({ clipId, feedback, token, onDone, className = "btn btn-lg", style }: {
  clipId: string; feedback: string; token?: string; onDone?: (r: RevisionResult) => void;
  className?: string; style?: React.CSSProperties;
}) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<RevisionResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = feedback.trim().length >= 2;

  async function go() {
    if (busy || !ready) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      const r = await sendRevision({ clipId, feedback: feedback.trim(), token });
      setRes(r);
      onDone?.(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Refacerea a eșuat");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm" style={{ gap: 8 }}>
      <button type="button" className={className} style={style} disabled={busy || !ready} aria-busy={busy} onClick={go}
        title={ready ? "Randează o versiune nouă după comentariu" : "Scrie întâi ce să se schimbe"}>
        {busy ? <><span className="spin" aria-hidden="true" />Refac clipul (~30 s)…</> : "Refă cu comentariul"}
      </button>
      {res?.changed ? (
        <div role="status" style={{ fontSize: 13, lineHeight: 1.45, padding: 12, borderRadius: 10, background: "var(--card)", border: "1px solid var(--accent)" }}>
          <b>Versiune nouă trimisă spre aprobare.</b> {res.summary}
          {res.unsupported.length ? <div className="c-muted" style={{ marginTop: 4 }}>Nu s-a putut: {res.unsupported.join("; ")}</div> : null}
        </div>
      ) : null}
      {res && !res.changed ? (
        <div role="status" style={{ fontSize: 13, lineHeight: 1.45, padding: 12, borderRadius: 10, background: "var(--card)", border: "1px solid var(--amber)" }}>
          <b>Nimic de refăcut din comentariu.</b>{" "}
          {res.unsupported.length ? `Nu se poate: ${res.unsupported.join("; ")}.` : res.summary ?? ""}
          <div className="c-muted" style={{ marginTop: 4 }}>Merge: text mai mare / mai mic, fără versuri, culori, font, poziția textului, scurtare / prelungire, alt template.</div>
        </div>
      ) : null}
      {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
    </div>
  );
}
