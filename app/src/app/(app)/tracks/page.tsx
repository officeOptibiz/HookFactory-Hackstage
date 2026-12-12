import type { Metadata } from "next";
import { PageHead } from "@/components/ui";
import { getTrackRows } from "@/lib/data";
import { UploadPanel } from "./UploadPanel";
import { TrackTable } from "./TrackTable";

export const metadata: Metadata = { title: "Piese" };

export default async function LibraryPage() {
  const rows = await getTrackRows();
  return (
    <>
      <PageHead crumb="Biblioteca ta" title="Piese" />

      <section className="wrap">
        <div style={{ flex: "1.3 1 420px" }}>
          <UploadPanel />
        </div>
        <div className="card stack" style={{ flex: "1 1 320px" }}>
          <div className="label">Setări pentru piesă nouă</div>
          <div className="row-between"><span>Watermark per destinatar</span><span className="toggle" role="switch" aria-checked="true" aria-readonly="true" aria-label="activ" /></div>
          <div className="row-between"><span>Aprobare obligatorie</span><span className="toggle" role="switch" aria-checked="true" aria-readonly="true" aria-label="activ" /></div>
          <div className="row-between"><span>Link-urile expiră după</span><span className="pill mono" style={{ borderRadius: 8 }}>24 h</span></div>
        </div>
      </section>

      <TrackTable rows={rows} />
    </>
  );
}
