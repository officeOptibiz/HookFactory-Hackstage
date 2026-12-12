/**
 * Demo content for every screen, taken from the Claude Design export.
 * Only src/lib/data.ts reads this file. When the backend exists, data.ts
 * returns the same shapes from Postgres / the worker and this file goes away.
 */
import type { ClipStatus } from "./types";

export const C = { violet: "#2B2350", brown: "#3A2218", green: "#1E2A12", navy: "#1A2230" };

/* ---------- Library ---------- */
export type TrackRow = {
  id: string; title: string; meta: string; cover: string; released: boolean;
  pipeline: { text: string; color: string }; clips: string; approved: string; cost: string; activity: string;
};
export const trackRows: TrackRow[] = [
  { id: "trk_demo01", title: "Midnight Signal", meta: "3:12 · 124 BPM", cover: C.violet, released: false, pipeline: { text: "randare 2/9", color: "var(--amber)" }, clips: "8", approved: "2", cost: "$2.64", activity: "acum 4 min" },
  { id: "trk_strada", title: "Strada Lunii", meta: "2:48 · 98 BPM", cover: C.brown, released: false, pipeline: { text: "gata", color: "var(--accent)" }, clips: "9", approved: "6", cost: "$3.10", activity: "ieri" },
  { id: "trk_neon", title: "Neon Bloc", meta: "3:31 · 128 BPM", cover: C.navy, released: false, pipeline: { text: "Demucs…", color: "var(--cyan)" }, clips: "—", approved: "—", cost: "$0.00", activity: "acum 1 min" },
  { id: "trk_vara", title: "Ultima Vară", meta: "3:05 · 110 BPM", cover: C.green, released: true, pipeline: { text: "gata", color: "var(--accent)" }, clips: "12", approved: "10", cost: "$1.92", activity: "5 dec" },
];

/* ---------- Workspace (Main) ---------- */
export type Hook = { segmentId?: string; label: string; range: string; score: string; lyric: string; bars: [number, number]; why: string };
export type Concept = { id?: string; segmentId?: string; kind: string; title: string; desc: string; tags: string; cost: string; overlay: string; tint: string };
export type Workspace = {
  trackId: string; title: string; crumb: string; duration: string; bpm: number; linkExpires: string;
  steps: { name: string; meta: string; done: boolean }[];
  hooks: Hook[]; concepts: Concept[]; signals: { v: string; k: string }[]; axis: string[];
};
export const workspace: Workspace = {
  trackId: "trk_demo01",
  title: "Midnight Signal",
  crumb: "Piese / Lansare Q1",
  duration: "3:12",
  bpm: 124,
  linkExpires: "23:41",
  steps: [
    { name: "Încărcare", meta: "wav · 34 MB", done: true },
    { name: "Demucs", meta: "MPS · 48 s", done: true },
    { name: "Whisper", meta: "cuvinte · 21 s", done: true },
    { name: "librosa", meta: "3 candidați", done: true },
    { name: "LLM", meta: "9 concepte", done: true },
    { name: "Randare", meta: "2 / 9 clipuri", done: false },
  ],
  hooks: [
    { label: "Hook 1 · refren", range: "0:52 – 1:09", score: "0.91", lyric: "Ține-mă aproape până se aprind luminile", bars: [38, 52], why: "Refrenul apare de 4 ori, iar vocea izolată urcă cu 38% în energie față de strofă. Începe pe downbeat și se închide curat după 17 s, deci clipul face loop fără tăietură vizibilă." },
    { label: "Hook 2 · pre-refren", range: "1:56 – 2:12", score: "0.78", lyric: "Semnalul meu te strigă prin oraș", bars: [84, 96], why: "Pre-refrenul construiește tensiune: densitate mare de onset-uri și o frază ușor de citit pe ecran. Bun pentru format POV cu text mare." },
    { label: "Hook 3 · drop", range: "2:33 – 2:49", score: "0.66", lyric: "Doar noi doi și basul în piept", bars: [112, 124], why: "Drop-ul are cea mai mare energie instrumentală, dar vocea e puțină. Potrivit pentru montaj de poze tăiat pe beat." },
  ],
  concepts: [
    { kind: "KARAOKE", title: "Versuri pe fundal, cuvânt cu cuvânt", desc: "Subtitrări la nivel de cuvânt peste fundal Veo abstract. Cuvântul cântat se aprinde.", tags: "#lyrics #nouamuzica #fyp", cost: "≈ $0.82 / clip", overlay: "ține-mă APROAPE", tint: "var(--accent)" },
    { kind: "POV", title: "POV: piesa care îți rămâne în cap", desc: "Text mare pe hook, poză de artist din materiale, zoom lent pe beat.", tags: "#pov #muzicaromaneasca", cost: "≈ $0.04 / clip", overlay: "POV: e 2 noaptea și…", tint: "var(--violet)" },
    { kind: "MONTAJ", title: "Montaj de poze tăiat pe beat", desc: "12 poze din kitul artistului, tăieturi pe fiecare beat de la librosa.", tags: "#behindthescenes #newmusic", cost: "≈ $0.03 / clip", overlay: "124 BPM", tint: "var(--orange)" },
  ],
  signals: [
    { v: "+38%", k: "energie vocală" },
    { v: "4×", k: "repetiție refren" },
    { v: "17 s", k: "tăiat pe beat" },
  ],
  axis: ["0:00", "0:48", "1:36", "2:24", "3:12"],
};

/* ---------- Clips (kanban) ---------- */
export type ClipCard = { tpl: string; overlay: string; title: string; meta: string; cost: string; bg: string };
export type ClipColumn = { status: ClipStatus; color: string; cards: ClipCard[] };
export const clipBoard: ClipColumn[] = [
  { status: "DRAFT", color: "#A3A3AE", cards: [{ tpl: "MONTAJ", overlay: "124 BPM", title: "Montaj poze · Hook 3", meta: "H3 · 16 s", cost: "$0.03", bg: C.navy }] },
  { status: "RENDERING", color: "#3DE0FF", cards: [
    { tpl: "KARAOKE", overlay: "semnalul meu…", title: "Karaoke · Hook 2", meta: "ffmpeg 61%", cost: "$0.82", bg: C.violet },
    { tpl: "POV", overlay: "POV: drumul spre casă", title: "POV · Hook 2", meta: "în coadă", cost: "$0.04", bg: C.brown },
  ] },
  { status: "PENDING_APPROVAL", color: "#FFB547", cards: [
    { tpl: "KARAOKE", overlay: "ține-mă APROAPE", title: "Karaoke · Hook 1", meta: "trimis 12 min", cost: "$0.82", bg: C.violet },
    { tpl: "POV", overlay: "POV: e 2 noaptea și…", title: "POV · Hook 1", meta: "trimis 12 min", cost: "$0.04", bg: C.brown },
  ] },
  { status: "APPROVED", color: "#C8FF2E", cards: [{ tpl: "MONTAJ", overlay: "doar noi doi", title: "Montaj poze · Hook 1", meta: "Andrei M.", cost: "$0.03", bg: C.green }] },
  { status: "REJECTED", color: "#FF8A8A", cards: [{ tpl: "POV", overlay: "POV: basul în piept", title: "POV · Hook 3", meta: "„text prea lung”", cost: "$0.04", bg: C.brown }] },
  { status: "SCHEDULED", color: "#9B8CFF", cards: [{ tpl: "KARAOKE", overlay: "ține-mă aproape", title: "Karaoke · Hook 1 · v2", meta: "Vin 19:00", cost: "$0.82", bg: C.violet }] },
];
export const clipStats = [
  { k: "Clipuri", v: "8" },
  { k: "Cost total", v: "$2.64" },
  { k: "Cost / clip", v: "$0.33", accent: true },
  { k: "Timp mediu randare", v: "38 s" },
];

/* ---------- Approvals ---------- */
export type ReviewState = "pending" | "approved" | "rejected";
export type ReviewItem = {
  clipId: string; title: string; hook: string; range: string; kind: string; thumb: string; wm: string;
  overlay: string; desc: string; cost: string; tags: string; state: ReviewState; video?: string;
};
export const reviewQueue: ReviewItem[] = [
  { clipId: "clp_demo01", title: "Karaoke · Hook 1", hook: "refren · 0:52–1:09", range: "0:52–1:09", kind: "KARAOKE", thumb: C.violet, wm: "#R-0417", overlay: "Ține-mă aproape\npână se aprind luminile", desc: "Versuri cuvânt cu cuvânt peste fundal Veo abstract. Cuvântul cântat se aprinde în lime.", cost: "$0.82", tags: "#lyrics #nouamuzica #fyp", state: "pending" },
  { clipId: "clp_demo02", title: "POV · Hook 1", hook: "refren · 0:52–1:09", range: "0:52–1:09", kind: "POV", thumb: C.brown, wm: "#R-0418", overlay: "POV: e 2 noaptea\nși piesa asta\nnu-ți iese din cap", desc: "Text mare pe hook, poză din kitul artistului, zoom lent pe beat.", cost: "$0.04", tags: "#pov #muzicaromaneasca", state: "pending" },
  { clipId: "clp_demo03", title: "Karaoke · Hook 2", hook: "pre-refren · 1:56–2:12", range: "1:56–2:12", kind: "KARAOKE", thumb: C.navy, wm: "#R-0420", overlay: "Semnalul meu\nte strigă prin oraș", desc: "Aceeași formulă karaoke, pe pre-refren, pentru o variantă A/B.", cost: "$0.82", tags: "#lyrics #newmusic", state: "pending" },
  { clipId: "clp_demo04", title: "Montaj · Hook 1", hook: "refren · 0:52–1:09", range: "0:52–1:09", kind: "MONTAJ", thumb: C.green, wm: "#R-0415", overlay: "124 BPM", desc: "12 poze tăiate pe fiecare beat detectat de librosa.", cost: "$0.03", tags: "#behindthescenes", state: "approved" },
  { clipId: "clp_demo05", title: "POV · Hook 3", hook: "drop · 2:33–2:49", range: "2:33–2:49", kind: "POV", thumb: C.brown, wm: "#R-0416", overlay: "POV: basul în piept", desc: "Respins: textul era prea lung pentru 16 s.", cost: "$0.04", tags: "#pov", state: "rejected" },
];

/* ---------- Buffer ---------- */
export type Post = { title: string; overlay: string; time: string; net: string; bg: string };
export type Day = { name: string; date: string; today?: boolean; posts: Post[] };
export const bufferWeek: { label: string; days: Day[] } = {
  label: "Săptămâna 14–20 dec",
  days: [
    { name: "Lun", date: "14", posts: [] },
    { name: "Mar", date: "15", posts: [{ title: "Montaj · H1", overlay: "doar noi doi", time: "18:00", net: "IG", bg: C.green }] },
    { name: "Mie", date: "16", posts: [] },
    { name: "Joi", date: "17", posts: [{ title: "POV · H1", overlay: "POV: e 2 noaptea și…", time: "20:30", net: "TikTok", bg: C.brown }] },
    { name: "Vin", date: "18", today: true, posts: [
      { title: "Karaoke · H1", overlay: "ține-mă aproape", time: "19:00", net: "TikTok", bg: C.violet },
      { title: "Karaoke · H1", overlay: "ține-mă aproape", time: "19:05", net: "IG", bg: C.violet },
    ] },
    { name: "Sâm", date: "19", posts: [] },
    { name: "Dum", date: "20", posts: [{ title: "Karaoke · H1 · v2", overlay: "ține-mă APROAPE", time: "12:00", net: "TikTok", bg: C.violet }] },
  ],
};
export const variations = [
  { k: "Karaoke · H1", v: "62% watch", best: true },
  { k: "POV · H1", v: "48% watch" },
  { k: "Montaj · H1", v: "31% watch" },
];

/* ---------- Leaks ---------- */
export type LeakRow = { recipient: string; wm: string; created: string; expires: string; opens: number; state: "leak" | "active" | "expired" };
export const leakResult = {
  file: "leak_midnight_signal_snippet.mp3",
  confidence: "0.97", seconds: 11,
  recipient: "Studio extern · mix", initials: "DS", wm: "#R-0422", opens: 3, lastOpen: "8 dec, 23:14",
  created: "2 dec, 10:02", createdBy: "Andrei M. (A&R)", linkState: "revocat acum",
};
export const leakRows: LeakRow[] = [
  { recipient: "Studio extern · mix", wm: "R-0422", created: "2 dec", expires: "—", opens: 3, state: "leak" },
  { recipient: "Andrei M. · A&R", wm: "R-0417", created: "11 dec", expires: "în 47 min", opens: 1, state: "active" },
  { recipient: "Manager artist", wm: "R-0419", created: "10 dec", expires: "în 6 h", opens: 4, state: "active" },
  { recipient: "Agenție creatori", wm: "R-0410", created: "5 dec", expires: "expirat", opens: 2, state: "expired" },
];

/* ---------- Journal ---------- */
export type JournalKind = "approval" | "link" | "security" | "system";
export type JournalRow = { time: string; who: string; role: string; action: string; tone: string; kind: JournalKind; target: string; link: string; device: string };
export const journalRows: JournalRow[] = [
  { time: "12:47:03", who: "Andrei M.", role: "A&R", action: "APPROVED", tone: "pill-green", kind: "approval", target: "Karaoke · Hook 1", link: "R-0417", device: "iPhone · magic link" },
  { time: "12:44:51", who: "Ioana R.", role: "manager", action: "COMENTARIU", tone: "pill-violet", kind: "approval", target: "Karaoke · Hook 1", link: "R-0419", device: "MacBook · web" },
  { time: "12:40:12", who: "Andrei M.", role: "A&R", action: "REJECTED", tone: "pill-red", kind: "approval", target: "POV · Hook 3", link: "R-0417", device: "iPhone · magic link" },
  { time: "12:35:40", who: "Sistem", role: "worker", action: "RENDERED", tone: "pill-cyan", kind: "system", target: "POV · Hook 1", link: "—", device: "ffmpeg · local" },
  { time: "12:33:02", who: "Sistem", role: "n8n", action: "SCHEDULED", tone: "pill-violet", kind: "system", target: "Karaoke · Hook 1 · v2", link: "—", device: "Buffer API" },
  { time: "12:20:18", who: "Sistem", role: "AudioSeal", action: "LEAK DETECTAT", tone: "pill-red", kind: "security", target: "Midnight Signal (piesă)", link: "R-0422", device: "upload manual" },
  { time: "12:20:19", who: "Sistem", role: "auto", action: "LINK REVOCAT", tone: "pill-amber", kind: "security", target: "Midnight Signal (piesă)", link: "R-0422", device: "politică" },
  { time: "11:58:44", who: "Răzvan", role: "admin", action: "LINK CREAT", tone: "pill-grey", kind: "link", target: "Midnight Signal (piesă)", link: "R-0419", device: "MacBook · web" },
  { time: "11:52:10", who: "Răzvan", role: "admin", action: "UPLOAD", tone: "pill-grey", kind: "system", target: "Midnight Signal (piesă)", link: "—", device: "MacBook · web" },
];
export const journalStats = [
  { k: "Evenimente azi", v: "9" },
  { k: "Aprobate", v: "1", color: "var(--accent)" },
  { k: "Respinse", v: "1", color: "var(--red)" },
  { k: "Link-uri active", v: "2" },
];

/* ---------- Settings ---------- */
export const providers = [
  { key: "transcribe", name: "Transcriere pe cuvânt", env: "TRANSCRIBE_PROVIDER", local: "mlx-whisper", cloud: "OpenAI" },
  { key: "separate", name: "Separare voce", env: "SEPARATE_PROVIDER", local: "Demucs MPS", cloud: "Replicate" },
  { key: "watermark", name: "Watermark audio", env: "WATERMARK_PROVIDER", local: "AudioSeal", cloud: "Railway" },
  { key: "render", name: "Randare video", env: "RENDER_PROVIDER", local: "videotoolbox", cloud: "Railway" },
];
export const integrations = [
  { ab: "BF", name: "Buffer", note: "GraphQL · TikTok + Instagram de test", ok: true },
  { ab: "SB", name: "Supabase", note: "auth · Postgres · bucket privat cu link-uri semnate", ok: true },
  { ab: "G", name: "Gemini + Veo 3 Fast", note: "concepte + fundaluri", ok: true },
  { ab: "n8n", name: "n8n", note: "orchestrare între etape", ok: true },
  { ab: "RP", name: "Replicate", note: "Demucs prin API", ok: false },
  { ab: "OA", name: "OpenAI / Groq", note: "Whisper prin API", ok: false },
];
export const team = [
  { ini: "R", name: "Răzvan", what: "aplicație, securitate, Buffer", role: "Admin", bg: C.violet },
  { ini: "A", name: "Andrei M.", what: "aprobă clipuri", role: "Aprobator", bg: C.navy },
  { ini: "IR", name: "Ioana R.", what: "manager artist", role: "Comentator", bg: C.brown },
  { ini: "S", name: "Studio extern", what: "acces revocat 11 dec", role: "Fără acces", bg: "#2A1A1A" },
];
export const costLimits = { used: 12.4, total: 100, veoPer8s: "$0.80", veoPerTrack: "$5.00", stopAt: "90% buget" };

/* ---------- Mobile approval (magic link) ---------- */
export const mobileReview = {
  clipId: "clp_demo01", position: "Clip 1 din 3", track: "Midnight Signal", title: "Karaoke · Hook 1 refren",
  expires: "47 min", wm: "#R-0417", duration: "17 s", tags: ["#lyrics", "#nouamuzica", "TikTok + Reels"], cost: "$0.82",
  signedAs: "Andrei M. (A&R)",
};
export type MobileReview = typeof mobileReview & { overlay?: string; state?: ReviewState; pendingLeft?: number; video?: string };
