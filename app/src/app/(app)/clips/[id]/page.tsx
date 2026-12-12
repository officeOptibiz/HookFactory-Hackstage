import { DeleteFailedClips } from "../../tracks/[id]/DeleteFailedClips";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh, ClipGrid } from "@/components/ClipGrid";
import { PageHead, Stat } from "@/components/ui";
import { getTrackClips } from "@/lib/data";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const g = await getTrackClips((await params).id);
  return { title: g ? `Clipuri · ${g.title}` : "Clipuri" };
}

export default async function TrackClipsPage({ params }: Props) {
  const g = await getTrackClips((await params).id);
  if (!g) notFound();
  const ready = g.clips.filter((c) => c.video).length;
  const rendering = g.clips.filter((c) => c.status === "RENDERING").length;
  const pending = g.clips.filter((c) => c.status === "PENDING_APPROVAL").length;

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb={<><Link href="/clips">Clipuri</Link> / <Link href={`/tracks/${g.trackId}`}>{g.title}</Link></>} title={g.title}>
        <Stat k="Gata" v={String(ready)} color="var(--accent)" />
        <Stat k="În randare" v={String(rendering)} />
        <Stat k="De aprobat" v={String(pending)} />
        {g.clips.some((c) => c.status === "DRAFT" && !c.video) ? (
          <DeleteFailedClips trackId={g.trackId} count={g.clips.filter((c) => c.status === "DRAFT" && !c.video).length} />
        ) : null}
        <Link href={`/tracks/${g.trackId}`} className="btn">Deschide piesa</Link>
      </PageHead>
      <AutoRefresh active={rendering > 0} />

      {g.clips.length ? (
        <ClipGrid clips={g.clips} canDelete />
      ) : (
        <section className="card stack" style={{ padding: 24, gap: 8 }}>
          <div className="body-text">Piesa nu are clipuri încă. Pornește randarea din pagina piesei.</div>
        </section>
      )}
    </div>
  );
}
