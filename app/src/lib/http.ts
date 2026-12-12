import { NextResponse } from "next/server";
import { NotImplemented } from "./data";

// Wraps a route handler: NotImplemented -> 501, anything else -> 500 without leaking details.
export function handle<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof NotImplemented) {
        return NextResponse.json({ error: err.message }, { status: 501 });
      }
      console.error(err);
      return NextResponse.json({ error: "internal error" }, { status: 500 });
    }
  };
}
