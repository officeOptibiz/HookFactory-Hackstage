/**
 * Live data from Supabase (Postgres + RLS). Only data.ts imports this file.
 * Each function returns the same view-model shape as its demo counterpart.
 */
import type { ClipTile, Concept, Hook, JournalRow, MobileReview, ReviewItem, ReviewState, TrackRow, Workspace } from "./view";
import { C } from "./view";
import { cleanStyle, styleLabel } from "./style";
import type { TrendsData } from "./trends";
import type { HookEdits } from "./hooks";
import { defaultDescription, defaultYoutubeTitle, normalizeTags } from "./caption";
import { env } from "./env";
import { supabaseServer } from "./supabase/server";
import type { Clip, ClipStatus, Track } from "./types";

/* ---------- small formatters ---------- */

type Segment = {
  id: string; rank: number; kind?: "chorus" | "drop" | "verse"; start_s: number; end_s: number; score: number; lyrics?: string; reason?: string;
  features?: { energy?: number; repetition?: number; vocal_density?: number };
};
type Analysis = {
  duration_s?: number; tempo_bpm?: number; segments?: Segment[]; transcribe_provider?: string;
  beats_s?: number[]; words?: { w: string; start_s: number; end_s: number }[];
};

const COVERS = [C.violet, C.brown, C.navy, C.green];
const KIND: Record<string, string> = { karaoke: "KARAOKE", pov: "POV", beat_montage: "MONTAJ" };
const TINT: Record<string, string> = { karaoke: "var(--accent)", pov: "var(--violet)", beat_montage: "var(--orange)" };
const BG: Record<string, string> = { karaoke: C.violet, pov: C.brown, beat_montage: C.green };
const TITLE: Record<string, string> = {
  karaoke: "Versuri pe ecran, cuvânt cu cuvânt",
  pov: "POV cu text mare pe hook",
  beat_montage: "Montaj de poze tăiat pe beat",
};

/** A clip stuck in RENDERING longer than this (app restarted mid-queue) no longer blocks new renders. */
export const STALE_RENDER_MS = 20 * 60 * 1000;
/** Same for a track left in ANALYZING (the worker timeout is 14 min). */
export const STALE_ANALYSIS_MS = 20 * 60 * 1000;
const isLiveRender = (c: { status: ClipStatus; updated_at?: string | null }) =>
  c.status === "RENDERING" && (!c.updated_at || Date.now() - new Date(c.updated_at).getTime() < STALE_RENDER_MS);

export const mmss = (s?: number | null) => {
  if (s == null || !Number.isFinite(s)) return "—";
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const cover = (id: string) => COVERS[[...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COVERS.length];

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "acum";
  if (m < 60) return `acum ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `acum ${h} h`;
  if (h < 48) return "ieri";
  return new Date(iso).toLocaleDateString("ro-RO", { day: "numeric", month: "short", timeZone: "Europe/Bucharest" });
}

const KIND_RO: Record<string, string> = { chorus: "refren", drop: "drop", verse: "strofă" };
const hookName = (s: Segment) => (s.kind ? `Hook ${s.rank} · ${KIND_RO[s.kind] ?? s.kind}` : `Hook ${s.rank}`);
const hookRange = (s: Segment) => `${mmss(s.start_s)} – ${mmss(s.end_s)}`;

function segmentsOf(a: Analysis | null): Segment[] {
  return [...(a?.segments ?? [])].sort((x, y) => x.rank - y.rank);
}

async function db() {
  return supabaseServer();
}

/* ---------- API shapes ---------- */

export async function listTracks(): Promise<Track[]> {
  const sb = await db();
  const { data, error } = await sb.from("tracks").select("id,title,artist,status,created_at,updated_at").order("created_at", { ascending: false });
  if (error) throw error;
  return data as Track[];
}

export async function getTrack(id: string): Promise<(Track & { analysis: unknown }) | null> {
  const sb = await db();
  const { data, error } = await sb.from("tracks").select("id,title,artist,status,analysis,created_at,updated_at").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as (Track & { analysis: unknown }) | null;
}

export async function listClips(trackId: string): Promise<Clip[]> {
  const sb = await db();
  const { data, error } = await sb.from("clips").select("*").eq("track_id", trackId).order("created_at");
  if (error) throw error;
  return (data ?? []).map((c) => ({ ...c, width: 1080, height: 1920 })) as Clip[];
}

/* ---------- Library ---------- */

type TrackListRow = {
  id: string; title: string; status: Track["status"]; released: boolean; created_at: string; updated_at: string;
  duration: number | null; bpm: number | null;
  clips: { status: ClipStatus; updated_at: string }[];
};

export async function getTrackRows(): Promise<TrackRow[]> {
  const sb = await db();
  const { data, error } = await sb
    .from("tracks")
    .select("id,title,status,released,created_at,updated_at,duration:analysis->duration_s,bpm:analysis->tempo_bpm,clips(status,updated_at)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as TrackListRow[]).map((t) => {
    const clips = t.clips ?? [];
    const rendered = clips.filter((c) => !["DRAFT", "RENDERING"].includes(c.status)).length;
    const approved = clips.filter((c) => c.status === "APPROVED" || c.status === "SCHEDULED").length;
    const pipeline =
      t.status === "FAILED" ? { text: "eroare", color: "var(--red)" }
      : t.status === "UPLOADED" ? { text: "încărcat", color: "var(--fg-4)" }
      : t.status === "ANALYZING" ? { text: "analiză…", color: "var(--cyan)" }
      : clips.some(isLiveRender) ? { text: `randare ${rendered}/${clips.length}`, color: "var(--amber)" }
      : { text: "gata", color: "var(--accent)" };
    return {
      id: t.id,
      title: t.title,
      meta: [t.duration ? mmss(Number(t.duration)) : null, t.bpm ? `${Math.round(Number(t.bpm))} BPM` : null].filter(Boolean).join(" · ") || "în analiză",
      cover: cover(t.id),
      released: t.released,
      pipeline,
      clips: clips.length ? String(clips.length) : "—",
      approved: clips.length ? String(approved) : "—",
      activity: ago(t.updated_at),
    };
  });
}

/* ---------- Workspace ---------- */

type ConceptRow = { id: string; segment_id: string; template: string; on_screen_text: string; description: string; hashtags: string[]; trend?: string | null };

export type RenderState = "none" | "rendering" | "done";
export type WorkspaceView = Workspace & {
  status: Track["status"]; owned: boolean; assetCount: number; released: boolean; artistName: string | null;
  rendering: number; rendered: number; conceptState: Record<string, RenderState>;
  /** clips still generating their AI shots (worker /ai-shots, minutes) */
  aiGenerating: number;
  trends: TrendsData | null; trendsAt: string | null;
  /** for the hook handles: snap on beats and on word starts */
  timeline: { durationS: number; beats: number[]; wordStarts: number[] };
};

export async function getWorkspace(trackId: string): Promise<WorkspaceView | null> {
  const sb = await db();
  const [{ data: t, error }, { data: concepts }, { data: clips }, { data: auth }, { count: assetCount }] = await Promise.all([
    sb.from("tracks").select("id,title,artist,status,released,analysis,owner_id,updated_at,trends,trends_at,hook_edits").eq("id", trackId).maybeSingle(),
    sb.from("concepts").select("id,segment_id,template,on_screen_text,description,hashtags,trend").eq("track_id", trackId).order("id"),
    sb.from("clips").select("status,storage_key,concept_id,updated_at,ai_phase").eq("track_id", trackId),
    sb.auth.getUser(),
    sb.from("assets").select("id", { count: "exact", head: true }).eq("track_id", trackId),
  ]);
  if (error) throw error;
  if (!t) return null;

  // An analysis that never reported back can be started again.
  const status: Track["status"] = t.status === "ANALYZING" && Date.now() - new Date(t.updated_at).getTime() > STALE_ANALYSIS_MS ? "FAILED" : t.status;
  const a = (t.analysis ?? null) as Analysis | null;
  const segs = segmentsOf(a);
  const dur = a?.duration_s ?? 0;
  const BARS = 140;
  const edits = (t.hook_edits ?? {}) as HookEdits;
  const hooks: Hook[] = segs.map((orig) => {
    const e = edits[orig.id];
    const s = e ? { ...orig, start_s: e.start_s, end_s: e.end_s } : orig;
    const lyric = e
      ? (a?.words ?? []).filter((w) => w.start_s >= s.start_s - 0.01 && w.end_s <= s.end_s + 0.15).map((w) => w.w.trim()).join(" ")
      : orig.lyrics ?? "";
    return {
      segmentId: s.id,
      label: hookName(s),
      range: hookRange(s),
      score: s.score.toFixed(2),
      lyric,
      bars: dur ? [Math.floor((s.start_s / dur) * BARS), Math.ceil((s.end_s / dur) * BARS)] : [0, 0],
      why: s.reason ?? "",
      startS: s.start_s, endS: s.end_s, origStartS: orig.start_s, origEndS: orig.end_s, edited: Boolean(e),
    };
  });
  const cs: Concept[] = ((concepts ?? []) as ConceptRow[]).map((c) => ({
    id: c.id,
    segmentId: c.segment_id,
    kind: KIND[c.template] ?? c.template.toUpperCase(),
    title: TITLE[c.template] ?? c.template,
    desc: c.description,
    tags: (c.hashtags ?? []).join(" "),
    overlay: c.on_screen_text,
    tint: TINT[c.template] ?? "var(--accent)",
    trend: c.trend ?? null,
  }));
  const top = segs[0];
  const analyzed = status === "ANALYZED";
  const all = clips ?? [];
  const done = all.filter((c) => c.storage_key).length;
  const rendering = all.filter(isLiveRender);
  const conceptState: Record<string, RenderState> = {};
  for (const c of all) {
    if (!c.concept_id) continue;
    if (isLiveRender(c)) conceptState[c.concept_id] = "rendering";
    else if (c.storage_key && conceptState[c.concept_id] !== "rendering") conceptState[c.concept_id] = "done";
  }

  return {
    trackId: t.id,
    title: t.title,
    status,
    owned: Boolean(auth.user && t.owner_id === auth.user.id),
    released: Boolean(t.released),
    assetCount: assetCount ?? 0,
    artistName: t.artist ?? null,
    rendering: rendering.length,
    aiGenerating: rendering.filter((c) => c.ai_phase === "shots").length,
    trends: (t.trends ?? null) as TrendsData | null,
    trendsAt: t.trends_at ?? null,
    timeline: { durationS: dur, beats: (a?.beats_s ?? []).map((b) => Math.round(b * 1000) / 1000), wordStarts: (a?.words ?? []).map((w) => Math.round(w.start_s * 1000) / 1000) },
    rendered: done,
    conceptState,
    crumb: t.owner_id ? "Piese" : "Piese / Demo",
    duration: mmss(dur || null),
    bpm: Math.round(a?.tempo_bpm ?? 0),
    linkExpires: `${Math.round(env.signedUrlTtl / 60)} min`,
    steps: [
      { name: "Încărcare", meta: "stocare privată", done: true },
      { name: "Demucs", meta: analyzed ? "voce izolată" : "în așteptare", done: analyzed },
      { name: "Whisper", meta: analyzed ? (a?.transcribe_provider ?? "cuvinte") : "în așteptare", done: analyzed },
      { name: "librosa", meta: analyzed ? `${segs.length} candidați` : "în așteptare", done: analyzed },
      { name: "LLM", meta: analyzed ? `${cs.length} concepte` : "în așteptare", done: analyzed && cs.length > 0 },
      { name: "Randare", meta: rendering.length ? `în randare · ${rendering.length} rămase` : `${done} clipuri gata`, done: done > 0 && rendering.length === 0 },
    ],
    hooks,
    concepts: cs,
    signals: top
      ? [
          { v: `${Math.round((top.features?.energy ?? 0) * 100)}%`, k: "energie" },
          { v: (top.features?.repetition ?? 0).toFixed(2), k: "repetiție" },
          { v: `${Math.round(top.end_s - top.start_s)} s`, k: "durată hook" },
        ]
      : [],
    axis: dur ? [0, 0.25, 0.5, 0.75, 1].map((f) => mmss(dur * f)) : [],
  };
}

/* ---------- Clips grid ---------- */

type ClipRow = {
  id: string; track_id: string; storage_key?: string | null; segment_id: string; template: string; status: ClipStatus; duration_s: number | null;
  render_ms: number | null; created_at: string; updated_at?: string;
  style?: unknown; revision_of?: string | null; feedback?: string | null;
  ai_generated_background?: boolean; ai_mode?: "mix" | "only" | null; ai_phase?: "shots" | "render" | null; cost_usd?: number | string | null;
  concepts: { on_screen_text: string; description: string; hashtags: string[] } | null;
  tracks?: { title: string; analysis: Analysis | null } | null;
};

function hookLabel(segs: Segment[], segmentId: string) {
  const s = segs.find((x) => x.id === segmentId);
  return s ? { name: hookName(s), short: `H${s.rank}`, range: hookRange(s).replace(/ /g, "") } : { name: segmentId, short: segmentId, range: "" };
}

function toTile(r: ClipRow, segs: Segment[]): ClipTile {
  const h = hookLabel(segs, r.segment_id);
  const stuck = r.status === "RENDERING" && !isLiveRender(r);
  return {
    id: r.id,
    status: stuck ? "DRAFT" : r.status,
    kind: KIND[r.template] ?? r.template,
    title: `${KIND[r.template] ?? r.template} · ${h.name}`,
    overlay: r.concepts?.on_screen_text ?? "",
    bg: BG[r.template] ?? C.navy,
    duration: r.duration_s ? `${Math.round(Number(r.duration_s))} s` : "—",
    created: ago(r.created_at),
    video: r.storage_key ? `/api/clips/${r.id}/video` : undefined,
    error: stuck ? "randarea s-a întrerupt" : r.status === "DRAFT" ? "randarea a eșuat" : undefined,
    ai: Boolean(r.ai_generated_background || r.ai_mode),
    aiMode: r.ai_mode ?? null,
    aiPhase: r.status === "RENDERING" ? r.ai_phase ?? null : null,
    cost: usd(r.cost_usd),
  };
}

/** "~1,80 $" for a positive estimated cost, otherwise undefined. */
function usd(v: number | string | null | undefined) {
  const n = Number(v ?? 0);
  return n > 0 ? `~${n.toFixed(2).replace(".", ",")} $` : undefined;
}

const TILE_COLS = "id,track_id,storage_key,segment_id,template,status,duration_s,render_ms,created_at,updated_at,ai_generated_background,ai_mode,ai_phase,cost_usd,concepts(on_screen_text,description,hashtags)";

/** Every clip of one track, newest first. */
export async function getTrackClips(trackId: string): Promise<{ trackId: string; title: string; clips: ClipTile[] } | null> {
  const sb = await db();
  const [{ data: t }, { data, error }] = await Promise.all([
    sb.from("tracks").select("id,title,analysis").eq("id", trackId).maybeSingle(),
    sb.from("clips").select(TILE_COLS).eq("track_id", trackId).order("created_at", { ascending: false }),
  ]);
  if (error) throw error;
  if (!t) return null;
  const segs = segmentsOf(t.analysis as Analysis | null);
  return { trackId: t.id, title: t.title, clips: ((data ?? []) as unknown as ClipRow[]).map((r) => toTile(r, segs)) };
}

export type GalleryTrack = { id: string; title: string; cover: string; total: number; ready: number; rendering: number; preview: ClipTile[] };

/** Tracks that have clips, for the Clipuri page. */
export async function getClipGallery(): Promise<GalleryTrack[]> {
  const sb = await db();
  const { data, error } = await sb
    .from("tracks")
    .select(`id,title,analysis,created_at,clips(${TILE_COLS})`)
    .order("created_at", { ascending: false });
  if (error) throw error;
  type Row = { id: string; title: string; analysis: Analysis | null; clips: ClipRow[] | null };
  return ((data ?? []) as unknown as Row[])
    .filter((t) => t.clips?.length)
    .map((t) => {
      const segs = segmentsOf(t.analysis);
      const tiles = [...(t.clips ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at)).map((r) => toTile(r, segs));
      return {
        id: t.id,
        title: t.title,
        cover: cover(t.id),
        total: tiles.length,
        ready: tiles.filter((c) => c.video).length,
        rendering: tiles.filter((c) => c.status === "RENDERING").length,
        preview: tiles.filter((c) => c.video).slice(0, 4),
      };
    });
}

/* ---------- Approvals ---------- */

const STATE: Partial<Record<ClipStatus, ReviewState>> = { PENDING_APPROVAL: "pending", APPROVED: "approved", REJECTED: "rejected" };

function toReviewItem(r: ClipRow, segs: Segment[]): ReviewItem {
  const h = hookLabel(segs, r.segment_id);
  return {
    clipId: r.id,
    trackId: r.track_id,
    track: r.tracks?.title ?? "—",
    duration: r.duration_s ? `${Math.round(Number(r.duration_s))} s` : "—",
    title: `${KIND[r.template] ?? r.template} · ${h.name}`,
    hook: `${h.name.toLowerCase()} · ${h.range}`,
    range: h.range,
    kind: KIND[r.template] ?? r.template,
    thumb: BG[r.template] ?? C.navy,
    wm: `#${r.id.slice(-6).toUpperCase()}`,
    overlay: r.concepts?.on_screen_text ?? "",
    desc: r.concepts?.description ?? "",
    tags: (r.concepts?.hashtags ?? []).join(" "),
    state: STATE[r.status] ?? "pending",
    video: r.storage_key ? `/api/clips/${r.id}/video` : undefined,
    revisionOf: r.revision_of ?? null,
    ai: Boolean(r.ai_generated_background || r.ai_mode),
    cost: usd(r.cost_usd),
    feedback: r.feedback ?? null,
    look: styleLabel(cleanStyle(r.style)) || (r.template === "pov" ? "POV implicit: fără versuri, doar caseta POV" : ""),
  };
}

export async function getReviewQueue() {
  const sb = await db();
  const { data, error } = await sb
    .from("clips")
    .select("id,track_id,storage_key,segment_id,template,status,duration_s,render_ms,created_at,style,revision_of,feedback,ai_generated_background,ai_mode,cost_usd,concepts(on_screen_text,description,hashtags),tracks(title,analysis)")
    .in("status", ["PENDING_APPROVAL", "APPROVED", "REJECTED"])
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ClipRow[];
  // Pending first, then the rest, newest first inside each group.
  rows.sort((a, b) => Number(b.status === "PENDING_APPROVAL") - Number(a.status === "PENDING_APPROVAL"));
  const items = rows.map((r) => toReviewItem(r, segmentsOf(r.tracks?.analysis ?? null)));
  // Tracks in the queue (the magic link is per track), pending ones first.
  const tracks: { id: string; title: string; pending: number }[] = [];
  for (const i of items) {
    let t = tracks.find((x) => x.id === i.trackId);
    if (!t) tracks.push((t = { id: i.trackId, title: i.track, pending: 0 }));
    if (i.state === "pending") t.pending++;
  }
  return { items, tracks };
}

/* ---------- Journal ---------- */

type LogRow = {
  id: number; actor: string; action: string; comment: string | null; ip: string | null; created_at: string;
  from_status: ClipStatus | null; to_status: ClipStatus | null;
  clips: { template: string; segment_id: string; tracks: { title: string; analysis: Analysis | null } | null } | null;
};
type LinkRow = { recipient: string; created_at: string; expires_at: string; revoked_at: string | null; tracks: { title: string } | null };

const LOG_ACTION: Record<string, { action: string; tone: string }> = {
  APPROVE: { action: "APPROVED", tone: "pill-green" },
  REJECT: { action: "REJECTED", tone: "pill-red" },
  COMMENT: { action: "COMENTARIU", tone: "pill-violet" },
  STATUS_CHANGE: { action: "ANULAT", tone: "pill-amber" },
  SCHEDULE: { action: "SCHEDULED", tone: "pill-violet" },
};

const hms = (iso: string) => new Date(iso).toLocaleTimeString("ro-RO", { hour12: false, timeZone: "Europe/Bucharest" });

export async function getJournal() {
  const sb = await db();
  const [{ data: logs, error }, { data: links }, { data: cmpLogs }, { data: cmpLinks }] = await Promise.all([
    sb.from("approval_log").select("id,actor,action,comment,ip,created_at,from_status,to_status,clips(template,segment_id,tracks(title,analysis))").order("created_at", { ascending: false }).limit(200),
    sb.from("magic_links").select("recipient,created_at,expires_at,revoked_at,tracks(title)").order("created_at", { ascending: false }).limit(100),
    sb.from("campaign_approval_log").select("id,actor,action,comment,ip,created_at,from_status,to_status,campaigns(name)").order("created_at", { ascending: false }).limit(200),
    sb.from("campaign_magic_links").select("recipient,created_at,expires_at,revoked_at,campaigns(name)").order("created_at", { ascending: false }).limit(100),
  ]);
  type CmpLog = Omit<LogRow, "clips"> & { campaigns: { name: string } | null };
  type CmpLink = Omit<LinkRow, "tracks"> & { campaigns: { name: string } | null };
  if (error) throw error;

  const entries: (JournalRow & { at: string })[] = [
    ...((logs ?? []) as unknown as LogRow[]).map((l) => {
      const a =
        l.actor === "revizie AI" ? { action: "REVIZIE AI", tone: "pill-cyan" }
        : l.action === "STATUS_CHANGE" && l.to_status === "RENDERING" ? { action: "RANDARE", tone: "pill-cyan" }
        : l.action === "STATUS_CHANGE" && l.from_status === "RENDERING" && l.to_status === "PENDING_APPROVAL" ? { action: "RENDERED", tone: "pill-cyan" }
        : l.action === "STATUS_CHANGE" && l.from_status === "RENDERING" ? { action: "RANDARE EȘUATĂ", tone: "pill-red" }
        : LOG_ACTION[l.action] ?? { action: l.action, tone: "pill-grey" };
      const h = l.clips ? hookLabel(segmentsOf(l.clips.tracks?.analysis ?? null), l.clips.segment_id) : null;
      const system = l.actor === "worker" || l.actor === "revizie AI";
      const byLink = !system && !l.actor.includes("@");
      return {
        at: l.created_at,
        time: hms(l.created_at),
        who: l.actor,
        role: l.actor === "revizie AI" ? "AI" : system ? "worker" : byLink ? "magic link" : "cont",
        action: a.action,
        tone: a.tone,
        kind: (system || a.action === "RANDARE" ? "system" : "approval") as JournalRow["kind"],
        target: l.clips ? `${KIND[l.clips.template] ?? l.clips.template} · ${h?.name}` : "—",
        link: "—",
        device: [byLink ? "magic link" : "web", l.ip].filter(Boolean).join(" · ") + (l.comment ? ` · „${l.comment}”` : ""),
      };
    }),
    ...((cmpLogs ?? []) as unknown as CmpLog[]).map((l) => {
      const a = l.actor === "worker" ? { action: "VIDEO GENERAT", tone: "pill-cyan" } : LOG_ACTION[l.action] ?? { action: l.action, tone: "pill-grey" };
      const system = l.actor === "worker";
      const byLink = !system && !l.actor.includes("@");
      return {
        at: l.created_at,
        time: hms(l.created_at),
        who: l.actor,
        role: system ? "worker" : byLink ? "magic link" : "cont",
        action: a.action,
        tone: a.tone,
        kind: (system ? "system" : "approval") as JournalRow["kind"],
        target: `Campanie · ${l.campaigns?.name ?? "—"}`,
        link: "—",
        device: [byLink ? "magic link" : "web", l.ip].filter(Boolean).join(" · ") + (l.comment ? ` · „${l.comment}”` : ""),
      };
    }),
    ...((cmpLinks ?? []) as unknown as CmpLink[]).map((m) => ({
      at: m.created_at,
      time: hms(m.created_at),
      who: m.recipient,
      role: "destinatar",
      action: m.revoked_at ? "LINK REVOCAT" : "LINK CREAT",
      tone: m.revoked_at ? "pill-amber" : "pill-grey",
      kind: "link" as const,
      target: `${m.campaigns?.name ?? "—"} (campanie)`,
      link: `expiră ${hms(m.expires_at)}`,
      device: "web",
    })),
    ...((links ?? []) as unknown as LinkRow[]).map((m) => ({
      at: m.created_at,
      time: hms(m.created_at),
      who: m.recipient,
      role: "destinatar",
      action: m.revoked_at ? "LINK REVOCAT" : "LINK CREAT",
      tone: m.revoked_at ? "pill-amber" : "pill-grey",
      kind: "link" as const,
      target: `${m.tracks?.title ?? "—"} (piesă)`,
      link: `expiră ${hms(m.expires_at)}`,
      device: "web",
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const today = new Date().toLocaleDateString("ro-RO", { timeZone: "Europe/Bucharest" });
  const isToday = (iso: string) => new Date(iso).toLocaleDateString("ro-RO", { timeZone: "Europe/Bucharest" }) === today;
  const now = Date.now();
  const rows: JournalRow[] = entries.map(({ at: _at, ...r }) => r);
  return {
    rows,
    stats: [
      { k: "Evenimente azi", v: String(entries.filter((e) => isToday(e.at)).length) },
      { k: "Aprobate", v: String(entries.filter((e) => e.action === "APPROVED").length), color: "var(--accent)" },
      { k: "Respinse", v: String(entries.filter((e) => e.action === "REJECTED").length), color: "var(--red)" },
      { k: "Link-uri active", v: String([...((links ?? []) as unknown as LinkRow[]), ...((cmpLinks ?? []) as unknown as CmpLink[])].filter((m) => !m.revoked_at && new Date(m.expires_at).getTime() > now).length) },
    ],
  };
}

/* ---------- Magic-link review (anon) ---------- */

type ReviewRpc = {
  recipient: string; expires_at: string;
  track: { id: string; title: string; analysis: Analysis | null };
  clips: { id: string; segment_id: string; template: string; status: ClipStatus; duration_s: number | null; on_screen_text: string; hashtags: string[] }[];
};

export async function getMobileReview(token: string): Promise<MobileReview | null> {
  const sb = await db();
  const { data, error } = await sb.rpc("get_review", { p_token: token });
  if (error) throw error;
  const r = data as ReviewRpc | null;
  if (!r || r.clips.length === 0) return null;
  const idx = Math.max(0, r.clips.findIndex((c) => c.status === "PENDING_APPROVAL"));
  const c = r.clips[idx];
  const segs = segmentsOf(r.track.analysis);
  const h = hookLabel(segs, c.segment_id);
  const mins = Math.max(0, Math.round((new Date(r.expires_at).getTime() - Date.now()) / 60000));
  return {
    clipId: c.id,
    position: `Clip ${idx + 1} din ${r.clips.length}`,
    track: r.track.title,
    title: `${KIND[c.template] ?? c.template} · ${h.name}`,
    expires: mins >= 120 ? `${Math.round(mins / 60)} h` : `${mins} min`,
    wm: `#${c.id.slice(-6).toUpperCase()}`,
    duration: c.duration_s ? `${Math.round(Number(c.duration_s))} s` : "—",
    tags: [...(c.hashtags ?? []).slice(0, 2), "TikTok + Reels"],
    signedAs: r.recipient,
    overlay: c.on_screen_text,
    state: STATE[c.status] ?? "pending",
    pendingLeft: r.clips.filter((x) => x.status === "PENDING_APPROVAL").length,
    video: process.env.SUPABASE_SECRET_KEY ? `/api/clips/${c.id}/video?token=${encodeURIComponent(token)}` : undefined,
  };
}

/* ---------- Publishing (Buffer) ---------- */

export type PublishClip = ClipTile & {
  trackId: string; track: string; bufferPostId: string | null; owned: boolean;
  /** What the post says when the user leaves the fields empty. */
  defaultText: string; defaultTags: string; defaultYtTitle: string;
};

/** Approved clips waiting for Buffer + clips already sent there, newest first. */
export async function getPublishClips(): Promise<PublishClip[]> {
  const sb = await db();
  const [{ data, error }, { data: auth }] = await Promise.all([
    sb
      .from("clips")
      .select(`${TILE_COLS},buffer_post_id,tracks(title,artist,analysis,owner_id)`)
      .in("status", ["APPROVED", "SCHEDULED"])
      .order("updated_at", { ascending: false })
      .limit(100),
    sb.auth.getUser(),
  ]);
  if (error) throw error;
  type Row = ClipRow & { buffer_post_id: string | null; tracks: { title: string; artist: string | null; analysis: Analysis | null; owner_id: string | null } | null };
  return ((data ?? []) as unknown as Row[]).map((r) => ({
    ...toTile(r, segmentsOf(r.tracks?.analysis ?? null)),
    trackId: r.track_id,
    track: r.tracks?.title ?? "—",
    bufferPostId: r.buffer_post_id,
    owned: Boolean(auth.user && r.tracks?.owner_id === auth.user.id),
    defaultText: defaultDescription({ overlay: r.concepts?.on_screen_text, artist: r.tracks?.artist, title: r.tracks?.title }),
    defaultTags: normalizeTags(r.concepts?.hashtags ?? []),
    defaultYtTitle: defaultYoutubeTitle({ overlay: r.concepts?.on_screen_text, artist: r.tracks?.artist, title: r.tracks?.title }),
  }));
}
