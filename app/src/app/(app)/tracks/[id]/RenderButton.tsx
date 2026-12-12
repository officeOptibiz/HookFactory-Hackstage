"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * POST /api/tracks/:id/render for one concept (conceptId) or all of them.
 * `state` comes from the server: while clips are rendering the button stays locked
 * (also after a refresh); once clips exist, rendering again asks for confirmation.
 */
export function RenderButton({
  trackId, conceptId, label, className = "btn btn-sm", state = "none", busyLabel = "În randare…", icon,
}: {
  trackId: string; conceptId?: string; label: string; className?: string; icon?: React.ReactNode;
  state?: "none" | "rendering" | "done"; busyLabel?: string;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "busy" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const locked = state === "rendering" || phase !== "idle";

  async function go() {
    if (locked) return;
    if (state === "done" && !window.confirm(conceptId ? "Conceptul ăsta e deja randat. Randezi încă o versiune?" : "Piesa are deja clipuri randate. Randezi încă un set?")) return;
    setPhase("busy");
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(conceptId ? { concept_ids: [conceptId] } : {}),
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
        {locked ? <span className="spin" aria-hidden="true" /> : icon ?? null}
        {text}
      </button>
      {err ? <span role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</span> : null}
    </span>
  );
}
