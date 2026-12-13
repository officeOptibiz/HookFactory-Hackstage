"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, SPARK_PATH, UPLOAD_PATH } from "@/components/Icon";
import type { Artist, AspectRatio, Resolution } from "@/lib/campaigns";
import { supabaseBrowser } from "@/lib/supabase/client";

const BUCKET = "hookfactory-campaigns";
const MAX_MB = 20;
const ACCEPT = "image/png,image/jpeg,image/webp,image/avif";
const ACCEPT_LOGO = `${ACCEPT},image/svg+xml`;
// Ca în Higgsfield (Kling 4.0): implicit 9:16, 20 s, 720p
const RATIOS: { v: AspectRatio; label: string }[] = [
  { v: "auto", label: "Auto" },
  { v: "21:9", label: "21:9" },
  { v: "16:9", label: "16:9" },
  { v: "1:1", label: "1:1" },
  { v: "9:16", label: "9:16" },
];
const RESOLUTIONS: Resolution[] = ["720p", "1080p", "4k"];
const USD_PER_S: Partial<Record<Resolution, number>> = { "720p": 0.1257, "1080p": 0.1879 };
const PRESETS = [
  ["Editorial de lux", "Editorial de lux, lumină de studio moale, fundal neutru, produsul ținut natural în mână, tonuri calde."],
  ["Street / urban", "Stil street, noaptea în oraș, lumini de neon, grain de film, artistul în mișcare, produsul vizibil în prim-plan."],
  ["Minimal studio", "Minimalist, fundal de o singură culoare, umbre dure, compoziție centrată, mult spațiu negativ pentru text."],
  ["Backstage concert", "Atmosferă de backstage înainte de concert, fum, contre-jour, energie, produsul integrat discret."],
  ["Lifestyle vară", "Lifestyle de vară, golden hour, culori saturate, vibe relaxat și autentic, produsul folosit natural."],
] as const;

type Local = { id: string; file: File; url: string };
type Mode = "upload" | "list";

const ext = (f: File) => (f.name.split(".").pop() || f.type.split("/")[1] || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
/** OpenAI și Kling acceptă doar png/jpeg/webp: restul (AVIF, SVG…) le convertim în browser înainte de upload. */
async function toSupported(f: File): Promise<File> {
  if (["image/png", "image/jpeg", "image/webp"].includes(f.type)) return f;
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || 1024, h = img.naturalHeight || 1024;
    const max = 2048;
    if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    const png = f.type === "image/svg+xml"; // logo-urile vectoriale își păstrează transparența
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, png ? "image/png" : "image/jpeg", 0.92));
    if (!blob) throw new Error("conversie eșuată");
    return new File([blob], f.name.replace(/\.[^.]+$/, "") + (png ? ".png" : ".jpg"), { type: blob.type });
  } catch {
    throw new Error(`${f.name}: formatul nu poate fi convertit; folosește PNG, JPEG sau WebP.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const hex8 = () => crypto.randomUUID().replace(/-/g, "").slice(0, 8);

function useLocalFiles(multi: boolean) {
  const [files, setFiles] = useState<Local[]>([]);
  useEffect(() => () => files.forEach((f) => URL.revokeObjectURL(f.url)), []); // eslint-disable-line react-hooks/exhaustive-deps
  function add(list: FileList | File[] | null | undefined): string | null {
    const arr = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    const big = arr.find((f) => f.size > MAX_MB * 1048576);
    if (big) return `${big.name} are peste ${MAX_MB} MB.`;
    const next = arr.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }));
    setFiles((cur) => {
      if (!multi) cur.forEach((f) => URL.revokeObjectURL(f.url));
      return multi ? [...cur, ...next].slice(0, 30) : next.slice(0, 1);
    });
    return null;
  }
  function remove(id: string) {
    setFiles((cur) => {
      const f = cur.find((x) => x.id === id);
      if (f) URL.revokeObjectURL(f.url);
      return cur.filter((x) => x.id !== id);
    });
  }
  return { files, add, remove };
}

function Step({ n, title, done, hint, children }: { n: number; title: string; done: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card stack" style={{ gap: 16 }}>
      <div className="row-between">
        <div className="cmp-step">
          <span className="cmp-step-n" data-done={done}>{done ? "✓" : n}</span>
          <h2 className="h3">{title}</h2>
        </div>
        {hint ? <span className="sub">{hint}</span> : null}
      </div>
      {children}
    </section>
  );
}

function AddTile({ onFiles, label, accept = ACCEPT }: { onFiles: (f: FileList | null) => void; label: string; accept?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <button
      type="button"
      className="photo-add"
      onClick={() => ref.current?.click()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}
    >
      <Icon d={UPLOAD_PATH} size={22} />
      <span>{label}</span>
      <input ref={ref} type="file" accept={accept} multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
    </button>
  );
}

export function CampaignForm({ artists }: { artists: Artist[] }) {
  const router = useRouter();
  const self = artists.find((a) => a.is_self);

  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>(artists.length ? "list" : "upload");

  // Mod "upload": poze noi, salvate ca artist (eu sau altul)
  const photos = useLocalFiles(true);
  const [isSelf, setIsSelf] = useState(true);
  const [newArtistName, setNewArtistName] = useState(self?.name ?? "");

  // Mod "list": artist existent + pozele alese
  const [artistId, setArtistId] = useState<string | null>(artists[0]?.id ?? null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(artists[0]?.photos.map((p) => p.id) ?? []));
  const artist = artists.find((a) => a.id === artistId) ?? null;

  const [productName, setProductName] = useState("");
  const [productDesc, setProductDesc] = useState("");
  const products = useLocalFiles(true);

  const [brandName, setBrandName] = useState("");
  const logo = useLocalFiles(false);
  const logoInput = useRef<HTMLInputElement>(null);

  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState<AspectRatio>("9:16");
  const [duration, setDuration] = useState(20);
  const [resolution, setResolution] = useState<Resolution>("720p");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  function chooseArtist(a: Artist) {
    setArtistId(a.id);
    setPicked(new Set(a.photos.map((p) => p.id)));
  }
  function togglePhoto(id: string) {
    setPicked((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  const err = (e: string | null) => e && setMsg({ text: e, error: true });

  const artistName = isSelf ? newArtistName.trim() || "Eu" : newArtistName.trim();
  const artistOk = mode === "upload" ? photos.files.length > 0 && !!artistName : !!artist && picked.size > 0;
  const productOk = !!productName.trim() && products.files.length > 0;
  const promptOk = prompt.trim().length >= 10;
  const ready = !!name.trim() && artistOk && productOk && promptOk;

  const checklist = useMemo(
    () => [
      ["Nume campanie", !!name.trim()],
      ["Artist + poze", artistOk],
      ["Produs + imagini", productOk],
      ["Brand (opțional)", !!brandName.trim() || logo.files.length > 0],
      ["Prompt", promptOk],
    ] as const,
    [name, artistOk, productOk, brandName, logo.files.length, promptOk],
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabaseBrowser();
    if (!sb || !ready) return;
    setBusy(true);
    const uploaded: string[] = [];
    try {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) throw new Error("Nu ești logat.");
      const uid = u.user.id;

      const put = async (base: string, original: File) => {
        const file = await toSupported(original);
        const path = `${base}.${ext(file)}`;
        const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error(`${file.name}: ${error.message}`);
        uploaded.push(path);
        return path;
      };
      const post = async (url: string, body: unknown) => {
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || res.statusText);
        return data;
      };

      // 1. Artist
      let useArtistId = artistId;
      let photoIds = [...picked];
      if (mode === "upload") {
        setMsg({ text: "Salvez artistul…" });
        const a = await post("/api/artists", { name: artistName, is_self: isSelf });
        setMsg({ text: `Încarc ${photos.files.length} poze cu artistul…` });
        const keys = await Promise.all(photos.files.map((p) => put(`${a.upload.prefix}${hex8()}`, p.file)));
        const ph = await post(`/api/artists/${a.artist.id}/photos`, { keys });
        uploaded.length = 0; // pozele artistului rămân în bibliotecă și dacă restul eșuează
        useArtistId = a.artist.id;
        photoIds = (ph.photos as { id: string }[]).map((p) => p.id);
      }

      // 2. Produs + logo
      const id = `cmp_${hex8()}`;
      const base = `${uid}/campaigns/${id}`;
      setMsg({ text: "Încarc imaginile produsului…" });
      const assets: { kind: "product" | "logo"; key: string }[] = [];
      for (const p of products.files) assets.push({ kind: "product", key: await put(`${base}/product/${hex8()}`, p.file) });
      if (logo.files[0]) {
        setMsg({ text: "Încarc logo-ul…" });
        assets.push({ kind: "logo", key: await put(`${base}/logo/logo`, logo.files[0].file) });
      }

      // 3. Campania
      setMsg({ text: "Creez campania…" });
      await post("/api/campaigns", {
        id,
        name: name.trim(),
        artist_id: useArtistId,
        artist_photo_ids: photoIds,
        product_name: productName.trim(),
        product_description: productDesc.trim(),
        brand_name: brandName.trim(),
        prompt: prompt.trim(),
        aspect_ratio: ratio,
        duration_s: duration,
        resolution,
        assets,
      });
      router.push(`/campaigns/${id}?launch=1`);
      router.refresh();
    } catch (e2) {
      if (uploaded.length) await sb.storage.from(BUCKET).remove(uploaded).catch(() => null);
      setMsg({ text: e2 instanceof Error ? e2.message : "Nu s-a putut crea campania", error: true });
      setBusy(false);
    }
  }

  return (
    <form className="cmp-layout" onSubmit={submit}>
      <div className="stack" style={{ gap: 16 }}>
        <Step n={1} title="Campania" done={!!name.trim()}>
          <label className="stack-sm">
            <span className="label">Nume intern</span>
            <input className="input" required maxLength={160} placeholder="ex. Lansare vară × Red Bull" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
        </Step>

        <Step n={2} title="Artistul" done={artistOk} hint="Poze profesionale, cu fața clar vizibilă">
          <div className="seg" role="group" aria-label="Sursa pozelor">
            <button type="button" aria-pressed={mode === "upload"} onClick={() => setMode("upload")} disabled={busy}>Încarcă poze</button>
            <button type="button" aria-pressed={mode === "list"} onClick={() => setMode("list")} disabled={busy || !artists.length}>
              Alege din listă{artists.length ? ` (${artists.length})` : ""}
            </button>
          </div>

          {mode === "upload" ? (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <div className="seg" role="group" aria-label="Cine e în poze">
                  <button type="button" aria-pressed={isSelf} onClick={() => { setIsSelf(true); setNewArtistName(self?.name ?? ""); }} disabled={busy}>Eu sunt artistul</button>
                  <button type="button" aria-pressed={!isSelf} onClick={() => { setIsSelf(false); setNewArtistName(""); }} disabled={busy}>Alt artist</button>
                </div>
                <input
                  className="input"
                  style={{ flex: "1 1 220px", width: "auto" }}
                  maxLength={120}
                  required={!isSelf}
                  placeholder={isSelf ? "Numele tău de scenă" : "Numele artistului"}
                  value={newArtistName}
                  onChange={(e) => setNewArtistName(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="photo-grid">
                {photos.files.map((p) => (
                  <div key={p.id} className="photo-tile" aria-pressed="true">
                    <img src={p.url} alt={p.file.name} />
                    <button type="button" className="photo-x" aria-label={`Scoate ${p.file.name}`} onClick={() => photos.remove(p.id)} disabled={busy}>×</button>
                  </div>
                ))}
                <AddTile label={photos.files.length ? "Mai adaugă" : "Adaugă poze"} onFiles={(f) => err(photos.add(f))} />
              </div>
              <div className="sub">
                Pozele se salvează la artist, ca să le poți refolosi în campaniile următoare. jpg, png, webp · până la {MAX_MB} MB fiecare.
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {artists.map((a) => (
                  <button key={a.id} type="button" className="artist-chip" aria-pressed={a.id === artistId} onClick={() => chooseArtist(a)} disabled={busy}>
                    <span className="artist-face">{a.photos[0]?.url ? <img src={a.photos[0].url} alt="" /> : null}</span>
                    <span className="two-line" style={{ lineHeight: 1.25 }}>
                      <span style={{ fontWeight: 500 }}>{a.name}{a.is_self ? " (tu)" : ""}</span>
                      <span className="sub" style={{ fontSize: 12 }}>{a.photos.length} poze</span>
                    </span>
                    {a.preset ? <span className="pill pill-violet" style={{ marginLeft: 4 }}>Demo</span> : null}
                  </button>
                ))}
              </div>
              {artist?.preset && !artist.photos.length ? (
                <div className="sub" style={{ padding: "12px 14px", borderRadius: 10, border: "1px dashed var(--line-3)" }}>
                  {artist.name} nu are încă poze. Se adaugă din Supabase, în bucketul <span className="mono">hookfactory-campaigns</span>, folderul{" "}
                  <span className="mono">{artist.folder}</span>.
                </div>
              ) : null}
              {artist?.preset && artist.photos.length ? (
                <div className="sub">Artist presetat: pozele sunt fixe și nu se pot modifica de aici. Alege ce poze intră în campanie.</div>
              ) : null}
              {artist && artist.photos.length ? (
                <>
                  <div className="row-between">
                    <span className="sub">{picked.size} din {artist.photos.length} poze alese</span>
                    <span className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set(artist.photos.map((p) => p.id)))} disabled={busy}>Toate</button>
                      <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set())} disabled={busy}>Niciuna</button>
                    </span>
                  </div>
                  <div className="photo-grid">
                    {artist.photos.map((p) => (
                      <button key={p.id} type="button" className="photo-tile" aria-pressed={picked.has(p.id)} onClick={() => togglePhoto(p.id)} disabled={busy}>
                        {p.url ? <img src={p.url} alt="" /> : null}
                        <span className="photo-check">{picked.has(p.id) ? <Icon d="M20 6L9 17l-5-5" size={13} stroke="#0A0A0C" width={3} /> : null}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </Step>

        <Step n={3} title="Produsul promovat" done={productOk}>
          <div className="wrap">
            <label className="stack-sm" style={{ flex: "1 1 240px" }}>
              <span className="label">Produs</span>
              <input className="input" maxLength={160} placeholder="ex. Energy drink 250 ml, ediția Summer" value={productName} onChange={(e) => setProductName(e.target.value)} disabled={busy} />
            </label>
          </div>
          <label className="stack-sm">
            <span className="label">Ce trebuie să se înțeleagă despre el (opțional)</span>
            <textarea className="textarea" rows={2} maxLength={2000} placeholder="Beneficii, mesaj cheie, ce să NU apară…" value={productDesc} onChange={(e) => setProductDesc(e.target.value)} disabled={busy} />
          </label>
          <div className="photo-grid">
            {products.files.map((p) => (
              <div key={p.id} className="photo-tile" aria-pressed="true" style={{ aspectRatio: "1" }}>
                <img src={p.url} alt={p.file.name} style={{ objectFit: "contain", background: "#fff1" }} />
                <button type="button" className="photo-x" aria-label={`Scoate ${p.file.name}`} onClick={() => products.remove(p.id)} disabled={busy}>×</button>
              </div>
            ))}
            <AddTile label="Imagini produs" onFiles={(f) => err(products.add(f))} />
          </div>
          <div className="sub">Packshot-uri pe fundal curat merg cel mai bine (png transparent ideal).</div>
        </Step>

        <Step n={4} title="Brand" done={!!brandName.trim() || logo.files.length > 0} hint="Opțional">
          <div className="row" style={{ gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div className="stack-sm">
              <button type="button" className="logo-box" onClick={() => logoInput.current?.click()} disabled={busy} aria-label="Alege logo">
                {logo.files[0] ? <img src={logo.files[0].url} alt="Logo" /> : <span>+ Logo</span>}
              </button>
              {logo.files[0] ? (
                <button type="button" className="btn btn-sm btn-ghost-danger" onClick={() => logo.remove(logo.files[0].id)} disabled={busy}>Scoate logo</button>
              ) : null}
              <input ref={logoInput} type="file" accept={ACCEPT_LOGO} hidden onChange={(e) => { err(logo.add(e.target.files)); e.target.value = ""; }} />
            </div>
            <label className="stack-sm" style={{ flex: "1 1 220px" }}>
              <span className="label">Nume brand</span>
              <input className="input" maxLength={160} placeholder="ex. Red Bull" value={brandName} onChange={(e) => setBrandName(e.target.value)} disabled={busy} />
              <span className="sub">Logo-ul apare doar dacă îl încarci. svg sau png transparent.</span>
            </label>
          </div>
        </Step>

        <Step n={5} title="Cum să arate campania" done={promptOk} hint="Scrii liber, AI-ul face regia">
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {PRESETS.map(([label, text]) => (
              <button key={label} type="button" className="preset" onClick={() => setPrompt((p) => (p.trim() ? `${p.trim()} ${text}` : text))} disabled={busy}>
                + {label}
              </button>
            ))}
          </div>
          <textarea
            className="textarea"
            rows={6}
            maxLength={4000}
            placeholder="Scrie liber, ex.: vreau o campanie la L'Oréal într-un studio alb, cu vânt în păr, eu să fiu machiată smoky și îmbrăcată în negru… AI-ul o transformă în regie shot cu shot."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={busy}
          />
          <div className="row-between">
            <span className="sub">Scrii liber; OpenAI îl transformă în regie shot cu shot înainte să plece la Kling.</span>
            <span className="mono c-muted" style={{ fontSize: 12 }}>{prompt.length}/4000</span>
          </div>
        </Step>

        <Step n={6} title="Video" done hint="Kling 4.0 · Higgsfield">
          <div className="stack-sm">
            <span className="label">Format</span>
            <div className="seg" role="group" aria-label="Format">
              {RATIOS.map((r) => (
                <button key={r.v} type="button" aria-pressed={ratio === r.v} onClick={() => setRatio(r.v)} disabled={busy}>{r.label}</button>
              ))}
            </div>
          </div>
          <label className="stack-sm">
            <span className="row-between">
              <span className="label">Durată</span>
              <span className="mono" style={{ fontSize: 13 }}>{duration} s</span>
            </span>
            <input type="range" min={3} max={30} step={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} disabled={busy} style={{ accentColor: "var(--accent)" }} />
          </label>
          <div className="stack-sm">
            <span className="label">Rezoluție</span>
            <div className="seg" role="group" aria-label="Rezoluție">
              {RESOLUTIONS.map((r) => (
                <button key={r} type="button" aria-pressed={resolution === r} onClick={() => setResolution(r)} disabled={busy}>{r}</button>
              ))}
            </div>
            {resolution === "4k" ? <span className="sub">API-ul Kling 4.0 cu referințe acceptă doar 720p / 1080p: 4k se trimite ca 1080p.</span> : null}
          </div>
          <div className="sub">
            Cost estimat: ~{((USD_PER_S[resolution] ?? USD_PER_S["1080p"]!) * duration).toFixed(2)} $ ({duration} s × {(USD_PER_S[resolution] ?? USD_PER_S["1080p"]!).toFixed(3)} $/s, prețul afișat de Higgsfield)
          </div>
        </Step>
      </div>

      <aside className="card stack cmp-aside" style={{ gap: 14 }}>
        <div className="label">Rezumat</div>
        <div className="stack-sm">
          {checklist.map(([label, ok]) => (
            <div key={label} className="row" style={{ gap: 10 }}>
              <span className="dot" style={{ background: ok ? "var(--accent)" : "var(--line-3)" }} />
              <span className={ok ? "" : "c-muted"}>{label}</span>
            </div>
          ))}
        </div>
        <div className="divided stack-sm sub">
          <div>
            Artist: <span style={{ color: "var(--fg-3)" }}>{mode === "upload" ? artistName || "—" : artist?.name ?? "—"}</span> ·{" "}
            {mode === "upload" ? photos.files.length : picked.size} poze
          </div>
          <div>Produs: <span style={{ color: "var(--fg-3)" }}>{productName || "—"}</span> · {products.files.length} imagini</div>
          <div>Video: <span className="mono" style={{ color: "var(--fg-3)" }}>{ratio} · {duration}s · {resolution}</span></div>
        </div>
        <button type="submit" className="btn btn-primary btn-lg btn-lift" disabled={!ready || busy}>
          <Icon d={SPARK_PATH} /> {busy ? "Se creează…" : "Creează campania și video-ul"}
        </button>
        {msg ? (
          <div role={msg.error ? "alert" : "status"} className={msg.error ? "c-red" : "c-muted"} style={{ fontSize: 13 }}>{msg.text}</div>
        ) : null}
      </aside>
    </form>
  );
}
