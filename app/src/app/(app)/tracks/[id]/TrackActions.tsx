"use client";

import { useRouter } from "next/navigation";
import { Icon, TRASH_PATH } from "@/components/Icon";
import { useState } from "react";

/** Start analysis / delete, for the owner of a live track. */
export function TrackActions({ trackId, status, rendering = false }: { trackId: string; status: string; rendering?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function call(path: string, method: string) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(path, { method });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || res.statusText);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Eroare");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {status === "UPLOADED" || status === "FAILED" ? (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => { if (await call(`/api/tracks/${trackId}/analyze`, "POST")) router.refresh(); }}>
          {status === "FAILED" ? "Reia analiza" : "Pornește analiza"}
        </button>
      ) : null}
      {status === "ANALYZING" ? <button type="button" className="btn" disabled aria-busy="true"><span className="spin" aria-hidden="true" />Analiză în curs…</button> : null}
      <button
        type="button"
        className="btn btn-ghost-danger"
        disabled={busy || rendering || status === "ANALYZING"}
        title={rendering || status === "ANALYZING" ? "Așteaptă să se termine procesarea" : undefined}
        onClick={async () => {
          if (!window.confirm("Ștergi piesa, clipurile și fișierele ei? Nu se poate anula.")) return;
          if (await call(`/api/tracks/${trackId}`, "DELETE")) { router.push("/tracks"); router.refresh(); }
        }}
      >
        <Icon d={TRASH_PATH} size={16} />
        Șterge
      </button>
      {err ? <span role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</span> : null}
    </>
  );
}
