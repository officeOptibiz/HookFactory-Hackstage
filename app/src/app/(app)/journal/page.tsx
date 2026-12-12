import type { Metadata } from "next";
import { PageHead, Stat } from "@/components/ui";
import { getJournal } from "@/lib/data";
import { JournalTable } from "./JournalTable";

export const metadata: Metadata = { title: "Jurnal aprobări" };

export default async function JournalPage() {
  const { rows, stats } = await getJournal();
  return (
    <>
      <PageHead crumb="Audit · nu se poate edita" title="Jurnal aprobări">
        <button type="button" className="btn">Exportă CSV</button>
        <button type="button" className="btn">Raport PDF semnat</button>
      </PageHead>
      <div className="grid-4">
        {stats.map((s) => <Stat key={s.k} k={s.k} v={s.v} color={s.color} />)}
      </div>
      <JournalTable rows={rows} />
    </>
  );
}
