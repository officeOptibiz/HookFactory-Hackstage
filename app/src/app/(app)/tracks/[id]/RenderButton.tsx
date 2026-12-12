"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** POST /api/tracks/:id/render for one concept (conceptId) or all of them. */
export function RenderButton({ trackId, conceptId, label, className = "btn btn-sm" }: { trackId: string; conceptId?: string; label: string; className?: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);

  async function go() {
    setState("busy");
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(conceptId ? { concept_ids: [conceptId] } : {}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setState("sent");
      router.refresh();
    } catch (e) {
      setState("error");
      setErr(e instanceof Error ? e.message : "Randarea nu a pornit");
    }
  }

  return (
    <span className="row" style={{ gap: 8 }}>
      <button type="button" className={className} disabled={state === "busy" || state === "sent"} onClick={go}>
        {state === "busy" ? "Pornesc…" : state === "sent" ? "În randare" : label}
      </button>
      {err ? <span role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</span> : null}
    </span>
  );
}
