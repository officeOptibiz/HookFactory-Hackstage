"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { STORAGE_BUCKET, supabaseBrowser } from "@/lib/supabase/client";

const MAX_MB = 50;

/** Artist photos / videos for the renders: assets/<user>/<track>/<asset>.<ext> in the private bucket. */
export function AssetsPanel({ trackId, count }: { trackId: string; count: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(files: FileList | null) {
    const sb = supabaseBrowser();
    if (!files?.length || !sb) return;
    setBusy(true);
    setMsg(null);
    let ok = 0;
    try {
      for (const f of Array.from(files)) {
        if (f.size > MAX_MB * 1048576) throw new Error(`${f.name}: peste ${MAX_MB} MB`);
        const res = await fetch(`/api/tracks/${trackId}/assets`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: f.name }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(`${f.name}: ${data?.error || res.statusText}`);
        const { error } = await sb.storage.from(data.upload.bucket || STORAGE_BUCKET).upload(data.upload.path, f, { contentType: f.type || undefined });
        if (error) throw new Error(`${f.name}: ${error.message}`);
        ok++;
      }
      setMsg(`${ok} fișiere încărcate.`);
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Încărcarea a eșuat");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <section className="card row-between" style={{ padding: 16, gap: 12 }}>
      <div className="stack-sm" style={{ gap: 4 }}>
        <div className="label">Materiale artist</div>
        <div className="sub">{count ? `${count} fișiere` : "Niciun fișier încă"} · poze sau videoclipul oficial, folosite ca fundal în clipuri</div>
        {msg ? <div role="status" style={{ fontSize: 13 }} className="c-muted">{msg}</div> : null}
      </div>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Se încarcă…" : "+ Adaugă poze / video"}</button>
      <input ref={input} type="file" multiple hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => upload(e.target.files)} />
    </section>
  );
}
