"use client";

import { useState } from "react";

/** /api/clips/<id>/video[?token=…] -> /api/clips/<id>/thumb[?token=…] (null for other videos). */
export function thumbOf(video?: string | null): string | undefined {
  if (!video) return undefined;
  const m = video.match(/^\/api\/clips\/([^/?#]+)\/video(\?[^#]*)?/);
  return m ? `/api/clips/${m[1]}/thumb${m[2] ?? ""}` : undefined;
}

/** Cover image of a rendered clip; falls back to the video's first frames if there is no cover. */
export function ClipThumb({ video, alt = "", style }: { video: string; alt?: string; style?: React.CSSProperties }) {
  const thumb = thumbOf(video);
  const [failed, setFailed] = useState(!thumb);
  const s: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover", display: "block", ...style };
  if (failed) return <video src={`${video}#t=0.8`} preload="metadata" muted playsInline style={s} />;
  return <img src={thumb} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} style={s} />;
}
