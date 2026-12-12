"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, REDO_PATH, SPARK_PATH } from "@/components/Icon";
import type { VideoPromptMeta } from "@/lib/campaigns";

const DURATIONS = [10, 15, 20];

/**
 * Brief-ul liber al artistului -> prompt video regizat (worker /campaign-prompt, OpenAI cu vision).
 * Se generează automat prima dată; apoi se poate edita, salva, regenera cu o indicație în plus, copia.
 */
export function VideoPromptPanel({ id, brief, initial, initialMeta }: { id: string; brief: string; initial: string | null; initialMeta: VideoPromptMeta | null }) {
  const [text, setText] = useState(initial ?? "");
  const [saved, setSaved] = useState(initial ?? "");
  const [meta, setMeta] = useState<VideoPromptMeta | null>(initialMeta);
  const [duration, setDuration] = useState(initialMeta?.duration_s && DURATIONS.includes(initialMeta.duration_s) ? initialMeta.duration_s : 20);
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState<"gen" | "save" | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const started = useRef(false);

  async function generate(withExtra = false) {
    setBusy("gen");
    setMsg({ text: "OpenAI se uită la poze și scrie regia… (~20-40 s)" });
    try {
      const res = await fetch(`/api/campaigns/${id}/video-prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duration_s: duration, extra: withExtra ? extra : null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setText(data.video_prompt);
      setSaved(data.video_prompt);
      setMeta(data.meta);
      setMsg(null);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : "Generarea a eșuat", error: true });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    try {
      const res = await fetch(`/api/campaigns/${id}/video-prompt`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_prompt: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setSaved(data.video_prompt);
      setMeta(data.meta);
      setMsg({ text: "Salvat." });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : "Salvarea a eșuat", error: true });
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!initial && !started.current) {
      started.current = true;
      void generate();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = text !== saved;

  return (
    <section className="card stack">
      <div className="row-between">
        <h2 className="h3">Regia reclamei</h2>
        {meta ? (
          <span className="row" style={{ gap: 6 }}>
            {meta.duration_s ? <span className="pill pill-mono">{meta.duration_s}s</span> : null}
            {meta.shots ? <span className="pill pill-mono">{meta.shots} cadre</span> : null}
            {meta.edited ? <span className="pill pill-amber">editat</span> : <span className="pill pill-violet">AI</span>}
          </span>
        ) : null}
      </div>

      <div className="stack-sm">
        <span className="label">Ce ai cerut</span>
        <div className="body-text" style={{ whiteSpace: "pre-wrap", padding: "10px 12px", borderRadius: 10, background: "var(--bg-2)", border: "1px solid var(--line)" }}>{brief}</div>
      </div>

      {meta?.summary_ro ? <div className="sub">{meta.summary_ro}</div> : null}

      {busy === "gen" && !text ? (
        <div className="stack-sm" aria-busy="true">
          {[90, 100, 96, 100, 70].map((w, i) => (
            <div key={i} style={{ height: 12, width: `${w}%`, borderRadius: 6, background: "var(--hover)", opacity: 0.7 }} />
          ))}
        </div>
      ) : (
        <textarea
          className="textarea mono"
          rows={16}
          style={{ fontSize: 13, lineHeight: 1.55 }}
          value={text}
          placeholder="Promptul video apare aici."
          onChange={(e) => setText(e.target.value)}
          disabled={!!busy}
          aria-label="Prompt video"
        />
      )}

      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm btn-primary" onClick={save} disabled={!dirty || !!busy}>{busy === "save" ? "Se salvează…" : "Salvează"}</button>
        <button type="button" className="btn btn-sm" onClick={() => { void navigator.clipboard.writeText(text); setMsg({ text: "Copiat." }); }} disabled={!text}>Copiază</button>
        {dirty ? <button type="button" className="btn btn-sm" onClick={() => setText(saved)} disabled={!!busy}>Renunță la modificări</button> : null}
      </div>

      <div className="divided stack-sm">
        <span className="label">Regenerează</span>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <div className="seg" role="group" aria-label="Durată">
            {DURATIONS.map((d) => (
              <button key={d} type="button" aria-pressed={duration === d} onClick={() => setDuration(d)} disabled={!!busy}>{d}s</button>
            ))}
          </div>
          <input
            className="input"
            style={{ flex: "1 1 240px", width: "auto", height: 42 }}
            maxLength={1000}
            placeholder="Indicație în plus (opțional): ex. mai mult dans, noaptea, fără vânt…"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            disabled={!!busy}
          />
          <button type="button" className="btn btn-violet" onClick={() => generate(true)} disabled={!!busy}>
            <Icon d={text ? REDO_PATH : SPARK_PATH} size={16} /> {busy === "gen" ? "Se scrie…" : text ? "Regenerează" : "Generează"}
          </button>
        </div>
        {dirty && text ? <span className="sub">Regenerarea înlocuiește modificările nesalvate.</span> : null}
      </div>

      {msg ? <div role={msg.error ? "alert" : "status"} className={msg.error ? "c-red" : "c-muted"} style={{ fontSize: 13 }}>{msg.text}</div> : null}
    </section>
  );
}
