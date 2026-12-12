"use client";

import { useSyncExternalStore } from "react";

/**
 * Opens the track page's "Randează" panel from any button (header, concept, trend card).
 * The panel holds every choice (what, image, text look); nothing is stored between renders here:
 * the server keeps each concept's last style for "Re-randează".
 */
export type ImageMode = "video" | "mix" | "only" | "secventa";
export type RenderPreset =
  | { kind: "all" }
  | { kind: "concepts"; conceptIds: string[] }
  | { kind: "trend"; match: number; title: string; idea: string; template: string };

let current: RenderPreset | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function openRenderPanel(preset: RenderPreset) {
  current = preset;
  emit();
}
export function closeRenderPanel() {
  current = null;
  emit();
}
export function useRenderPanel(): RenderPreset | null {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => subs.delete(f); },
    () => current,
    () => null,
  );
}
