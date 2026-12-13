import { NextResponse } from "next/server";
import { clientIp, handle, HttpError } from "@/lib/http";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ACTIONS = new Set(["APPROVE", "REJECT", "UNDO"]);
/** Desk page sends this instead of a magic-link token: the session cookie identifies the user. */
const DESK = "desk-session";

/**
 * POST { token, action: "APPROVE" | "REJECT" | "UNDO", asset_id, comment? }
 * Same flow as /api/approvals for clips: decide_campaign_by_token / decide_campaign_video check
 * the link or the owner, validate the transition and append to campaign_approval_log.
 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json().catch(() => null)) as { token?: unknown; action?: unknown; asset_id?: unknown; comment?: unknown } | null;
  const action = typeof body?.action === "string" && ACTIONS.has(body.action) ? body.action : null;
  if (!action) throw new HttpError(400, "action must be APPROVE, REJECT or UNDO");
  if (typeof body?.token !== "string" || !body.token) throw new HttpError(401, "missing magic-link token");
  if (typeof body.asset_id !== "string" || !/^cas_[0-9a-f]{8}$/.test(body.asset_id)) throw new HttpError(400, "missing asset_id");
  const comment = typeof body.comment === "string" ? body.comment.slice(0, 1000) : null;
  const sb = await supabaseServer();
  const ip = clientIp(req);

  let res;
  if (body.token === DESK) {
    const { data: u } = await sb.auth.getUser();
    if (!u.user) throw new HttpError(401, "sign in required");
    res = await sb.rpc("decide_campaign_video", { p_asset_id: body.asset_id, p_action: action, p_comment: comment, p_ip: ip });
  } else {
    res = await sb.rpc("decide_campaign_by_token", { p_token: body.token, p_asset_id: body.asset_id, p_action: action, p_comment: comment, p_ip: ip });
  }
  if (res.error) throw res.error;
  return NextResponse.json({ ok: true, entry: res.data });
});
