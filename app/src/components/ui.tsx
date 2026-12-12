import { Icon, UPLOAD_PATH } from "./Icon";

export function PageHead({ crumb, title, xl, children }: { crumb?: React.ReactNode; title: React.ReactNode; xl?: boolean; children?: React.ReactNode }) {
  return (
    <header className="page-head">
      <div>
        {crumb ? <div className="crumb">{crumb}</div> : null}
        <h1 className={xl ? "h1 h1-xl" : "h1"}>{title}</h1>
      </div>
      {children ? <div className="actions">{children}</div> : null}
    </header>
  );
}

export function Stat({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v" style={color ? { color } : undefined}>{v}</div>
    </div>
  );
}

export function Tile({ k, v, color, size }: { k: string; v: React.ReactNode; color?: string; size?: number }) {
  return (
    <div className="tile">
      <div className="k">{k}</div>
      <div className="v" style={{ color, fontSize: size }}>{v}</div>
    </div>
  );
}

export function Dropzone({ title, hint, stroke = "var(--accent)", children }: { title: string; hint: string; stroke?: string; children?: React.ReactNode }) {
  return (
    <div className="dropzone">
      <Icon d={UPLOAD_PATH} size={36} stroke={stroke} width={1.6} />
      <div className="display" style={{ fontSize: 19, fontWeight: 600 }}>{title}</div>
      <div className="sub">{hint}</div>
      {children}
    </div>
  );
}

/** Banner for screens that still show example data (not wired to live data yet). */
export function ExampleBanner({ children }: { children: React.ReactNode }) {
  return (
    <div role="note" className="row" style={{ gap: 10, padding: "10px 14px", borderRadius: 10, border: "1px dashed #4A3A1C", background: "#16120A", color: "var(--amber)", fontSize: 13, lineHeight: 1.45 }}>
      <span className="pill pill-amber" style={{ flexShrink: 0 }}>Date exemplu</span>
      <span>{children}</span>
    </div>
  );
}
