import { relativeRedirect } from "@/lib/redirect";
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
      const res = relativeRedirect(next);
      res.cookies.set("hf_seen", String(Date.now()), { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 30 });
      return res;
    }
  }
  return relativeRedirect("/?auth=error#login");
}

// Only same-site paths, never an open redirect.
function safeNext(v: string | null) {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/tracks";
}
