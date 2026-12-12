"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** "Șterge eșuatele (n)": removes every failed render of the track in one go. */
export function DeleteFailedClips({ trackId, count }: { trackId: string; count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run() {
    if (busy || !window.confirm(`Șterg ${count} ${count === 1 ? "clip eșuat" : "clipuri eșuate"}? Nu au video, deci nu se pierde nimic.`)) return;
    setBusy(true);
    const r = await fetch(`/api/tracks/${trackId}/failed-clips`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (r?.ok) router.refresh();
    else window.alert((await r?.json().catch(() => null))?.error ?? "Nu am putut șterge clipurile");
  }
  return (
    <button type="button" className="btn btn-sm" onClick={run} disabled={busy} aria-busy={busy}>
      {busy ? "Șterg…" : `Șterge eșuatele (${count})`}
    </button>
  );
}
