import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHead, Stat } from "@/components/ui";
import { getClipBoard } from "@/lib/data";

export const metadata: Metadata = { title: "Clipuri" };

export default async function ClipsPage({ params }: { params: Promise<{ id: string }> }) {
  const board = await getClipBoard((await params).id);
  if (!board) notFound();

  return (
    <div className="stack main-wide" style={{ gap: 24 }}>
      <PageHead crumb={<><Link href={`/tracks/${board.trackId}`}>{board.title}</Link> / Clipuri</>} title="Clipuri">
        {board.stats.map((s) => <Stat key={s.k} k={s.k} v={s.v} color={s.accent ? "var(--accent)" : undefined} />)}
      </PageHead>

      <div className="board-scroll">
        <div className="board board-6">
          {board.columns.map((col) => (
            <section key={col.status} className="col" aria-label={col.status} style={{ minHeight: 560 }}>
              <div className="row-between" style={{ padding: "2px 4px 6px", flexWrap: "nowrap" }}>
                <span className="row mono" style={{ gap: 8, fontSize: 12, fontWeight: 500, color: col.color }}>
                  <span className="dot" style={{ background: col.color }} />{col.status}
                </span>
                <span className="mono" style={{ fontSize: 12, color: "var(--muted-2)" }}>{col.cards.length}</span>
              </div>
              {col.cards.map((c, i) => (
                <article key={i} className="mini">
                  <div className="mini-thumb" style={{ background: c.bg }}>
                    <span className="phone-tag" style={{ top: 8, left: 8, fontSize: 10, padding: "2px 6px" }}>{c.tpl}</span>
                    {c.overlay}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.3 }}>{c.title}</div>
                  <div className="mini-meta"><span>{c.meta}</span><span>{c.cost}</span></div>
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>

      <div style={{ fontSize: 12, color: "var(--muted-2)" }}>
        Fluxul: DRAFT → RENDERING → PENDING_APPROVAL → APPROVED / REJECTED → SCHEDULED. Doar clipurile din template-uri merg prin Buffer.
      </div>
    </div>
  );
}
