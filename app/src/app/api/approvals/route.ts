import { NextResponse } from "next/server";
import { dataMode } from "@/lib/env";
import { clientIp, handle, HttpError } from "@/lib/http";
import { supabaseServer } from "@/lib/supabase/server";
import type { ApprovalAction, ClipStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

// UI action -> approval_log action + target clip status.
const ACTIONS: Record<string, { action: ApprovalAction; to: ClipStatus }> = {
  APPROVE: { action: "APPROVE", to: "APPROVED" },
  REJECT: { action: "REJECT", to: "REJECTED" },
  UNDO: { action: "STATUS_CHANGE", to: "PENDING_APPROVAL" },
};

/** Desk page sends this instead of a magic-link token: the session cookie identifies the user. */
const DESK = "desk-session";

/**
 * POST { token, action: "APPROVE" | "REJECT" | "UNDO", clip_id, comment? }
 * Live: Postgres functions decide_by_token / decide_clip check the token or the
 * user, validate the transition and append to approval_log in one transaction.
 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json().catch(() => null)) as
    | { token?: unknown; action?: unknown; clip_id?: unknown; comment?: unknown }
    | null;
  const mapped = body && typeof body.action === "string" ? ACTIONS[body.action] : undefined;
  if (!mapped) {
    return NextResponse.json({ error: "action must be APPROVE, REJECT or UNDO" }, { status: 400 });
  }
  if (typeof body?.token !== "string" || body.token.length === 0) {
    return NextResponse.json({ error: "missing magic-link token" }, { status: 401 });
  }
  const comment = typeof body?.comment === "string" ? body.comment.slice(0, 1000) : null;

  if (dataMode === "mock") {
    return NextResponse.json({
      ok: true,
      mode: "mock",
      entry: {
        clip_id: typeof body?.clip_id === "string" ? body.clip_id : "clp_demo01",
        action: mapped.action,
        to_status: mapped.to,
        comment,
        created_at: new Date().toISOString(),
      },
    });
  }

  if (typeof body?.clip_id !== "string" || !body.clip_id) throw new HttpError(400, "missing clip_id");
  const sb = await supabaseServer();
  const ip = clientIp(req);
  const action = body.action as string;

  const { data, error } =
    body.token === DESK
      ? await (async () => {
          const { data: u } = await sb.auth.getUser();
          if (!u.user) throw new HttpError(401, "sign in required");
          return sb.rpc("decide_clip", { p_clip_id: body.clip_id, p_action: action, p_comment: comment, p_ip: ip });
        })()
      : await sb.rpc("decide_by_token", { p_token: body.token, p_clip_id: body.clip_id, p_action: action, p_comment: comment, p_ip: ip });
  if (error) throw error;
  return NextResponse.json({ ok: true, mode: "live", entry: data });
});
