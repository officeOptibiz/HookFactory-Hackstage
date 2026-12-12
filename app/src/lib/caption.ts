/** Post text for Buffer: description, then hashtags. Shared by the /buffer form and the publish API. */

/** "#a, b  #c" or ["a", "#b"] -> "#a #b #c" (deduplicated, no empty tags). */
export function normalizeTags(input: string | string[] | null | undefined): string {
  const parts = (Array.isArray(input) ? input : (input ?? "").split(/[\s,]+/))
    .map((t) => t.trim().replace(/^#+/, ""))
    .filter(Boolean);
  return [...new Set(parts)].map((t) => `#${t}`).join(" ");
}

/** Default description when the user writes none: on-screen text + "artist — title". */
export function defaultDescription(c: { overlay?: string | null; artist?: string | null; title?: string | null }): string {
  return [c.overlay, [c.artist, c.title].filter(Boolean).join(" — ")].filter(Boolean).join("\n\n");
}

/** Default YouTube title: "artist — title · on-screen text", max 100 chars. */
export function defaultYoutubeTitle(c: { overlay?: string | null; artist?: string | null; title?: string | null }): string {
  const head = [c.artist, c.title].filter(Boolean).join(" — ");
  return [head, c.overlay?.replace(/\s+/g, " ").trim()].filter(Boolean).join(" · ").slice(0, 100);
}

export function buildCaption(description: string, tags: string): string {
  return [description.trim(), tags.trim()].filter(Boolean).join("\n\n").slice(0, 2200);
}
