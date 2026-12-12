"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Icon, UPLOAD_PATH } from "@/components/Icon";
import { STORAGE_BUCKET, supabaseBrowser } from "@/lib/supabase/client";

const MAX_MB = 50; // bucket file_size_limit (Supabase Free plan cap per file)
const ACCEPT = ".wav,.mp3,.aiff,.aif,.flac,.m4a,.ogg,audio/*";

type Phase = "idle" | "ready" | "uploading" | "error";

/**
 * Upload straight from the browser into the private bucket (<user>/<track>/original.<ext>).
 * 1. POST /api/tracks creates the row and returns the path.
 * 2. supabase.storage.upload() sends the file (storage RLS: own folder only).
 * 3. POST /api/tracks/:id/analyze starts the worker, if one is configured.
 */
export function UploadPanel() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [released, setReleased] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  function pick(f: File | undefined | null) {
    if (!f) return;
    setMsg(null);
    if (f.size > MAX_MB * 1024 * 1024) {
      setPhase("error");
      setMsg(`Fișierul are ${(f.size / 1048576).toFixed(0)} MB. Limita e ${MAX_MB} MB: exportă un mp3 sau un wav mai scurt.`);
      return;
    }
    setFile(f);
    setTitle((t) => t || f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
    setPhase("ready");
  }

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabaseBrowser();
    if (!file || !sb) return;
    setPhase("uploading");
    setMsg("Se creează piesa…");
    let trackId: string | null = null;
    try {
      const res = await fetch("/api/tracks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, artist, lyrics, filename: file.name, released }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || res.statusText);
      trackId = data.track.id as string;

      setMsg("Se încarcă fișierul în stocarea privată…");
      const { error } = await sb.storage.from(data.upload.bucket || STORAGE_BUCKET).upload(data.upload.path, file, {
        contentType: file.type || "audio/mpeg",
        upsert: false,
      });
      if (error) throw new Error(error.message);

      setMsg("Pornesc analiza…");
      await fetch(`/api/tracks/${trackId}/analyze`, { method: "POST" }).catch(() => null);
      router.push(`/tracks/${trackId}`);
      router.refresh();
    } catch (err) {
      if (trackId) await fetch(`/api/tracks/${trackId}`, { method: "DELETE" }).catch(() => null);
      setPhase("error");
      setMsg(err instanceof Error ? err.message : "Încărcarea a eșuat");
    }
  }

  if (!file || phase === "idle") {
    return (
      <div
        className="dropzone"
        role="button"
        tabIndex={0}
        aria-label="Alege fișierul audio"
        style={{ cursor: "pointer", borderColor: over ? "var(--accent)" : undefined }}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}
      >
        <Icon d={UPLOAD_PATH} size={36} stroke="var(--accent)" width={1.6} />
        <div className="display" style={{ fontSize: 19, fontWeight: 600 }}>Trage piesa aici</div>
        <div className="sub">wav, mp3, aiff, flac · până la {MAX_MB} MB · rămâne în stocare privată</div>
        {msg ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{msg}</div> : null}
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
      </div>
    );
  }

  const busy = phase === "uploading";
  return (
    <form className="card stack" onSubmit={upload} style={{ gap: 12 }}>
      <div className="row-between">
        <div className="label">Piesă nouă</div>
        <span className="mono c-muted" style={{ fontSize: 12 }}>{file.name} · {(file.size / 1048576).toFixed(1)} MB</span>
      </div>
      <label htmlFor="up-title" className="sr-only">Titlu</label>
      <input id="up-title" className="input" required maxLength={200} placeholder="Titlul piesei" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
      <label htmlFor="up-artist" className="sr-only">Artist</label>
      <input id="up-artist" className="input" maxLength={200} placeholder="Artist (opțional)" value={artist} onChange={(e) => setArtist(e.target.value)} disabled={busy} />
      <label htmlFor="up-lyrics" className="sr-only">Versuri</label>
      <textarea id="up-lyrics" className="textarea" rows={3} placeholder="Versuri (opțional, ajută la găsirea hook-ului)" value={lyrics} onChange={(e) => setLyrics(e.target.value)} disabled={busy} />
      <label className="row" style={{ gap: 8, fontSize: 13, cursor: "pointer" }}>
        <input type="checkbox" checked={released} onChange={(e) => setReleased(e.target.checked)} disabled={busy} />
        Piesa e deja lansată <span className="c-muted">(nebifat = nelansată, se poate schimba oricând de pe pagina piesei)</span>
      </label>
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn" disabled={busy} onClick={() => { setFile(null); setPhase("idle"); setMsg(null); }}>Renunță</button>
        <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={busy || !title.trim()}>{busy ? "Se încarcă…" : "Încarcă și analizează"}</button>
      </div>
      {msg ? <div role={phase === "error" ? "alert" : "status"} className={phase === "error" ? "c-red" : "c-muted"} style={{ fontSize: 13 }}>{msg}</div> : null}
    </form>
  );
}
