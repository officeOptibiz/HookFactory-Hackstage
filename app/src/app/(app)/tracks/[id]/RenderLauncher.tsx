"use client";

import { openRenderPanel, type RenderPreset } from "@/lib/style-store";

/** Opens the "Randează" panel (what / image / text look / summary). Locked while that work is rendering. */
export function RenderLauncher({ preset, label, className = "btn btn-sm", state = "none", busyLabel = "În randare…" }: {
  preset: RenderPreset; label: React.ReactNode; className?: string; state?: "none" | "rendering" | "done"; busyLabel?: string;
}) {
  const locked = state === "rendering";
  return (
    <button type="button" className={className} disabled={locked} aria-busy={locked} onClick={() => openRenderPanel(preset)}>
      {locked ? <span className="spin" aria-hidden="true" /> : null}
      {locked ? busyLabel : label}
    </button>
  );
}
