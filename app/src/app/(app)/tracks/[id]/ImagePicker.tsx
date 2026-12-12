"use client";

import { setImageMode, useImageMode, type ImageMode } from "@/lib/style-store";

const OPTIONS: { v: ImageMode; label: string; hint: string }[] = [
  { v: "video", label: "Videoclip", hint: "cadrele din videoclipul / pozele artistului (ca până acum)" },
  { v: "mix", label: "Videoclip + cadre AI", hint: "3 cadre AI tăiate pe beat printre cadrele reale · câteva minute · ~2 $ / clip" },
  { v: "only", label: "Doar AI", hint: "tot clipul din 6 cadre AI (și pentru piese fără videoclip) · 8–12 min · ~4 $ / clip" },
];

/** "Imagine" for the next renders on this page (all Randează buttons). */
export function ImagePicker({ trackId, assetCount }: { trackId: string; assetCount: number }) {
  const mode = useImageMode(trackId);
  const cur = OPTIONS.find((o) => o.v === mode)!;
  return (
    <div className="card stack-sm" style={{ padding: "12px 16px", gap: 8 }}>
      <div className="wrap" style={{ gap: 6, alignItems: "center" }}>
        <span style={{ fontSize: 14, fontWeight: 600, marginRight: 6 }}>Imagine</span>
        {OPTIONS.map((o) => (
          <button key={o.v} type="button" className={`btn btn-sm${mode === o.v ? " btn-primary" : ""}`} aria-pressed={mode === o.v} onClick={() => setImageMode(trackId, o.v)}>
            {o.label}
          </button>
        ))}
      </div>
      <div className="c-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
        {cur.hint}.
        {mode !== "video" ? " Clipul primește eticheta „Conținut generat cu AI” și nu pleacă automat în Buffer. Cel mult " + (mode === "mix" ? "4 concepte" : "2 concepte") + " odată (plafon de cost) — randează din conceptele de mai jos." : ""}
        {mode === "video" && assetCount === 0 ? " Piesa nu are videoclip sau poze încărcate: alege „Doar AI” sau încarcă materiale." : ""}
      </div>
    </div>
  );
}
