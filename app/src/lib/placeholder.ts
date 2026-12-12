/**
 * EXAMPLE data for what is not wired yet (Buffer metrics, leak detection).
 * Kept as the design baseline; each page shows a "date exemplu" banner.
 * Replace with live data (Buffer API / AudioSeal detection) and delete this file.
 */

/* ---------- Buffer ---------- */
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

