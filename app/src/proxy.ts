import { createServerClient } from "@supabase/ssr";
import { relativeRedirect } from "./lib/redirect";
import { NextResponse, type NextRequest } from "next/server";

// App screens that need a signed-in user. Landing, /a/:token (magic link), /auth and /api/health stay public.
const PROTECTED = ["/tracks", "/clips", "/approvals", "/campaigns", "/buffer", "/leaks", "/journal", "/settings"];

/** Signed-in users are signed out after this long without any request. */
const IDLE_LIMIT_MS = 60 * 60 * 1000;
const SEEN_COOKIE = "hf_seen";

/**
 * Refreshes the Supabase session cookie on every request, signs out sessions idle
 * for more than an hour, sends signed-in visitors from the landing page to the app
 * and signed-out visitors from app screens to the login card.
 */
export async function proxy(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const pending: { name: string; value: string; options: Parameters<typeof res.cookies.set>[2] }[] = [];
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) req.cookies.set(name, value);
        res = NextResponse.next({ request: req });
        for (const c of list) {
          res.cookies.set(c.name, c.value, c.options);
          pending.push(c);
        }
      },
    },
  });
  // Carries the refreshed / cleared Supabase cookies over to a redirect.
  // In middleware Next parses the Location header as an absolute URL ("Invalid URL" → 500 on a relative one),
  // so build it from the public host Railway forwards (req.url is the internal localhost address).
  const redirect = (to: URL) => {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    const r = host
      ? NextResponse.redirect(new URL(`${to.pathname}${to.search}${to.hash}`, `${proto}://${host}`), 307)
      : relativeRedirect(to);
    for (const c of pending) r.cookies.set(c.name, c.value, c.options);
    return r;
  };

  const { data } = await sb.auth.getUser();
  let user = data.user;
  const path = req.nextUrl.pathname;
  const now = Date.now();

  if (user) {
    const seen = Number(req.cookies.get(SEEN_COOKIE)?.value);
    if (seen && now - seen > IDLE_LIMIT_MS) {
      await sb.auth.signOut();
      user = null;
      const out = req.nextUrl.clone();
      out.pathname = "/";
      out.search = "?auth=expired";
      out.hash = "login";
      if (path.startsWith("/api/")) {
        const r = NextResponse.json({ error: "session expired" }, { status: 401 });
        for (const c of pending) r.cookies.set(c.name, c.value, c.options);
        r.cookies.delete(SEEN_COOKIE);
        return r;
      }
      const r = redirect(out);
      r.cookies.delete(SEEN_COOKIE);
      return r;
    }
  }

  if (user && path === "/") {
    const to = req.nextUrl.clone();
    to.pathname = "/tracks";
    to.search = "";
    const r = redirect(to);
    r.cookies.set(SEEN_COOKIE, String(now), { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 30 });
    return r;
  }

  if (!user && PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))) {
    const to = req.nextUrl.clone();
    to.pathname = "/";
    to.search = `?next=${encodeURIComponent(path)}`;
    to.hash = "login";
    return redirect(to);
  }

  if (user) res.cookies.set(SEEN_COOKIE, String(now), { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 30 });
  return res;
}

export const config = {
  // Skip static files and the magic-link approval pages (no session needed there).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|a/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
