import type { Metadata } from "next";
import { PageHead } from "@/components/ui";
import { getSettings } from "@/lib/data";
import { ProviderSwitches } from "./ProviderSwitches";

export const metadata: Metadata = { title: "Setări" };

export default async function SettingsPage() {
  const s = await getSettings();
  const pct = Math.round((s.costs.used / s.costs.total) * 100);
  return (
    <>
      <PageHead crumb="OptiBiz Label" title="Setări" />
      <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 400px), 1fr))", gap: 16 }}>
        <section className="card stack">
          <h2 className="h3">Unde rulează procesarea</h2>
          <div style={{ fontSize: 13, color: "var(--fg-4)", lineHeight: 1.5 }}>Local pe Mac sau rezervă în cloud. Schimbi o singură variabilă de mediu dacă pică ceva.</div>
          <ProviderSwitches providers={s.providers} />
        </section>

        <section className="card stack" style={{ gap: 12 }}>
          <h2 className="h3">Integrări</h2>
          {s.integrations.map((i) => (
            <div key={i.name} className="row" style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
              <span className="avatar display" style={{ width: 36, height: 36, borderRadius: 9, background: "var(--hover)", color: "var(--fg-3)", fontWeight: 700 }}>{i.ab}</span>
              <span className="two-line" style={{ flex: 1, gap: 2, minWidth: 0 }}><span style={{ fontWeight: 500 }}>{i.name}</span><span>{i.note}</span></span>
              <span className={`pill pill-plain ${i.ok ? "pill-green" : "pill-grey"}`}>{i.ok ? "Conectat" : "Rezervă"}</span>
            </div>
          ))}
        </section>

        <section className="card stack">
          <h2 className="h3">Limite de cost</h2>
          <div className="stack-sm">
            <div className="row-between"><span>Buget total</span><span className="mono">${s.costs.used.toFixed(2)} / ${s.costs.total}</span></div>
            <div className="bar" style={{ height: 8 }}><span style={{ width: `${pct}%` }} /></div>
          </div>
          <div className="row-between" style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}><span>Veo 3 Fast · per fundal 8 s</span><span className="mono c-fg4">{s.costs.veoPer8s}</span></div>
          <div className="row-between" style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}><span>Limită Veo pe piesă</span><span className="mono">{s.costs.veoPerTrack}</span></div>
          <div className="row-between" style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}><span>Oprește generarea la</span><span className="mono">{s.costs.stopAt}</span></div>
        </section>

        <section className="card stack" style={{ gap: 12 }}>
          <div className="row-between">
            <h2 className="h3">Echipă și roluri</h2>
            <button type="button" className="btn btn-sm">Invită</button>
          </div>
          {s.team.map((m) => (
            <div key={m.name} className="row" style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
              <span className="avatar" style={{ background: m.bg, color: "var(--fg)", fontSize: 12 }}>{m.ini}</span>
              <span className="two-line" style={{ flex: 1, gap: 2, minWidth: 0 }}><span style={{ fontWeight: 500 }}>{m.name}</span><span>{m.what}</span></span>
              <span style={{ fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid var(--line-2)", color: "var(--fg-3)", whiteSpace: "nowrap" }}>{m.role}</span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
