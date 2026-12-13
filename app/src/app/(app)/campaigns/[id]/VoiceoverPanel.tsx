"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, SPARK_PATH, UPLOAD_PATH } from "@/components/Icon";
import { supabaseBrowser } from "@/lib/supabase/client";

const BUCKET = "hookfactory-campaigns";
const MAX_MB = 20;
const WPS: Record<string, number> = { ro: 2.3, en: 2.5, es: 2.6 }; // cuvinte / s la viteza 1.0 (ca pe worker)
const TAIL_S = 1; // ultima secundă rămâne pentru logo

type Video = { id: string; url: string | null; label: string };
type Voice = { voice_id: string; name: string | null; category: string | null; labels: Record<string, string>; preview_url: string | null };
type Source = "tts" | "mp3";
type Fit = { voice_s: number; room_s: number; speed: number; calls: number; text: string; shortened: boolean; tempo: number; fits: boolean };
type Line = { stari: string[]; text: string; nota?: string };
const TAG_RE = /\[([^\[\]]{1,40})\]/g;
const PAUSE_S: Record<string, number> = { pause: 0.5, "short pause": 0.3, "long pause": 1 };
const cleanTag = (t: string) => t.trim().replace(/^\[|\]$/g, "").toLowerCase().replace(/\s+/g, " ");
const buildText = (ls: Line[]) =>
  ls.map((l) => `${l.stari.map(cleanTag).filter(Boolean).map((t) => `[${t}]`).join(" ")} ${l.text.trim()}`.trim()).join(" ");
const stripTags = (t: string) => t.replace(TAG_RE, " ").replace(/\s{2,}/g, " ").trim();
const pauseS = (t: string) => [...t.matchAll(TAG_RE)].reduce((a, m) => a + (PAUSE_S[m[1].trim().toLowerCase()] ?? 0), 0);
type Prep = { replici?: Line[]; model?: string; script: string; tts_text: string; voce: string; de_ce_vocea: string; setari: { stability: number; style: number; speed: number }; start_s: number; secunde_estimate: number; room_s: number };

const LANGS = [
  { v: "ro", label: "Română" },
  { v: "en", label: "English" },
  { v: "es", label: "Español" },
];

/**
 * Voiceover peste un video al campaniei: MP3 încărcat sau voce ElevenLabs (text scris de mână sau de AI).
 * Workerul mixează vocea (sunetul original coboară cât vorbește) și salvează un video nou, care intră la aprobare.
 */
export function VoiceoverPanel({ id, videos, durationS }: { id: string; videos: Video[]; durationS: number }) {
  const router = useRouter();
  const [videoId, setVideoId] = useState(videos[0]?.id ?? "");
  const [source, setSource] = useState<Source>("tts");
  const [file, setFile] = useState<File | null>(null);
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voicesErr, setVoicesErr] = useState<string | null>(null);
  const [voiceId, setVoiceId] = useState("");
  const [text, setText] = useState("");
  const [lang, setLang] = useState("ro");
  const [tone, setTone] = useState("");
  const [bg, setBg] = useState(35);
  const [offset, setOffset] = useState(0.3);
  const [videoS, setVideoS] = useState<number>(durationS);
  const [speed, setSpeed] = useState(1);
  const [stability, setStability] = useState(0.45);
  const [style, setStyle] = useState(0.3);
  const [fit, setFit] = useState(true);
  const [prep, setPrep] = useState<Prep | null>(null);
  const [lines, setLinesRaw] = useState<Line[] | null>(null);
  const [tagged, setTagged] = useState(true); // Eleven v4: stări ca taguri, fără viteză / stil
  const setLines = (ls: Line[] | null) => { setLinesRaw(ls); if (ls) setText(buildText(ls)); };
  const editLine = (i: number, patch: Partial<Line>) => lines && setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const [phase, setPhase] = useState<"idle" | "script" | "upload" | "sending" | "running">("idle");
  const [job, setJob] = useState<{ id: string; phase?: string | null; elapsed_s?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const preview = useRef<HTMLAudioElement | null>(null);

  // vocile ElevenLabs: o singură dată, când se deschide sursa „ElevenLabs”
  useEffect(() => {
    if (source !== "tts" || voices || voicesErr) return;
    fetch("/api/voices", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(d?.error || r.statusText);
        setVoices(d.voices as Voice[]);
        setTagged(d.tagged !== false);
        if (d.voices?.[0]) setVoiceId(d.voices[0].voice_id);
      })
      .catch((e) => setVoicesErr(e instanceof Error ? e.message : "ElevenLabs indisponibil"));
  }, [source, voices, voicesErr]);

  // durata reală a video-ului ales (pentru cât text încape)
  useEffect(() => {
    const v = videos.find((x) => x.id === videoId);
    if (!v?.url) return;
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => Number.isFinite(el.duration) && el.duration > 0 && setVideoS(Math.round(el.duration * 10) / 10);
    el.src = v.url;
  }, [videoId, videos]);

  // cât lucrează workerul: întreabă la 4 s
  useEffect(() => {
    if (!job || phase !== "running") return;
    let stop = false;
    const tick = async () => {
      const r = await fetch(`/api/campaigns/${id}/voiceover?job=${job.id}`, { cache: "no-store" }).catch(() => null);
      const d = r ? await r.json().catch(() => null) : null;
      if (stop || !d) return;
      if (!r?.ok) { setError(d.error || "Verificarea a eșuat"); setPhase("idle"); return; }
      if (d.status === "running") return setJob((j) => (j ? { ...j, phase: d.phase, elapsed_s: d.elapsed_s } : j));
      setPhase("idle");
      setJob(null);
      if (d.status === "failed") return setError(d.error);
      const f = d.fit as Fit | null;
      if (f?.shortened) { setLinesRaw(null); setText(f.text); }
      const fitMsg = f
        ? " " + [
            `Vocea: ${f.voice_s}s din ${f.room_s}s disponibile`,
            !tagged ? `viteză ${f.speed}` : "",
            f.tempo > 1 ? `accelerată ×${f.tempo}` : "",
            `${f.calls} ${f.calls === 1 ? "generare" : "generări"} ElevenLabs`,
            f.shortened ? "textul a fost scurtat ca să încapă (vezi mai sus)" : "",
          ].filter(Boolean).join(" · ") + "."
        : "";
      setDone(d.cut_s > 0.2 ? `Gata, dar vocea era cu ${d.cut_s}s mai lungă decât video-ul și a fost tăiată la final.${fitMsg}` : `Gata. Video-ul cu voce e mai jos, în „Toate video-urile”, și a intrat la aprobare.${fitMsg}`);
      router.refresh();
    };
    void tick();
    const iv = setInterval(tick, 4000);
    return () => { stop = true; clearInterval(iv); };
  }, [job, phase, id, router]);

  const spoken = stripTags(text);
  const words = spoken ? spoken.split(/\s+/).length : 0;
  const speechS = words / ((WPS[lang] ?? 2.4) * (tagged ? 1 : speed)) + pauseS(text);
  const room = Math.max(0, videoS - offset - TAIL_S);
  const tooLong = source === "tts" && speechS > room + 0.3;
  const busy = phase !== "idle";
  const ready = !!videoId && (source === "mp3" ? !!file : !!text.trim() && !!voiceId);

  async function writeScript() {
    setError(null);
    setPhase("script");
    try {
      const r = await fetch(`/api/campaigns/${id}/voiceover/script`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang, tone: tone.trim() || undefined, duration_s: Math.max(3, videoS) }),
      });
      const d = (await r.json().catch(() => null)) as (Prep & { error?: string }) | null;
      if (!r.ok || !d) throw new Error(d?.error || r.statusText);
      setPrep(d);
      if (d.replici?.length) setLines(d.replici);
      else { setLinesRaw(null); setText(d.tts_text || d.script); }
      if (d.voce && voices?.some((v) => v.voice_id === d.voce)) setVoiceId(d.voce);
      setSpeed(d.setari.speed);
      setStability(d.setari.stability);
      setStyle(d.setari.style);
      setOffset(d.start_s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scriptul a eșuat");
    } finally {
      setPhase("idle");
    }
  }

  function playVoice() {
    const v = voices?.find((x) => x.voice_id === voiceId);
    if (!v?.preview_url) return;
    preview.current?.pause();
    preview.current = new Audio(v.preview_url);
    void preview.current.play();
  }

  async function start() {
    if (!ready || busy) return;
    setError(null);
    setDone(null);
    try {
      let audio_key: string | undefined;
      if (source === "mp3" && file) {
        if (file.size > MAX_MB * 1024 * 1024) throw new Error(`MP3-ul are peste ${MAX_MB} MB.`);
        setPhase("upload");
        const sb = supabaseBrowser();
        if (!sb) throw new Error("Supabase indisponibil");
        const { data: u } = await sb.auth.getUser();
        if (!u.user) throw new Error("Nu ești logat.");
        audio_key = `${u.user.id}/campaigns/${id}/voice/up_${Date.now()}.mp3`;
        const { error: upErr } = await sb.storage.from(BUCKET).upload(audio_key, file, { contentType: "audio/mpeg", upsert: false });
        if (upErr) throw new Error(`${file.name}: ${upErr.message}`);
      }
      setPhase("sending");
      const r = await fetch(`/api/campaigns/${id}/voiceover`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_asset_id: videoId, bg: bg / 100, offset_s: offset, ...(audio_key ? { audio_key } : { text: text.trim(), voice_id: voiceId, lang, speed, stability, style, fit }) }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || r.statusText);
      setJob({ id: d.job_id });
      setPhase("running");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Voiceover eșuat");
      setPhase("idle");
    }
  }

  const seg = (on: boolean) => ({ className: `btn btn-sm${on ? " btn-primary" : ""}`, "aria-pressed": on });
  const label = { fontSize: 13, color: "var(--fg-3)" } as const;

  return (
    <section className="card stack">
      <div className="row-between">
        <h2 className="h3">Voiceover</h2>
        <span className="pill pill-mono">{source === "tts" ? "ElevenLabs" : "MP3"} · ffmpeg</span>
      </div>

      {videos.length > 1 ? (
        <div className="stack-sm" style={{ gap: 6 }}>
          <label htmlFor="vo-video" style={label}>Peste ce video</label>
          <select id="vo-video" className="input" value={videoId} onChange={(e) => setVideoId(e.target.value)} disabled={busy}>
            {videos.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </div>
      ) : null}

      <div className="wrap" style={{ gap: 6 }}>
        <button type="button" {...seg(source === "tts")} onClick={() => setSource("tts")} disabled={busy}>Generez cu ElevenLabs</button>
        <button type="button" {...seg(source === "mp3")} onClick={() => setSource("mp3")} disabled={busy}>Încarc un MP3</button>
      </div>

      {source === "mp3" ? (
        <label className="btn" style={{ alignSelf: "flex-start", cursor: busy ? "default" : "pointer" }}>
          <Icon d={UPLOAD_PATH} size={16} />
          {file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "Alege fișierul MP3"}
          <input type="file" accept="audio/mpeg,.mp3" hidden disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      ) : (
        <div className="stack-sm" style={{ gap: 10 }}>
          {voicesErr ? (
            <div className="c-red" style={{ fontSize: 13 }}>Vocile ElevenLabs nu s-au încărcat: {voicesErr}</div>
          ) : (
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <select aria-label="Vocea" className="input" style={{ maxWidth: 360 }} value={voiceId} onChange={(e) => setVoiceId(e.target.value)} disabled={busy || !voices}>
                {!voices ? <option>Se încarcă vocile…</option> : null}
                {voices?.map((v) => (
                  <option key={v.voice_id} value={v.voice_id}>
                    {v.name}{v.category && v.category !== "premade" ? ` (${v.category})` : ""}{v.labels?.gender ? ` · ${v.labels.gender}` : ""}{v.labels?.accent ? ` · ${v.labels.accent}` : ""}
                  </option>
                ))}
              </select>
              {voices?.find((x) => x.voice_id === voiceId)?.preview_url ? <button type="button" className="btn btn-sm" onClick={playVoice}>▶ Ascultă vocea</button> : null}
            </div>
          )}

          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select aria-label="Limba" className="input" style={{ width: 130 }} value={lang} onChange={(e) => setLang(e.target.value)} disabled={busy}>
              {LANGS.map((l) => <option key={l.v} value={l.v}>{l.label}</option>)}
            </select>
            <input className="input" style={{ flex: "1 1 200px" }} placeholder="ton (opțional): cald, ironic, șoptit…" maxLength={200} value={tone} onChange={(e) => setTone(e.target.value)} disabled={busy} />
            <button type="button" className="btn btn-sm" onClick={writeScript} disabled={busy}>
              <Icon d={SPARK_PATH} size={14} /> {phase === "script" ? "Pregătesc…" : prep ? "Pregătește din nou cu AI" : "Pregătește vocea cu AI"}
            </button>
          </div>

          {prep ? (
            <div className="sub" style={{ padding: 10, borderRadius: 10, background: "var(--bg-2)" }}>
              <b style={{ color: "var(--fg)" }}>AI a ales vocea {voices?.find((v) => v.voice_id === prep.voce)?.name ?? "—"}</b> · {prep.de_ce_vocea}
              <br />{lines ? "Fiecare replică are stările ei (taguri ElevenLabs v4, în engleză), care spun cum se rostește. Textul e pregătit pentru citire (numere în litere, pauze). Poți schimba orice." : "Textul de mai jos e pregătit pentru citire. Setările și startul au fost alese de AI; le poți schimba."}
            </div>
          ) : (
            <div className="sub">AI-ul scrie textul pe măsura clipului, îl pregătește pentru ElevenLabs, alege vocea potrivită din contul tău și setările ei.</div>
          )}
          {lines ? (
            <div className="stack-sm" style={{ gap: 8 }}>
              {lines.map((l, i) => (
                <div key={i} className="stack-sm" style={{ gap: 4, padding: 10, borderRadius: 10, border: "1px solid var(--line)" }}>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="mono c-muted" style={{ fontSize: 12 }}>{i + 1}</span>
                    <input className="input" style={{ height: 32, fontSize: 12, flex: "0 1 280px" }} aria-label={`Stările replicii ${i + 1}`}
                      value={l.stari.join(", ")} disabled={busy} placeholder="stări: warmly, softly"
                      onChange={(e) => editLine(i, { stari: e.target.value.split(",").map((t) => t.trimStart()) })} />
                    <span className="mono" style={{ fontSize: 12, color: "var(--violet)" }}>{l.stari.map(cleanTag).filter(Boolean).map((t) => `[${t}]`).join(" ")}</span>
                    {l.nota ? <span className="c-muted" style={{ fontSize: 12 }}>· {l.nota}</span> : null}
                  </div>
                  <input className="input" style={{ height: 36 }} aria-label={`Replica ${i + 1}`} value={l.text} disabled={busy}
                    onChange={(e) => editLine(i, { text: e.target.value })} />
                </div>
              ))}
              <details>
                <summary className="sub" style={{ cursor: "pointer" }}>Ce primește ElevenLabs</summary>
                <pre className="mono" style={{ fontSize: 12, whiteSpace: "pre-wrap", margin: "6px 0 0" }}>{text}</pre>
              </details>
              <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setLinesRaw(null)} disabled={busy}>Editează ca text liber</button>
            </div>
          ) : (
            <textarea className="textarea" rows={4} maxLength={2500} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
              placeholder={tagged ? "Textul citit de voce. Poți pune stări în engleză, în paranteze: [warmly] Mă întorc aici. [short pause] [proud] …" : "Textul citit de voce peste video."} />
          )}
          <div className="sub" style={tooLong ? { color: "var(--amber)" } : undefined}>
            {words} cuvinte · ~{speechS.toFixed(1)}s de vorbit · încap {room.toFixed(1)}s (ultima secundă rămâne pentru logo)
            {tooLong ? (fit ? " · puțin lung: la generare scurtez textul sau accelerez ușor ca să încapă" : " · prea lung, finalul se va tăia") : ""}
          </div>
          <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
            {!tagged ? <label className="stack-sm" style={{ gap: 4, ...label }}>
              Viteză: {speed.toFixed(2)}×
              <input type="range" min={0.7} max={1.2} step={0.01} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} disabled={busy} />
            </label> : null}
            <label className="stack-sm" style={{ gap: 4, ...label }}>
              Stabilitate: {stability.toFixed(2)}{tagged ? " (mic = stările ies mai tare)" : ""}
              <input type="range" min={0.1} max={0.8} step={0.01} value={stability} onChange={(e) => setStability(Number(e.target.value))} disabled={busy} />
            </label>
            {!tagged ? <label className="stack-sm" style={{ gap: 4, ...label }}>
              Expresivitate: {style.toFixed(2)}
              <input type="range" min={0} max={0.7} step={0.01} value={style} onChange={(e) => setStyle(Number(e.target.value))} disabled={busy} />
            </label> : null}
          </div>
          <label className="row" style={{ gap: 6, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} disabled={busy} />
            Garantează că încape pe clip (măsor vocea generată; dacă e lungă, {tagged ? "" : "cresc viteza, "}scurtez textul cu AI păstrând stările sau o accelerez ușor; maximum 3 generări)
          </label>
        </div>
      )}

      <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
        <label className="stack-sm" style={{ gap: 4, ...label }}>
          Sunetul original: {bg}%
          <input type="range" min={0} max={100} step={5} value={bg} onChange={(e) => setBg(Number(e.target.value))} disabled={busy} />
        </label>
        <label className="stack-sm" style={{ gap: 4, ...label }}>
          Vocea începe la: {offset.toFixed(1)}s
          <input type="range" min={0} max={Math.max(1, Math.floor(videoS) - 1)} step={0.1} value={offset} onChange={(e) => setOffset(Number(e.target.value))} disabled={busy} />
        </label>
      </div>
      <div className="sub">Video-ul are {videoS}s. Cât vorbește vocea, sunetul original coboară automat. Imaginea rămâne neatinsă.</div>

      {phase === "running" ? (
        <div className="row" style={{ gap: 10 }} role="status">
          <span className="dot" style={{ background: "var(--violet)", animation: "pulse 1.2s infinite" }} />
          <span>{job?.phase === "tts" ? (fit ? "ElevenLabs generează vocea și verific că încape…" : "ElevenLabs generează vocea…") : "Mixez vocea peste video…"}{job?.elapsed_s ? ` · ${job.elapsed_s}s` : ""}</span>
        </div>
      ) : null}
      {error ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{error}</div> : null}
      {done ? <div role="status" style={{ fontSize: 13, color: "var(--accent)" }}>{done}</div> : null}

      <button type="button" className="btn btn-primary" style={{ alignSelf: "flex-start" }} onClick={start} disabled={!ready || busy}>
        {phase === "upload" ? "Încarc MP3-ul…" : phase === "sending" ? "Trimit…" : phase === "running" ? "Se lucrează…" : "Adaugă voiceover"}
      </button>
    </section>
  );
}
