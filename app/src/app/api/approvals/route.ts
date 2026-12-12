import { NextResponse } from "next/server";
import { dataMode } from "@/lib/env";
import { handle } from "@/lib/http";
import type { ApprovalAction, ClipStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

// UI action -> approval_log action + target clip status.
const ACTIONS: Record<string, { action: ApprovalAction; to: ClipStatus }> = {
  APPROVE: { action: "APPROVE", to: "APPROVED" },
  REJECT: { action: "REJECT", to: "REJECTED" },
  UNDO: { action: "STATUS_CHANGE", to: "PENDING_APPROVAL" },
};

/**
 * POST { token, action: "APPROVE" | "REJECT" | "UNDO", clip_id?, comment? }
 * Backend TODO (live mode): hash token -> magic_links (not expired), check the
 * clip transition (see contracts/README.md), update clips.status and append to
 * approval_log in one transaction.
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

  if (dataMode === "mock") {
    return NextResponse.json({
      ok: true,
      mode: "mock",
      entry: {
        clip_id: typeof body?.clip_id === "string" ? body.clip_id : "clp_demo01",
        action: mapped.action,
        to_status: mapped.to,
        comment: typeof body?.comment === "string" ? body.comment : null,
        created_at: new Date().toISOString(),
      },
    });
  }
  return NextResponse.json({ error: "live approvals not implemented yet" }, { status: 501 });
});
