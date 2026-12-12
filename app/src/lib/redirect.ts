import { NextResponse } from "next/server";

/**
 * Redirect with a relative Location ("/tracks?x=1#login").
 * Behind Railway's proxy req.url is the internal address (http://localhost:8080),
 * so absolute redirects built from it sent users to localhost. A relative Location
 * keeps the browser on whatever host it is already on.
 */
export function relativeRedirect(to: string | URL, status = 307) {
  const loc = typeof to === "string" ? to : `${to.pathname}${to.search}${to.hash}`;
  return new NextResponse(null, { status, headers: { Location: loc } });
}
