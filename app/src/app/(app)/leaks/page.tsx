import type { Metadata } from "next";
import { PageHead } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { DetectPanel, PreviewForm } from "./LeakTools";

export const metadata: Metadata = { title: "Scurgeri" };
export const dynamic = "force-dynamic";

const when = (iso: string) => new Date(iso).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" });

export default async function LeaksPage() {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  const [{ data: tracks }, { data: marks }] = await Promise.all([
    sb.from("tracks").select("id,title").eq("owner_id", auth.user?.id ?? "").order("created_at", { ascending: false }),
    sb.from("watermarks").select("id,recipient,created_at,track_id,tracks(title,owner_id)").order("created_at", { ascending: false }).limit(200),
  ]);
  type Mark = { id: string; recipient: string; created_at: string; track_id: string; tracks: { title: string; owner_id: string | null } | null };
  const rows = ((marks ?? []) as unknown as Mark[]).filter((m) => m.tracks?.owner_id === auth.user?.id);

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb="Securitate / Scurgeri" title="De unde a scăpat piesa?" />
      <p style={{ fontSize: 14, color: "var(--fg-4)", margin: "-12px 0 0", maxWidth: 760, lineHeight: 1.5 }}>
        Fiecare preview trimis în afară are un watermark audio inaudibil, unic per destinatar. Rezistă la re-encodare MP3 / AAC,
        tăieri și fragmente de 10–15 s. Urcă fișierul găsit online și îți spunem din ce preview a plecat.
      </p>

      <DetectPanel />

      <section className="card stack" style={{ gap: 12 }}>
        <h2 className="h3">Preview nou pentru un destinatar</h2>
        <PreviewForm tracks={(tracks ?? []) as { id: string; title: string }[]} />
      </section>

      <section className="stack" style={{ gap: 12 }}>
        <h2 className="h2">Preview-uri distribuite</h2>
        <div className="table-wrap">
          <table className="t t-cards" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: "28%" }}>Destinatar</th>
                <th scope="col">Piesa</th>
                <th scope="col">Watermark</th>
                <th scope="col">Creat</th>
                <th scope="col"><span className="sr-only">Descarcă</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.recipient}</th>
                  <td data-label="Piesa">{r.tracks?.title ?? "—"}</td>
                  <td data-label="Watermark" className="mono c-fg3">{r.id}</td>
                  <td data-label="Creat" className="mono c-fg4">{when(r.created_at)}</td>
                  <td data-label=""><a className="btn btn-sm" href={`/api/watermarks/${r.id}/download`}>Link nou 24 h</a></td>
                </tr>
              ))}
              {rows.length === 0 ? <tr><td colSpan={5} className="c-muted">Niciun preview cu watermark încă.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
