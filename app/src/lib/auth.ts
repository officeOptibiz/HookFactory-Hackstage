import { HttpError } from "./http";
import { supabaseServer } from "./supabase/server";

/** Supabase client + verified user, or 401. */
export async function requireUser() {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data.user) throw new HttpError(401, "sign in required");
  return { sb, user: data.user };
}
