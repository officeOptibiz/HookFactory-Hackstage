"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** QR drawn in the browser (the link carries the token: never sent to a QR web service). */
export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#000000", light: "#FFFFFF" } })
      .then((s) => { if (live) setSvg(s); })
      .catch(() => { if (live) setSvg(null); });
    return () => { live = false; };
  }, [value]);
  return (
    <div role="img" aria-label={label}
      style={{ width: size, height: size, background: "#fff", borderRadius: 12, overflow: "hidden", lineHeight: 0 }}
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />
  );
}

/** Full-screen QR for the demo: the juror scans it from the projector / laptop screen. */
export function QrOverlay({ value, title, sub, onClose }: { value: string; title: string; sub?: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(6,6,10,0.92)", display: "grid", placeItems: "center", padding: 24 }}>
      <div className="stack" style={{ alignItems: "center", gap: 16, textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
        <div className="display" style={{ fontSize: 28, fontWeight: 700 }}>{title}</div>
        <QrCode value={value} size={Math.min(440, typeof window === "undefined" ? 440 : window.innerHeight - 220)} label={`Cod QR: ${title}`} />
        {sub ? <div className="c-muted" style={{ fontSize: 15 }}>{sub}</div> : null}
        <button type="button" className="btn" onClick={onClose}>Închide</button>
      </div>
    </div>
  );
}
