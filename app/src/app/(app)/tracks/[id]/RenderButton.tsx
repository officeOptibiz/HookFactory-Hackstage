"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getImageMode, getPickedStyle } from "@/lib/style-store";

/**
 * POST /api/tracks/:id/render for one concept (conceptId) or all of them.
 * `state` comes from the server: while clips are rendering the button stays locked
 * (also after a refresh); once clips exist, rendering again asks for confirmation.
 */
export function RenderButton({
  trackId, conceptId, label, className = "btn btn-sm", state = "none", busyLabel = "În randare…",
}: {
  trackId: string; conceptId?: string; label: string; className?: string;
  state?: "none" | "rendering" | "done"; busyLabel?: string;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "busy" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const locked = state === "rendering" || phase !== "idle";

  async function go() {
    if (locked) return;
    const img = getImageMode(trackId);
    if (img !== "video" && !window.confirm(`${img === "mix" ? "Videoclip + cadre AI" : "Doar AI"}: generarea cadrelor durează câteva minute și costă (~0,10 $ / secundă de cadru). Continui?`)) return;
    if (state === "done" && !window.confirm(conceptId ? "Conceptul ăsta e deja randat. Randezi încă o versiune?" : "Piesa are deja clipuri randate. Randezi încă un set?")) return;
    setPhase("busy");
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(conceptId ? { concept_ids: [conceptId] } : {}),
          // look picked in "Aspect text" on this page; untouched = keep each concept's last style
          ...(getPickedStyle(trackId) !== undefined ? { style: getPickedStyle(trackId) } : {}),
          // "Imagine" picked on this page: video (default) / video + AI shots / AI only
          ...(getImageMode(trackId) !== "video" ? { image: getImageMode(trackId) } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setPhase("sent");
      router.refresh();
    } catch (e) {
      setPhase("idle");
      setErr(e instanceof Error ? e.message : "Randarea nu a pornit");
      router.refresh();
    }
  }

  const text = phase === "busy" ? "Pornesc…" : locked ? busyLabel : state === "done" ? (conceptId ? "Randează din nou" : label.replace("Randează", "Randează din nou")) : label;

  return (
    <span className="row" style={{ gap: 8 }}>
      <button type="button" className={className} disabled={locked} aria-busy={locked} onClick={go}>
        {locked ? <span className="spin" aria-hidden="true" /> : null}
        {text}
      </button>
      {err ? <span role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</span> : null}
    </span>
  );
}
