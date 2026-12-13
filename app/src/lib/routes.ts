/** App navigation: which route shows which screen. */
export type NavItem = {
  id: "library" | "clips" | "campaigns" | "campaign-approve" | "approve" | "leak" | "buffer" | "journal" | "settings";
  label: string;
  href: string;
  icon: string;
  badge?: string;
};

export const ICONS = {
  library: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  clips: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM10 9l4 3-4 3z",
  approve: "M20 6L9 17l-5-5",
  leak: "M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z",
  buffer: "M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18M8 2v4M16 2v4",
  journal: "M4 6h16M4 12h16M4 18h10",
  campaigns: "M3 11l15-6v14L3 13zM3 11v2M7 13.5V19a1.5 1.5 0 0 0 3 0v-4.2",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
} as const;

export const NAV_TOP: NavItem[] = [
  { id: "library", label: "Piese", href: "/tracks", icon: ICONS.library },
  { id: "clips", label: "Clipuri", href: "/clips", icon: ICONS.clips },
  { id: "approve", label: "Aprobări", href: "/approvals", icon: ICONS.approve },
];

export const NAV_CAMPAIGNS: NavItem[] = [
  { id: "campaigns", label: "Campanii", href: "/campaigns", icon: ICONS.campaigns },
  { id: "campaign-approve", label: "Aprobări campanii", href: "/approvals?tip=campanii", icon: ICONS.approve },
];

export const NAV_BOTTOM: NavItem[] = [
  { id: "buffer", label: "Coada Buffer", href: "/buffer", icon: ICONS.buffer },
  { id: "leak", label: "Scurgeri", href: "/leaks", icon: ICONS.leak },
  { id: "journal", label: "Jurnal aprobări", href: "/journal", icon: ICONS.journal },
  { id: "settings", label: "Setări", href: "/settings", icon: ICONS.settings },
];

/** Which nav item is active for a pathname. */
export function activeNav(pathname: string): NavItem["id"] | null {
  if (pathname.startsWith("/clips")) return "clips";
  if (pathname.startsWith("/campaigns")) return "campaigns";
  if (pathname.startsWith("/leaks")) return "leak";
  if (pathname.startsWith("/buffer")) return "buffer";
  if (pathname.startsWith("/tracks")) return "library";
  if (pathname.startsWith("/approvals")) return "approve";
  if (pathname.startsWith("/journal")) return "journal";
  if (pathname.startsWith("/settings")) return "settings";
  return null;
}
