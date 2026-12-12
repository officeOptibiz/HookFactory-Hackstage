"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { TrackRow } from "@/lib/demo";

type Filter = "all" | "unreleased" | "released";

export function TrackTable({ rows }: { rows: TrackRow[] }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const counts = {
    all: rows.length,
    unreleased: rows.filter((r) => !r.released).length,
    released: rows.filter((r) => r.released).length,
  };
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (filter === "all" || (filter === "released") === r.released) &&
        (!needle || r.title.toLowerCase().includes(needle)),
    );
  }, [rows, q, filter]);

  const tabs: [Filter, string][] = [["all", "Toate"], ["unreleased", "Nelansate"], ["released", "Lansate"]];

  return (
    <section className="stack" style={{ gap: 12 }}>
      <div className="row-between">
        <h2 className="h2">Toate piesele</h2>
        <div className="wrap" style={{ gap: 10, alignItems: "center" }}>
          <label htmlFor="q" className="sr-only">Caută piese</label>
          <input id="q" type="search" className="input" placeholder="Caută o piesă" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240, maxWidth: "100%" }} />
          <div className="row" style={{ gap: 6 }}>
            {tabs.map(([id, label]) => (
              <button key={id} type="button" className="tab" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label} · {counts[id]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="t t-cards">
          <thead>
            <tr>
              <th scope="col" style={{ width: "30%" }}>Piesă</th>
              <th scope="col">Stare</th>
              <th scope="col">Pipeline</th>
              <th scope="col">Clipuri</th>
              <th scope="col">Aprobate</th>
              <th scope="col">Cost</th>
              <th scope="col">Activitate</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  <Link href={`/tracks/${r.id}`} className="row" style={{ color: "var(--fg)" }}>
                    <span className="cover" style={{ background: r.cover }} />
                    <span className="two-line"><span>{r.title}</span><span>{r.meta}</span></span>
                  </Link>
                </th>
                <td data-label="Stare"><span className={`pill pill-plain ${r.released ? "pill-green" : "pill-red"}`}>{r.released ? "Lansat" : "Nelansat"}</span></td>
                <td data-label="Pipeline"><span className="mono" style={{ fontSize: 12, color: r.pipeline.color }}>{r.pipeline.text}</span></td>
                <td data-label="Clipuri" className="mono">{r.clips}</td>
                <td data-label="Aprobate" className="mono">{r.approved}</td>
                <td data-label="Cost" className="mono">{r.cost}</td>
                <td data-label="Activitate" className="c-muted">{r.activity}</td>
              </tr>
            ))}
            {shown.length === 0 ? (
              <tr><td colSpan={7} className="c-muted">Nicio piesă găsită.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
