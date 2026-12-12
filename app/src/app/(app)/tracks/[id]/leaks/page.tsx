import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Dropzone } from "@/components/ui";
import { getLeaks } from "@/lib/data";
import type { LeakRow } from "@/lib/demo";

export const metadata: Metadata = { title: "Scurgeri" };

const STATE: Record<LeakRow["state"], { label: string; cls: string }> = {
  leak: { label: "Sursă scurgere", cls: "pill-red" },
  active: { label: "Activ", cls: "pill-green" },
  expired: { label: "Expirat", cls: "pill-grey" },
};

export default async function LeaksPage({ params }: { params: Promise<{ id: string }> }) {
  const data = await getLeaks((await params).id);
  if (!data) notFound();
  const r = data.result;

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <header>
        <div className="crumb"><Link href={`/tracks/${data.trackId}`}>{data.title}</Link> / Scurgeri</div>
        <h1 className="h1" style={{ marginTop: 8 }}>De unde a scăpat piesa?</h1>
        <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "6px 0 0", maxWidth: 720, lineHeight: 1.5 }}>
          Fiecare preview are un watermark audio inaudibil (AudioSeal), unic per destinatar. Urcă fișierul găsit online și îți spunem din ce link a plecat.
        </p>
      </header>

      <div className="wrap" style={{ gap: 16 }}>
        <div style={{ flex: "1 1 360px" }}>
          <Dropzone title="Trage aici fișierul suspect" hint="mp3, wav, m4a sau mp4 · și înregistrări de pe TikTok" stroke="var(--fg-4)">
            <div className="mono c-fg3" style={{ fontSize: 12, padding: "6px 10px", borderRadius: 8, background: "var(--chip)", wordBreak: "break-all" }}>{r.file} · analizat</div>
          </Dropzone>
        </div>

        <div className="stack" style={{ flex: "1.4 1 480px", borderRadius: 16, background: "#1A1012", border: "1px solid #5A2A2A", padding: 24, gap: 16 }}>
          <div className="row-between">
            <span className="label" style={{ color: "var(--red)" }}>Watermark detectat</span>
            <span className="mono" style={{ fontSize: 12, color: "#FFC2C2" }}>încredere {r.confidence} · {r.seconds} s analizate</span>
          </div>
          <div className="row" style={{ gap: 16 }}>
            <div className="avatar display" style={{ width: 56, height: 56, background: "#2E1A1C", border: "1px solid #5A2A2A", fontSize: 18, fontWeight: 700, color: "var(--red)" }}>{r.initials}</div>
            <div style={{ minWidth: 0 }}>
              <div className="display" style={{ fontSize: 24, fontWeight: 700 }}>{r.recipient}</div>
              <div className="c-fg3" style={{ fontSize: 13, marginTop: 2 }}>Link <span className="mono">{r.wm}</span> · deschis de {r.opens} ori · ultima dată {r.lastOpen}</div>
            </div>
          </div>
          <div className="grid-3" style={{ gap: 10 }}>
            {[["Creat", r.created, true], ["Creat de", r.createdBy, false], ["Stare link", r.linkState, false]].map(([k, v, mono], i) => (
              <div key={String(k)} style={{ padding: 12, borderRadius: 10, background: "#221416" }}>
                <div style={{ fontSize: 12, color: "#C9A3A3" }}>{k}</div>
                <div className={mono ? "mono" : undefined} style={{ fontSize: 13, marginTop: 4, color: i === 2 ? "var(--red)" : undefined }}>{v}</div>
              </div>
            ))}
          </div>
          <div className="wrap" style={{ gap: 10 }}>
            <button type="button" className="btn" style={{ border: 0, background: "#FF6B6B", color: "var(--bg)", fontWeight: 600 }}>Revocă toate link-urile lui</button>
            <button type="button" className="btn" style={{ borderColor: "#5A2A2A", background: "transparent", color: "#FFC2C2" }}>Exportă raport (PDF)</button>
          </div>
        </div>
      </div>

      <section className="stack" style={{ gap: 12 }}>
        <h2 className="h2">Preview-uri distribuite</h2>
        <div className="table-wrap">
          <table className="t t-cards" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: "26%" }}>Destinatar</th>
                <th scope="col">Watermark</th>
                <th scope="col">Creat</th>
                <th scope="col">Expiră</th>
                <th scope="col">Deschideri</th>
                <th scope="col">Stare</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.wm}>
                  <th scope="row">{row.recipient}</th>
                  <td data-label="Watermark" className="mono" style={{ color: row.state === "leak" ? "var(--red)" : "var(--fg-3)" }}>{row.wm}</td>
                  <td data-label="Creat" className="mono c-fg4">{row.created}</td>
                  <td data-label="Expiră" className="mono c-fg4">{row.expires}</td>
                  <td data-label="Deschideri" className="mono">{row.opens}</td>
                  <td data-label="Stare"><span className={`pill pill-plain ${STATE[row.state].cls}`}>{STATE[row.state].label}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
