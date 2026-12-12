import { NextResponse } from "next/server";
import { NotImplemented } from "./data";

/** Error with an HTTP status that is safe to show to the client. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Postgres / PostgREST error codes raised on purpose in supabase/migrations.
const PG_STATUS: Record<string, number> = { P0002: 404, "22023": 409, "28000": 401, "42501": 403, "23505": 409 };

// Wraps a route handler: known errors -> their status, anything else -> 500 without leaking details.
export function handle<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
      if (err instanceof NotImplemented) return NextResponse.json({ error: err.message }, { status: 501 });
      const pg = err as { code?: string; message?: string };
      if (pg?.code && PG_STATUS[pg.code]) {
        return NextResponse.json({ error: pg.message ?? "request failed" }, { status: PG_STATUS[pg.code] });
      }
      console.error(err);
      return NextResponse.json({ error: "internal error" }, { status: 500 });
    }
  };
}

/** Client IP for the audit log (first hop of X-Forwarded-For on Railway). */
export function clientIp(req: Request): string | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip");
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}
