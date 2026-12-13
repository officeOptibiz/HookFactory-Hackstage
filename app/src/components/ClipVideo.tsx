"use client";

import { useEffect, useState } from "react";
import { thumbOf } from "./ClipThumb";

/** Rendered 9:16 clip over the phone mock-up; renders nothing if the file is not available. */
export function ClipVideo({ src }: { src?: string }) {
  const [ok, setOk] = useState(Boolean(src));
  useEffect(() => setOk(Boolean(src)), [src]);
  if (!src || !ok) return null;
  return (
    <video
      key={src}
      src={src}
      poster={thumbOf(src)}
      controls
      playsInline
      preload="metadata"
      onError={() => setOk(false)}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", zIndex: 3, background: "#000", borderRadius: "inherit" }}
    />
  );
}
