import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Email confirmation / magic-link login lands here with ?code=..., then goes to the app. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = safeNext(url.searchParams.get("next"));
  if (code) {
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error) {
      const res = NextResponse.redirect(new URL(next, url.origin));
      res.cookies.set("hf_seen", String(Date.now()), { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 30 });
      return res;
    }
  }
  return NextResponse.redirect(new URL("/?auth=error#login", url.origin));
}

// Only same-site paths, never an open redirect.
function safeNext(v: string | null) {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/tracks";
}
