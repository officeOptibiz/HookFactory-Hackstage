import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/ClipGrid";
import { ClipThumb } from "@/components/ClipThumb";
import { PageHead } from "@/components/ui";
import { getClipGallery } from "@/lib/data";

export const metadata: Metadata = { title: "Clipuri" };

export default async function ClipsGalleryPage() {
  const tracks = await getClipGallery();
  const busy = tracks.some((t) => t.rendering > 0);

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb="Toate piesele" title="Clipuri" />
      <AutoRefresh active={busy} />

      {tracks.length === 0 ? (
        <section className="card stack" style={{ padding: 24, gap: 8 }}>
          <h2 className="h2">Niciun clip încă</h2>
          <div className="body-text">Deschide o piesă analizată și apasă „Randează”. Clipurile apar aici, grupate pe piesă.</div>
          <div><Link href="/tracks" className="btn btn-primary">Mergi la piese</Link></div>
        </section>
      ) : (
        <div className="grid-auto" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" }}>
          {tracks.map((t) => (
            <Link key={t.id} href={`/clips/${t.id}`} className="track-card">
              <div className="track-card-thumbs">
                {Array.from({ length: 4 }, (_, i) => {
                  const c = t.preview[i];
                  return (
                    <span key={i} style={{ background: c ? "#000" : t.cover }}>
                      {c?.video ? <ClipThumb video={c.video} /> : null}
                    </span>
                  );
                })}
              </div>
              <div className="row-between" style={{ flexWrap: "nowrap" }}>
                <span className="row" style={{ gap: 10, minWidth: 0 }}>
                  <span className="cover" style={{ background: t.cover }} />
                  <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span>
                </span>
                <span className="mono c-muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                  {t.ready}/{t.total} gata{t.rendering ? ` · ${t.rendering} în randare` : ""}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
