"use client";

/** Browser-side calls to the app API (src/app/api). */
import type { ReviewState } from "./view";

const ACTION: Record<ReviewState, "APPROVE" | "REJECT" | "UNDO"> = {
  approved: "APPROVE",
  rejected: "REJECT",
  pending: "UNDO",
};

async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(path, {
    ...rest,
    credentials: "same-origin",
    headers: json !== undefined ? { "Content-Type": "application/json", ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data as { error?: string }).error) || res.statusText);
  return data as T;
}

/**
 * Records an approval decision. `token` is the magic-link token on /a/:token;
 * on the desktop page the session will identify the user (backend TODO).
 */
export function sendDecision(input: { clipId: string; state: ReviewState; comment?: string; token?: string }) {
  return api<{ ok: true }>("/api/approvals", {
    method: "POST",
    json: {
      token: input.token ?? "desk-session",
      clip_id: input.clipId,
      action: ACTION[input.state],
      comment: input.comment || null,
    },
  });
}

export type RevisionResult = { changed: boolean; clip_id: string | null; summary: string | null; unsupported: string[] };

/** "Refă cu comentariul": worker /revise renders a new version of the clip (~20-30 s). */
export function sendRevision(input: { clipId: string; feedback: string; token?: string }) {
  return api<RevisionResult>(`/api/clips/${input.clipId}/revise`, {
    method: "POST",
    json: { feedback: input.feedback, ...(input.token ? { token: input.token } : {}) },
  });
}
