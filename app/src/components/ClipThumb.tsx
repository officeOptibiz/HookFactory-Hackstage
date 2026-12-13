"use client";

import { useState } from "react";

/** /api/{clips|campaign-videos}/<id>/video[?token=…] -> …/thumb[?token=…] (undefined for other URLs). */
export function thumbOf(video?: string | null): string | undefined {
  if (!video) return undefined;
  const m = video.match(/^\/api\/(clips|campaign-videos)\/([^/?#]+)\/video(\?[^#]*)?/);
  return m ? `/api/${m[1]}/${m[2]}/thumb${m[3] ?? ""}` : undefined;
}

/** Coperta unui video de campanie (după id-ul din campaign_assets). */
export const campaignThumb = (assetId: string) => `/api/campaign-videos/${assetId}/thumb`;

/** Cover image of a rendered clip; falls back to the video's first frames if there is no cover. */
export function ClipThumb({ video, thumb: given, alt = "", style }: { video: string; thumb?: string; alt?: string; style?: React.CSSProperties }) {
  const thumb = given ?? thumbOf(video);
  const [failed, setFailed] = useState(!thumb);
  const s: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover", display: "block", ...style };
  if (failed) return <video src={`${video}#t=0.8`} preload="metadata" muted playsInline style={s} />;
  return <img src={thumb} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} style={s} />;
}
