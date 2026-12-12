"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { activeNav, NAV_BOTTOM, NAV_TOP, type NavItem } from "@/lib/routes";
import { Icon, Logo } from "./Icon";

function NavList({ title, items, active }: { title: string; items: NavItem[]; active: NavItem["id"] | null }) {
  return (
    <div className="nav-group">
      <div className="nav-title">{title}</div>
      {items.map((it) => (
        <Link key={it.id} href={it.href} className="nav-link" aria-current={active === it.id ? "page" : undefined}>
          <Icon d={it.icon} />
          <span>{it.label}</span>
          {it.badge ? <span className="nav-badge">{it.badge}</span> : null}
        </Link>
      ))}
    </div>
  );
}

/** Sidebar on desktop; top bar + slide-in drawer under 960px. */
export function AppShell({ children, user }: { children: React.ReactNode; user?: { email: string } | null }) {
  const pathname = usePathname();
  const active = activeNav(pathname);
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/" className="brand">
          <Logo size={28} />
          <span className="brand-name">Hook Factory</span>
        </Link>
        <button type="button" className="menu-btn" aria-label="Deschide meniul" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}>
          <Icon d="M4 6h16M4 12h16M4 18h16" />
        </button>
      </header>

      <div className="drawer-backdrop" data-open={open} onClick={() => setOpen(false)} />

      <nav id="sidebar" className="sidebar" aria-label="Navigare principală" data-open={open}>
        <div className="row-between" style={{ flexWrap: "nowrap" }}>
          <Link href="/" className="brand">
            <Logo />
            <span className="brand-name">Hook Factory</span>
          </Link>
        </div>
        <NavList title="CONȚINUT" items={NAV_TOP} active={active} />
        <NavList title="CONTROL" items={NAV_BOTTOM} active={active} />
        <div className="sidebar-foot">
          <div className="budget">
            <div style={{ fontSize: 12, color: "var(--fg-4)" }}>Buget AI folosit</div>
            <div className="mono" style={{ fontSize: 15 }}>
              $12.40 <span className="c-muted">/ $100</span>
            </div>
            <div className="bar"><span style={{ width: "12%" }} /></div>
          </div>
          {user ? (
            <div className="user">
              <span className="avatar" style={{ background: "#2B2350", color: "#D6D0FF" }}>{user.email.slice(0, 2).toUpperCase()}</span>
              <span className="two-line" style={{ lineHeight: 1.3, minWidth: 0, flex: 1 }}>
                <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }} title={user.email}>{user.email}</span>
                <form action="/auth/signout" method="post">
                  <button type="submit" className="c-muted" style={{ background: "none", border: 0, padding: 0, font: "inherit", cursor: "pointer" }}>Ieși din cont</button>
                </form>
              </span>
            </div>
          ) : (
            <div className="user">
              <span className="avatar" style={{ background: "#2B2350", color: "#D6D0FF" }}>AM</span>
              <span className="two-line" style={{ lineHeight: 1.3 }}>
                <span style={{ fontWeight: 500 }}>Andrei M.</span>
                <span>A&amp;R · OptiBiz Label</span>
              </span>
            </div>
          )}
        </div>
      </nav>

      <main className="main">{children}</main>
    </div>
  );
}
