"use client";

import { useSyncExternalStore } from "react";
import type { ClipStyle } from "./style";

/**
 * The look picked on a track page, shared by every "Randează" button of that page.
 * undefined = not touched: the server reuses each concept's last style.
 */
const picked = new Map<string, ClipStyle>();
const subs = new Set<() => void>();

export function setPickedStyle(trackId: string, style: ClipStyle) {
  picked.set(trackId, style);
  subs.forEach((f) => f());
}
export function getPickedStyle(trackId: string): ClipStyle | undefined {
  return picked.get(trackId);
}
export function usePickedStyle(trackId: string): ClipStyle | undefined {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => subs.delete(f); },
    () => picked.get(trackId),
    () => undefined,
  );
}
