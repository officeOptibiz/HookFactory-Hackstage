"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DEMO_TRACK_ID } from "@/lib/routes";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Logo } from "../Icon";

function authError(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  if (/invalid login credentials/i.test(m)) return "Email sau parolă greșite.";
  if (/email not confirmed/i.test(m)) return "Confirmă întâi adresa de email (vezi linkul primit).";
  if (/already registered/i.test(m)) return "Există deja un cont cu acest email. Folosește „Intră”.";
  if (/rate limit/i.test(m)) return "Prea multe încercări. Mai încearcă peste un minut.";
  return m || "Nu s-a putut face conectarea.";
}

const WORDS = ["Demucs", "Whisper pe cuvânt", "librosa", "concepte JSON", "ffmpeg 9:16", "AudioSeal", "magic link", "Buffer"];
const STEPS = [
  { n: "01", t: "Urci piesa", d: "Plus versuri și poze, opțional. Totul în stocare privată, cu link semnat care expiră." },
  { n: "02", t: "Găsim hook-ul", d: "Vocea izolată și versurile cu timestamp dau 3 candidați de 15–20 s. LLM-ul îi ordonează și explică alegerea." },
  { n: "03", t: "Randăm clipuri", d: "Trei template-uri: karaoke, POV, montaj pe beat. Subtitrări la nivel de cuvânt." },
  { n: "04", t: "Aprobi și programezi", d: "Aprobare de pe telefon, apoi direct în coada Buffer." },
];
const N_BARS = 72;

export function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const [p, setP] = useState({ x: 900, y: 300, w: 1440 });
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [fine, setFine] = useState(true); // pointer: fine (mouse); off on touch

  useEffect(() => {
    setFine(window.matchMedia("(pointer: fine)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (rootRef.current) setP((s) => ({ ...s, w: rootRef.current!.clientWidth, x: rootRef.current!.clientWidth * 0.62 }));
    return () => cancelAnimationFrame(raf.current);
  }, []);

  const onMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!fine) return;
    const r = e.currentTarget.getBoundingClientRect();
    const next = { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; setP(next); });
  }, [fine]);

  const nx = Math.max(-0.5, Math.min(0.5, p.x / p.w - 0.5));
  const ny = Math.max(-0.5, Math.min(0.5, p.y / 900 - 0.5));
  const px = (k: number) => `${(nx * k).toFixed(1)}px`;
  const py = (k: number) => `${(ny * k).toFixed(1)}px`;

  const inner = Math.min(p.w, 1280) - 64;
  const left = (p.w - inner) / 2;
  const bars = Array.from({ length: N_BARS }, (_, i) => {
    const c = left + ((i + 0.5) / N_BARS) * inner;
    const near = fine ? Math.max(0, 1 - Math.abs(p.x - c) / 200) : 0;
    const base = 0.22 + 0.5 * Math.abs(Math.sin(i * 0.41) * Math.cos(i * 0.13));
    return {
      h: `${Math.round(Math.min(1, base + near * 0.6) * 100)}%`,
      c: near > 0.15 ? "var(--accent)" : i % 9 === 0 ? "var(--violet)" : "#2C2C36",
      d: `${(-(i % 12) * 0.13).toFixed(2)}s`,
    };
  });

  const [mode, setMode] = useState<"signin" | "signup" | "magic">("signin");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("auth") === "error") setErr("Link-ul de conectare a expirat sau a fost deja folosit.");
  }, []);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setNote(null);
    const sb = supabaseBrowser();
    if (!sb) { setSent(true); return; } // mock mode: no auth backend
    const next = new URLSearchParams(window.location.search).get("next") || "/tracks";
    const redirect = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    setBusy(true);
    try {
      if (mode === "magic") {
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        setSent(true);
      } else if (mode === "signup") {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        if (data.session) window.location.assign(next);
        else setNote("Cont creat. Confirmă adresa din emailul primit, apoi intră cu parola.");
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        window.location.assign(next);
      }
    } catch (e) {
      setErr(authError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={rootRef} className="landing" onMouseMove={onMove}>
      <div aria-hidden="true" className="landing-glow" style={{ left: p.x, top: p.y }} />
      <div aria-hidden="true" className="landing-grid" />

      <div className="container">
        <nav aria-label="Navigare" className="landing-nav">
          <Link href="/" className="brand" style={{ padding: 0 }}>
            <Logo />
            <span className="brand-name">Hook Factory</span>
          </Link>
          <div className="landing-nav-links">
            <a href="#cum">Cum funcționează</a>
            <a href="#securitate">Securitate</a>
            <a href="#pilot">Pilot pentru labeluri</a>
            <a href="#login" className="btn btn-lift" style={{ height: 40, padding: "0 16px", borderColor: "#34343E", background: "transparent" }}>Intră în cont</a>
          </div>
        </nav>

        <section className="hero">
          <div className="hero-copy">
            <div className="pill anim-up" style={{ alignSelf: "flex-start", padding: "6px 12px", fontSize: 13, background: "var(--card)", borderColor: "var(--line-3)", whiteSpace: "normal" }}>
              <span className="dot anim-blink" style={{ background: "var(--accent)" }} />Content automat pentru artiști · HACKSTAGE 2026
            </div>
            <h1 className="hero-title anim-up" style={{ animationDelay: ".08s" }}>
              Urci piesa.<br />Noi găsim <span className="c-accent">hook-ul</span>.<br />Nimic nu scapă.
            </h1>
            <p className="hero-lead anim-up" style={{ animationDelay: ".16s" }}>
              Hook Factory ascultă semnalul audio și versurile, propune concepte și randează clipuri 9:16 din materialele artistului. Labelul aprobă de pe telefon, iar fiecare preview poartă un watermark care arată de unde a scăpat.
            </p>
            <div className="wrap anim-up" style={{ gap: 12, animationDelay: ".24s" }}>
              <a href="#login" className="btn btn-lg btn-primary btn-lift" style={{ padding: "0 24px" }}>
                Începe cu o piesă
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </a>
              <a href="#cum" className="btn btn-lg btn-lift" style={{ padding: "0 24px", borderColor: "#34343E", background: "transparent", fontWeight: 500 }}>Vezi demo-ul de 60 s</a>
            </div>
          </div>

          <div id="login" className="hero-art">
            <div className="float-card anim-float" aria-hidden="true" style={{ left: 0, top: 10, width: 120, height: 214, background: "#2B2350", border: "1px solid #3B3270", fontSize: 13, transform: `translate(${px(-60)}, ${py(-50)}) rotate(-8deg)` }}>
              <span>ține-mă <span className="c-accent">aproape</span></span>
            </div>
            <div className="float-card anim-float" aria-hidden="true" style={{ right: -10, bottom: 0, width: 110, height: 196, background: "#3A2218", border: "1px solid #5A3424", fontSize: 12, animationDelay: "-3s", transform: `translate(${px(50)}, ${py(60)}) rotate(7deg)` }}>
              POV: e 2 noaptea și…
            </div>
            <div className="anim-float mono" aria-hidden="true" style={{ position: "absolute", right: 10, top: -10, padding: "8px 12px", borderRadius: 10, background: "var(--card)", border: "1px solid var(--line-3)", fontSize: 12, color: "var(--fg-3)", animationDelay: "-1.5s", transform: `translate(${px(-30)}, ${py(30)})`, transition: "transform .3s ease-out" }}>
              hook 0:52–1:09 · <span className="c-accent">0.91</span>
            </div>

            <div className="login-card anim-up" style={{ animationDelay: ".3s", transform: `perspective(900px) rotateX(${(ny * -8).toFixed(2)}deg) rotateY(${(nx * 10).toFixed(2)}deg)` }}>
              {!sent ? (
                <form className="stack" onSubmit={send} style={{ gap: 16 }}>
                  <div>
                    <h2 className="display" style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" }}>{mode === "signup" ? "Creează cont" : "Intră în Hook Factory"}</h2>
                    <div style={{ fontSize: 14, color: "var(--fg-4)", marginTop: 6 }}>
                      {mode === "magic" ? "Fără parolă. Primești un link de conectare pe email." : "Email și parolă. Piesele tale rămân doar ale tale."}
                    </div>
                  </div>
                  <div className="row" role="tablist" aria-label="Mod de conectare" style={{ gap: 6 }}>
                    {([["signin", "Intră"], ["signup", "Cont nou"], ["magic", "Magic link"]] as const).map(([id, label]) => (
                      <button key={id} type="button" role="tab" className="tab" aria-selected={mode === id} aria-pressed={mode === id} onClick={() => { setMode(id); setErr(null); setNote(null); }}>{label}</button>
                    ))}
                  </div>
                  <label htmlFor="em" style={{ fontSize: 13, color: "var(--fg-3)", marginBottom: -8 }}>Email de lucru</label>
                  <input id="em" type="email" required autoComplete="email" className="input" style={{ height: 48, background: "var(--bg)", borderColor: "var(--line-3)", fontSize: 15 }} placeholder="nume@label.ro" value={email} onChange={(e) => setEmail(e.target.value)} />
                  {mode !== "magic" ? (
                    <>
                      <label htmlFor="pw" style={{ fontSize: 13, color: "var(--fg-3)", marginBottom: -8 }}>Parolă</label>
                      <input id="pw" type="password" required minLength={8} autoComplete={mode === "signup" ? "new-password" : "current-password"} className="input" style={{ height: 48, background: "var(--bg)", borderColor: "var(--line-3)", fontSize: 15 }} placeholder={mode === "signup" ? "minim 8 caractere" : ""} value={password} onChange={(e) => setPassword(e.target.value)} />
                    </>
                  ) : null}
                  <button type="submit" disabled={busy} className="btn btn-primary btn-lift" style={{ height: 48, fontSize: 15, opacity: busy ? 0.6 : 1 }}>
                    {busy ? "Se trimite…" : mode === "magic" ? "Trimite magic link" : mode === "signup" ? "Creează cont" : "Intră"}
                  </button>
                  {err ? <div role="alert" className="c-red" style={{ fontSize: 13 }}>{err}</div> : null}
                  {note ? <div role="status" className="c-accent" style={{ fontSize: 13, lineHeight: 1.5 }}>{note}</div> : null}
                  <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>Piesele nelansate stau în stocare privată, cu jurnal complet de acces.</div>
                </form>
              ) : (
                <div className="stack" style={{ gap: 16 }}>
                  <div style={{ width: 48, height: 48, borderRadius: 12, background: "#1E2A12", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>
                  </div>
                  <h2 className="display" style={{ fontSize: 24, fontWeight: 700 }}>Verifică-ți emailul</h2>
                  <div style={{ fontSize: 14, color: "#B4B4BE", lineHeight: 1.55 }}>
                    Ți-am trimis un link de conectare{email ? <> la <b>{email}</b></> : null}. Merge o singură dată.
                  </div>
                  {supabaseBrowser() ? null : <Link href={`/tracks/${DEMO_TRACK_ID}`} className="btn btn-primary btn-lift" style={{ height: 48 }}>Deschide aplicația (demo)</Link>}
                  <button type="button" className="btn" style={{ background: "transparent", color: "var(--fg-3)" }} onClick={() => setSent(false)}>Folosește alt email</button>
                </div>
              )}
            </div>
          </div>
        </section>

        <div aria-hidden="true" className="eq">
          {bars.map((b, i) => (
            <div key={i} style={{ height: b.h }}>
              <div style={{ background: b.c, animationDelay: b.d }} />
            </div>
          ))}
        </div>
      </div>

      <div aria-hidden="true" className="marquee">
        <div className="marquee-track">
          {WORDS.concat(WORDS).map((w, i) => (
            <span key={i}>{w}<span className="dot" style={{ background: "var(--accent)" }} /></span>
          ))}
        </div>
      </div>

      <div className="container stack" style={{ paddingTop: 88, paddingBottom: 64, gap: 72 }}>
        <section id="cum" className="stack" style={{ gap: 28 }}>
          <h2 className="section-title">De la fișier wav la coada Buffer, în patru pași.</h2>
          <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            {STEPS.map((s, k) => (
              <article key={s.n} className="card stack" style={{ padding: 24, gap: 12, transform: `translate(${px((k - 1.5) * 6)}, ${py(8 + k * 3)})`, transition: "transform .4s ease-out" }}>
                <span className="mono c-accent" style={{ fontSize: 13 }}>{s.n}</span>
                <span className="display" style={{ fontSize: 20, fontWeight: 600 }}>{s.t}</span>
                <span style={{ fontSize: 14, color: "var(--fg-4)", lineHeight: 1.55 }}>{s.d}</span>
              </article>
            ))}
          </div>
        </section>

        <section id="securitate" className="wrap">
          <div className="card stack" style={{ flex: "1.4 1 460px", padding: 32, borderRadius: 20 }}>
            <span className="label" style={{ color: "var(--red)", letterSpacing: "0.1em" }}>Securitate la nivel de label</span>
            <h3 className="display" style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>Un watermark inaudibil pentru fiecare destinatar.</h3>
            <p style={{ margin: 0, color: "#B4B4BE", lineHeight: 1.6 }}>Dacă un preview apare pe internet, îl urci înapoi și vezi imediat din ce link a plecat. Link-urile sunt semnate, expiră, iar orice aprobare intră în jurnal.</p>
          </div>
          <div className="card stack" style={{ flex: "1 1 300px", padding: 32, borderRadius: 20 }}>
            <span className="label" style={{ color: "var(--violet-2)", letterSpacing: "0.1em" }}>Fără oameni falși</span>
            <h3 className="display" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15 }}>Clipurile pornesc din materialele artistului.</h3>
            <p style={{ margin: 0, color: "#B4B4BE", lineHeight: 1.6 }}>AI-ul generativ face doar fundaluri. Costul fiecărui clip e vizibil în aplicație.</p>
          </div>
        </section>

        <section id="pilot" className="pilot">
          <div>
            <h2 className="display" style={{ fontSize: "clamp(28px, 4vw, 40px)", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.05 }}>Pilot pe catalogul vostru.</h2>
            <div style={{ fontSize: 16, marginTop: 8, color: "#2A3300" }}>Rulează și pe infrastructura labelului. Cloud-ul e doar o opțiune.</div>
          </div>
          <a href="#login" className="btn btn-lg btn-lift" style={{ background: "var(--bg)", color: "var(--fg)", border: 0, padding: "0 26px" }}>Cere acces</a>
        </section>

        <footer className="row-between" style={{ fontSize: 13, color: "var(--muted-2)", borderTop: "1px solid var(--line)", paddingTop: 24 }}>
          <span>Hook Factory · construit de echipa OptiBiz la HACKSTAGE 2026</span>
          <span className="mono">DRAFT → RENDERING → PENDING_APPROVAL → SCHEDULED</span>
        </footer>
      </div>
    </div>
  );
}
