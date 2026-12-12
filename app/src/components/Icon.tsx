export function Icon({ d, size = 18, stroke = "currentColor", width = 2 }: { d: string; size?: number; stroke?: string; width?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const LOGO_PATH = "M3 12h2M7 7v10M11 4v16M15 8v8M19 11v2";
export const SPARK_PATH = "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z";
export const REDO_PATH = "M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5";
export const SEND_PATH = "M22 2L11 13M22 2l-7 20-4-9-9-4z";
export const TRASH_PATH = "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6";
export const UPLOAD_PATH = "M12 16V4M7 9l5-5 5 5M4 20h16";

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size, flexBasis: size, borderRadius: size / 4 }}>
      <Icon d={LOGO_PATH} size={Math.round(size * 0.56)} stroke="#0A0A0C" width={2.4} />
    </span>
  );
}

export function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="#0A0A0C" aria-hidden="true">
      <path d="M7 4l13 8-13 8z" />
    </svg>
  );
}
