import type { Metadata } from "next";
import { ExampleBanner, PageHead } from "@/components/ui";
import { bufferConfigured, listChannels, listPosts, type BufferChannel, type BufferPost } from "@/lib/buffer";
import { getCampaignPublish } from "@/lib/campaign-review";
import { getPublishClips } from "@/lib/data";
import { variations } from "@/lib/placeholder";
import { PublishPanel } from "./PublishPanel";

export const metadata: Metadata = { title: "Coada Buffer" };
export const dynamic = "force-dynamic";

const TZ = "Europe/Bucharest";
const SERVICE: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram Reels", youtube: "YouTube Shorts", facebook: "Facebook" };
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const when = (iso: string) => new Date(iso).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });

const POST_STATE: Record<string, { t: string; c: string }> = {
  scheduled: { t: "programat", c: "pill-violet" },
  sending: { t: "se trimite", c: "pill-cyan" },
  sent: { t: "publicat", c: "pill-green" },
  error: { t: "eroare", c: "pill-red" },
};

export default async function BufferPage() {
  const [clips, campaignVideos] = await Promise.all([getPublishClips(), getCampaignPublish()]);
  let channels: BufferChannel[] = [];
  let posts: BufferPost[] = [];
  let bufferError: string | null = null;
  if (bufferConfigured()) {
    try {
      [channels, posts] = await Promise.all([listChannels(), listPosts()]);
    } catch (e) {
      bufferError = e instanceof Error ? e.message : "Buffer nu răspunde";
    }
  } else {
    bufferError = "Buffer nu e configurat: lipsește BUFFER_API_KEY pe server.";
  }

  // Our clip for each Buffer post (thumbnail + title).
  // Campaign videos look like clips here: title = campaign, "track" = artist × brand.
  const cmpTiles = campaignVideos.map((v) => ({
    id: v.assetId, status: v.status, title: v.campaign, track: [v.artist, v.brand].filter((x) => x && x !== "—").join(" × ") || "campanie",
    overlay: v.product, bg: "#1A2230", video: v.video ?? undefined, duration: v.duration, bufferPostId: v.bufferPostId,
    defaultText: v.defaultText, defaultTags: "", defaultYtTitle: v.defaultYtTitle, ai: false, campaign: true, owned: true,
  }));
  const byPost = new Map([...clips, ...cmpTiles].flatMap((c) => (c.bufferPostId ?? "").split(",").filter(Boolean).map((id) => [id, c] as const)));
  const toSend = [...clips.filter((c) => c.status === "APPROVED" && c.owned && c.video), ...cmpTiles.filter((c) => c.status === "APPROVED" && c.video)];

  // Next 7 days, Bucharest time.
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today.getTime() + i * 86_400_000);
    return {
      key: dayKey(d),
      name: d.toLocaleDateString("ro-RO", { weekday: "short", timeZone: TZ }).replace(".", ""),
      date: d.toLocaleDateString("ro-RO", { day: "numeric", timeZone: TZ }),
      today: i === 0,
    };
  });
  const upcoming = posts.filter((p) => p.dueAt && (p.status === "scheduled" || p.status === "sending" || p.status === "sent"));
  const later = posts.filter((p) => p.status === "scheduled" && p.dueAt && dayKey(new Date(p.dueAt)) > days[6].key);
  const recent = posts.filter((p) => p.status === "sent" || p.status === "error").sort((a, b) => (b.sentAt ?? b.dueAt ?? "").localeCompare(a.sentAt ?? a.dueAt ?? "")).slice(0, 8);
  const label = `${days[0].date} – ${days[6].date} ${new Date(today.getTime() + 6 * 86_400_000).toLocaleDateString("ro-RO", { month: "short", timeZone: TZ })}`;

  return (
    <>
      <PageHead crumb="Publicare" title="Coada Buffer">
        {channels.map((c) => (
          <span key={c.id} className="btn btn-sm" style={{ height: 40, cursor: "default" }} title={c.isDisconnected ? "Deconectat în Buffer" : "Conectat"}>
            <span className="dot" style={{ background: c.isDisconnected ? "var(--red)" : "var(--accent)" }} />
            {SERVICE[c.service] ?? c.service} · {c.name}
          </span>
        ))}
        <span className="btn btn-sm" style={{ height: 40, cursor: "default" }}>{label}</span>
      </PageHead>

      {bufferError ? <div role="alert" className="card c-red" style={{ padding: 14, fontSize: 13 }}>{bufferError}</div> : null}

      <section className="card stack" style={{ gap: 12 }} aria-label="De trimis în Buffer">
        <div className="row-between">
          <h2 className="h3">Aprobate, de trimis</h2>
          <span className="sub">{toSend.length} clipuri și video-uri de campanie</span>
        </div>
        {channels.length || bufferError ? null : <div className="c-muted" style={{ fontSize: 13 }}>Niciun canal conectat în Buffer.</div>}
        <PublishPanel
          channels={channels.map((c) => ({ id: c.id, name: c.name, service: c.service, isDisconnected: c.isDisconnected }))}
          clips={channels.length ? toSend.map((c) => ({ id: c.id, title: c.title, track: c.track, overlay: c.overlay, bg: c.bg, video: c.video, duration: c.duration, defaultText: c.defaultText, defaultTags: c.defaultTags, defaultYtTitle: c.defaultYtTitle, ai: c.ai, campaign: "campaign" in c ? c.campaign : false })) : []}
        />
      </section>

      <div className="board-scroll">
        <div className="board board-7">
          {days.map((d) => {
            const list = upcoming.filter((p) => dayKey(new Date(p.dueAt as string)) === d.key).sort((a, b) => (a.dueAt as string).localeCompare(b.dueAt as string));
            return (
              <section key={d.key} className="col" aria-label={`${d.name} ${d.date}`} style={{ background: d.today ? "#121509" : undefined }}>
                <div className="row-between" style={{ alignItems: "baseline", flexWrap: "nowrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: d.today ? "var(--accent)" : "var(--fg-3)", textTransform: "capitalize" }}>{d.name}</span>
                  <span className="mono" style={{ fontSize: 12, color: "var(--muted-2)" }}>{d.date}</span>
                </div>
                {list.map((p) => {
                  const clip = byPost.get(p.id);
                  return (
                    <a key={p.id} className="mini" style={{ padding: 8, gap: 8, borderRadius: 10, color: "var(--fg)" }} href={p.externalLink ?? undefined} target={p.externalLink ? "_blank" : undefined} rel="noreferrer">
                      <div className="mini-thumb" style={{ height: 120, background: clip?.bg ?? "#1A2230", fontSize: 12, padding: 8, borderRadius: 6 }}>
                        {p.thumbnail ? <img src={p.thumbnail} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : (clip?.overlay ?? p.text.slice(0, 60))}
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 500 }}>{clip?.title ?? p.text.split("\n")[0].slice(0, 40)}</div>
                      <div className="mini-meta"><span>{hm(p.dueAt as string)}</span><span>{SERVICE[p.channelService] ?? p.channelService} · {POST_STATE[p.status]?.t ?? p.status}</span></div>
                    </a>
                  );
                })}
              </section>
            );
          })}
        </div>
      </div>

      {later.length ? (
        <div className="c-muted" style={{ fontSize: 13 }}>+ {later.length} postări programate după {days[6].date} {label.split(" ").pop()}.</div>
      ) : null}

      <section className="wrap">
        <div className="card stack" style={{ flex: "1.4 1 460px" }}>
          <h2 className="h3">Trimise recent</h2>
          {recent.length === 0 ? <div className="c-muted" style={{ fontSize: 13 }}>Nimic publicat încă.</div> : null}
          {recent.map((p) => {
            const clip = byPost.get(p.id);
            const st = POST_STATE[p.status] ?? { t: p.status, c: "pill-grey" };
            return (
              <div key={p.id} className="row-between" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
                <span className="two-line" style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ fontWeight: 500 }}>{clip ? `${clip.title} · ${clip.track}` : p.text.split("\n")[0].slice(0, 60)}</span>
                  <span>{SERVICE[p.channelService] ?? p.channelService} · {p.sentAt ? when(p.sentAt) : p.dueAt ? when(p.dueAt) : "—"}{p.error ? ` · ${p.error}` : ""}</span>
                </span>
                {p.externalLink ? <a className="btn btn-sm" href={p.externalLink} target="_blank" rel="noreferrer">Vezi</a> : null}
                <span className={`pill pill-plain ${st.c}`}>{st.t}</span>
              </div>
            );
          })}
        </div>
        <div className="card stack-sm" style={{ flex: "1 1 300px", gap: 10 }}>
          <h2 className="h3">Reguli de publicare</h2>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "#B4B4BE", lineHeight: 1.6 }}>
            <li>Doar clipuri APPROVED intră în coadă; după trimitere trec în SCHEDULED (în jurnal).</li>
            <li>Buffer primește un link temporar (10 min) doar către clip, niciodată către piesă.</li>
            <li>Clipurile din template-uri pleacă pe toate canalele; video-urile de campanie (generate cu AI) doar pe YouTube / Instagram, cu eticheta „generat cu AI”.</li>
          </ul>
        </div>
      </section>

      <section className="card stack">
        <ExampleBanner>Metricile vin din Buffer după publicare (zilnic). Până atunci, cifrele de mai jos sunt exemplu.</ExampleBanner>
        <h2 className="h3">Variații din metrici</h2>
        <div className="grid-3">
          {variations.map((v) => (
            <div key={v.k} className="tile">
              <div className="k">{v.k}</div>
              <div className="v" style={{ color: v.best ? "var(--accent)" : undefined }}>{v.v}</div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
