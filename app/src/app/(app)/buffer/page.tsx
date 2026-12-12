import type { Metadata } from "next";
import { ExampleBanner, PageHead } from "@/components/ui";
import { bufferWeek, variations } from "@/lib/placeholder";

export const metadata: Metadata = { title: "Coada Buffer" };

export default function BufferPage() {
  const week = { ...bufferWeek, variations };
  return (
    <>
      <ExampleBanner>Macheta de pornire. Coada se umple din clipurile APPROVED după ce legăm contul de Buffer.</ExampleBanner>
      <PageHead crumb="Publicare" title="Coada Buffer">
        <span className="btn btn-sm" style={{ height: 40, cursor: "default" }}><span className="dot" style={{ background: "var(--accent)" }} />TikTok · cont de test</span>
        <span className="btn btn-sm" style={{ height: 40, cursor: "default" }}><span className="dot" style={{ background: "var(--accent)" }} />Instagram · cont de test</span>
        <button type="button" className="btn btn-sm" style={{ height: 40 }}>{week.label}</button>
      </PageHead>

      <div className="board-scroll">
        <div className="board board-7">
          {week.days.map((d) => (
            <section key={d.name} className="col" aria-label={`${d.name} ${d.date}`} style={{ background: d.today ? "#121509" : undefined }}>
              <div className="row-between" style={{ alignItems: "baseline", flexWrap: "nowrap" }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: d.today ? "var(--accent)" : "var(--fg-3)" }}>{d.name}</span>
                <span className="mono" style={{ fontSize: 12, color: "var(--muted-2)" }}>{d.date}</span>
              </div>
              {d.posts.map((p, i) => (
                <article key={i} className="mini" style={{ padding: 8, gap: 8, borderRadius: 10 }}>
                  <div className="mini-thumb" style={{ height: 120, background: p.bg, fontSize: 12, padding: 8, borderRadius: 6 }}>{p.overlay}</div>
                  <div style={{ fontSize: 12, fontWeight: 500 }}>{p.title}</div>
                  <div className="mini-meta"><span>{p.time}</span><span>{p.net}</span></div>
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>

      <section className="wrap">
        <div className="card stack" style={{ flex: "1.4 1 460px" }}>
          <div className="row-between">
            <h2 className="h3">Variații din metrici</h2>
            <span className="pill pill-amber">Metrici simulate · import CSV</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.5 }}>Buffer nu dă analytics prin API, așa că pentru demo importăm un CSV. Clipul câștigător generează automat 2 variații.</div>
          <div className="grid-3">
            {week.variations.map((v) => (
              <div key={v.k} className="tile">
                <div className="k">{v.k}</div>
                <div className="v" style={{ color: v.best ? "var(--accent)" : undefined }}>{v.v}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="card stack-sm" style={{ flex: "1 1 300px", gap: 10 }}>
          <h2 className="h3">Reguli de publicare</h2>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "#B4B4BE", lineHeight: 1.6 }}>
            <li>Doar clipuri APPROVED intră în coadă.</li>
            <li>Buffer primește link temporar doar către clip, niciodată către piesă.</li>
            <li>Prin Buffer trimitem doar clipuri din template-uri, fără conținut realist generat.</li>
          </ul>
        </div>
      </section>
    </>
  );
}
