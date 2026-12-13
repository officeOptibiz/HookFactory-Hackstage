"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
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
const CAMPAIGN = [
  { k: "Brief", d: "Scrii liber: „vreau o campanie la L'Oréal în care să fiu așa…”." },
  { k: "Regizor AI", d: "GPT îl transformă într-un scenariu cadru cu cadru, cu timpi și tăieturi, pe pozele tale." },
  { k: "Kling 4.0", d: "Pozele artistului, produsul și logo-ul merg ca referințe. 9:16, 3–30 s, 720p–1080p." },
  { k: "Aprobare → Buffer", d: "Video-ul intră la aprobare, apoi în coada Buffer, cu eticheta „generat cu AI”." },
];
const N_BARS = 72;

/** Resting bar heights (0–1) and colors; the cursor lifts and lights the bars near it. */
const BAR_BASE = Array.from({ length: N_BARS }, (_, i) => 0.22 + 0.5 * Math.abs(Math.sin(i * 0.41) * Math.cos(i * 0.13)));
const barColor = (i: number, near: number) => (near > 0.15 ? "var(--accent)" : i % 9 === 0 ? "var(--violet)" : "#2C2C36");

// Cont demo pentru juriu: câmpurile vin precompletate, se intră direct.
const DEMO_EMAIL = "test@optibiz.ro";
const DEMO_PASSWORD = "test1234";

export function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const eqRef = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const last = useRef({ x: 0, y: 0 });
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState(DEMO_EMAIL);
  const fine = useRef(false); // pointer: fine (mouse), no reduced motion

  /**
   * Cursor effects without React re-renders: one rAF per frame writes CSS variables on the root
   * (--mx/--my in px, --nx/--ny in -0.5..0.5) that the glow, cards and tilt read, and updates
   * only the bars whose state changed. Glow and cards move with transform (GPU), not left/top.
   */
  const paint = useCallback(() => {
    raf.current = 0;
    const root = rootRef.current;
    if (!root) return;
    const { x, y } = last.current;
    const w = root.clientWidth;
    root.style.setProperty("--mx", `${x.toFixed(0)}px`);
    root.style.setProperty("--my", `${y.toFixed(0)}px`);
    root.style.setProperty("--nx", Math.max(-0.5, Math.min(0.5, x / w - 0.5)).toFixed(3));
    root.style.setProperty("--ny", Math.max(-0.5, Math.min(0.5, y / 900 - 0.5)).toFixed(3));
    const eq = eqRef.current;
    if (!eq) return;
    const r = eq.getBoundingClientRect();
    const rootTop = root.getBoundingClientRect().top;
    const cursorX = x - (r.left - root.getBoundingClientRect().left);
    const closeY = Math.abs(y - (r.top - rootTop + r.height / 2)) < 700;
    const bars = eq.children;
    for (let i = 0; i < bars.length; i++) {
      const c = ((i + 0.5) / bars.length) * r.width;
      const near = closeY ? Math.max(0, 1 - Math.abs(cursorX - c) / 200) : 0;
      const el = bars[i] as HTMLElement;
      const h = `${Math.round(Math.min(1, BAR_BASE[i] + near * 0.6) * 100)}%`;
      if (el.style.height !== h) el.style.height = h;
      const bg = barColor(i, near);
      const inner = el.firstElementChild as HTMLElement;
      if (inner.style.background !== bg) inner.style.background = bg;
    }
  }, []);

  useEffect(() => {
    fine.current = window.matchMedia("(pointer: fine)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const root = rootRef.current;
    if (root) { last.current = { x: root.clientWidth * 0.62, y: 300 }; paint(); }
    return () => cancelAnimationFrame(raf.current);
  }, [paint]);

  const onMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!fine.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    last.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (!raf.current) raf.current = requestAnimationFrame(paint);
  }, [paint]);

  /** Parallax offset: k px at the edge, read from the CSS variables (no re-render). */
  const px = (k: number) => `calc(var(--nx, 0) * ${k}px)`;
  const py = (k: number) => `calc(var(--ny, 0) * ${k}px)`;

  const [mode, setMode] = useState<"signin" | "signup" | "magic">("signin");
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const a = new URLSearchParams(window.location.search).get("auth");
    if (a === "error") setErr("Link-ul de conectare a expirat sau a fost deja folosit.");
    if (a === "expired") setNote("Ai fost deconectat după o oră de inactivitate. Intră din nou.");
  }, []);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setNote(null);
    const sb = supabaseBrowser();
    if (!sb) { setSent(true); return; } // mock mode: no auth backend
    const next = new URLSearchParams(window.location.search).get("next") || "/tracks";
    document.cookie = "hf_seen=; Max-Age=0; path=/"; // fresh idle timer for the new session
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
      <div aria-hidden="true" className="landing-glow" />
      <div aria-hidden="true" className="landing-grid" />

      <div className="container">
        <nav aria-label="Navigare" className="landing-nav">
          <Link href="/" className="brand" style={{ padding: 0 }}>
            <Logo />
            <span className="brand-name">Hook Factory</span>
          </Link>
          <div className="landing-nav-links">
            <a href="#cum">Cum funcționează</a>
            <a href="#campanii">Campanii</a>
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
              Urci piesa.<br />Noi găsim <span className="c-accent nowrap">hook-ul.</span><br />Nimic nu scapă.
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

            <div className="login-card anim-up" style={{ animationDelay: ".3s", transform: "perspective(900px) rotateX(calc(var(--ny, 0) * -8deg)) rotateY(calc(var(--nx, 0) * 10deg))" }}>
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
                      <button key={id} type="button" role="tab" className="tab" aria-selected={mode === id} aria-pressed={mode === id} onClick={() => {
                        setMode(id); setErr(null); setNote(null);
                        if (id === "signin") { setEmail(DEMO_EMAIL); setPassword(DEMO_PASSWORD); }
                        else if (email === DEMO_EMAIL) { setEmail(""); setPassword(""); }
                      }}>{label}</button>
                    ))}
                  </div>
                  <label htmlFor="em" style={{ fontSize: 13, color: "var(--fg-3)", marginBottom: -8 }}>Email de lucru{mode === "signin" ? <span style={{ color: "var(--fg-4)" }}> (demo: {DEMO_EMAIL})</span> : null}</label>
                  <input id="em" type="email" required autoComplete="email" className="input" style={{ height: 48, background: "var(--bg)", borderColor: "var(--line-3)", fontSize: 15 }} placeholder="nume@label.ro" value={email} onChange={(e) => setEmail(e.target.value)} />
                  {mode !== "magic" ? (
                    <>
                      <label htmlFor="pw" style={{ fontSize: 13, color: "var(--fg-3)", marginBottom: -8 }}>Parolă{mode === "signin" ? <span style={{ color: "var(--fg-4)" }}> (demo: {DEMO_PASSWORD})</span> : null}</label>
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
                  <button type="button" className="btn" style={{ background: "transparent", color: "var(--fg-3)" }} onClick={() => setSent(false)}>Folosește alt email</button>
                </div>
              )}
            </div>
          </div>
        </section>

        <div ref={eqRef} aria-hidden="true" className="eq">
          {BAR_BASE.map((h, i) => (
            <div key={i} style={{ height: `${Math.round(h * 100)}%` }}>
              <div style={{ background: barColor(i, 0), animationDelay: `${(-(i % 12) * 0.13).toFixed(2)}s` }} />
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

        <section id="campanii" className="card campaign-promo" style={{ transform: `translate(${px(-8)}, ${py(6)})`, transition: "transform .4s ease-out" }}>
          <div className="stack" style={{ gap: 14, flex: "1 1 360px", minWidth: 0 }}>
            <span className="label" style={{ color: "var(--accent)", letterSpacing: "0.1em" }}>Nou · Campanii artist × brand</span>
            <h2 className="section-title" style={{ fontSize: "clamp(28px, 3.4vw, 40px)" }}>Reclama cu artistul, din câteva rânduri.</h2>
            <p style={{ margin: 0, color: "#B4B4BE", lineHeight: 1.6, maxWidth: 520 }}>
              Alegi pozele artistului (sau un artist din listă), produsul și logo-ul brandului, descrii cum vrei să arate. Hook Factory scrie regia și generează video-ul campaniei, gata de aprobat și de programat.
            </p>
            <a href="#login" className="btn btn-primary btn-lift" style={{ alignSelf: "flex-start", padding: "0 20px" }}>Creează o campanie</a>
          </div>
          <ol className="campaign-steps">
            {CAMPAIGN.map((s, k) => (
              <li key={s.k}>
                <span className="mono c-accent" style={{ fontSize: 12 }}>{String(k + 1).padStart(2, "0")}</span>
                <span className="stack-sm" style={{ gap: 4, minWidth: 0 }}>
                  <b style={{ fontSize: 15 }}>{s.k}</b>
                  <span style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.5 }}>{s.d}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section id="securitate" className="wrap">
          <div className="card stack" style={{ flex: "1.4 1 460px", padding: 32, borderRadius: 20 }}>
            <span className="label" style={{ color: "var(--red)", letterSpacing: "0.1em" }}>Securitate la nivel de label</span>
            <h3 className="display" style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>Un watermark inaudibil pentru fiecare destinatar.</h3>
            <p style={{ margin: 0, color: "#B4B4BE", lineHeight: 1.6 }}>Dacă un preview apare pe internet, îl urci înapoi și vezi imediat din ce link a plecat. Link-urile sunt semnate, expiră, iar orice aprobare intră în jurnal.</p>
          </div>
          <div className="card stack" style={{ flex: "1 1 300px", padding: 32, borderRadius: 20 }}>
            <span className="label" style={{ color: "var(--violet-2)", letterSpacing: "0.1em" }}>AI cu acord și etichetă</span>
            <h3 className="display" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15 }}>Artistul apare doar din pozele lui, cu acordul lui.</h3>
            <p style={{ margin: 0, color: "#B4B4BE", lineHeight: 1.6 }}>Tot ce e generat cu AI poartă eticheta pe platforme. Costul fiecărui clip și al fiecărei campanii e vizibil în aplicație.</p>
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
