"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** "● NELANSAT / ● LANSAT" pill; for the owner it is also the switch (PATCH /api/tracks/:id). */
export function ReleaseToggle({ trackId, released, owned }: { trackId: string; released: boolean; owned: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pill = <span className={`pill ${released ? "pill-green" : "pill-red"}`}>● {released ? "LANSAT" : "NELANSAT"}</span>;
  if (!owned) return pill;

  async function flip() {
    const next = !released;
    if (!window.confirm(next ? "Marchezi piesa ca lansată?" : "Marchezi piesa ca nelansată?")) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/tracks/${trackId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ released: next }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Nu s-a putut salva");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="row" style={{ gap: 6 }}>
      {pill}
      <button type="button" className="btn btn-sm" style={{ height: 30 }} disabled={busy} aria-busy={busy} onClick={flip}>
        {busy ? <span className="spin" aria-hidden="true" /> : null}
        {released ? "Marchează nelansată" : "Marchează lansată"}
      </button>
      {err ? <span role="alert" className="c-red" style={{ fontSize: 12 }}>{err}</span> : null}
    </span>
  );
}
