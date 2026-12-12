import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// App screens that need a signed-in user. Landing, /a/:token (magic link), /auth and /api/health stay public.
const PROTECTED = ["/tracks", "/approvals", "/buffer", "/journal", "/settings"];

/**
 * Refreshes the Supabase session cookie on every request and sends
 * signed-out visitors from app screens to the login card on the landing page.
 * Without Supabase config (mock mode) everything stays open.
 */
export async function proxy(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) req.cookies.set(name, value);
        res = NextResponse.next({ request: req });
        for (const { name, value, options } of list) res.cookies.set(name, value, options);
      },
    },
  });

  const { data } = await sb.auth.getUser();
  const path = req.nextUrl.pathname;
  if (!data.user && PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))) {
    const to = req.nextUrl.clone();
    to.pathname = "/";
    to.search = `?next=${encodeURIComponent(path)}`;
    to.hash = "login";
    return NextResponse.redirect(to);
  }
  return res;
}

export const config = {
  // Skip static files and the magic-link approval pages (no session needed there).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|a/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
