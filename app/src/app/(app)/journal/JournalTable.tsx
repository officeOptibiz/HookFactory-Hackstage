"use client";

import { useState } from "react";
import type { JournalKind, JournalRow } from "@/lib/demo";

const FILTERS: [JournalKind | "all", string][] = [
  ["all", "Toate"], ["approval", "Aprobări"], ["link", "Link-uri"], ["security", "Securitate"], ["system", "Sistem"],
];

export function JournalTable({ rows }: { rows: JournalRow[] }) {
  const [f, setF] = useState<JournalKind | "all">("all");
  const shown = f === "all" ? rows : rows.filter((r) => r.kind === f);
  return (
    <>
      <div className="wrap" style={{ gap: 6 }}>
        {FILTERS.map(([id, label]) => (
          <button key={id} type="button" className="tab" aria-pressed={f === id} onClick={() => setF(id)}>{label}</button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="t t-cards">
          <thead>
            <tr>
              <th scope="col">Ora</th>
              <th scope="col">Cine</th>
              <th scope="col">Acțiune</th>
              <th scope="col" style={{ width: "25%" }}>Clip / piesă</th>
              <th scope="col">Link</th>
              <th scope="col">Dispozitiv</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.time + r.action}>
                <td data-label="Ora" className="mono c-fg4">{r.time}</td>
                <th scope="row"><span className="two-line"><span>{r.who}</span><span>{r.role}</span></span></th>
                <td data-label="Acțiune"><span className={`pill pill-mono pill-plain ${r.tone}`}>{r.action}</span></td>
                <td data-label="Clip / piesă">{r.target}</td>
                <td data-label="Link" className="mono c-fg3">{r.link}</td>
                <td data-label="Dispozitiv" className="c-fg4">{r.device}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
